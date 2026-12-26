import { restoreEmbeddedPhotos } from '../backup/embeddedPhotos'
import { assertClosedRestoreTarget, publishPreparedRestore } from './publishDatabaseRestore'
import { createHash, randomUUID } from 'node:crypto'
import { constants, closeSync, copyFileSync, existsSync, fsyncSync, openSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { LOCAL_MIGRATIONS, LOCAL_PERFORMANCE_INDEXES_SQL } from './schema'
import { createVerifiedBackup } from './verifiedBackup'
import { assertBackupContents } from './backupValidation'
import { assertBackupSpace } from '../backup/backupSpace'
import { backupsToPrune } from './backupPolicy'
import { customerPhoneKey } from '../repositories/pos/customerValidation'
import { SALE_SEARCH_SQL_FUNCTIONS } from '../repositories/pos/saleSearchText'
import { compactSearchText } from '../repositories/orders/orderListSearch'

export interface LocalDatabaseInfo {
  databasePath: string
  deviceId: string
  schemaVersion: number
  pendingOperations: number
}

export interface LocalDatabaseBackup {
  fileName: string
  filePath: string
  sizeBytes: number
  createdAt: string
}

export class LocalDatabaseOpenError extends Error {
  constructor(readonly databasePath: string, cause: unknown) {
    super('Не вдалося відкрити робочу локальну базу. Автоматичний відкат або створення порожньої бази заборонено. '
      + 'Дані залишено на місці. Потрібно перевірити причину; не відновлюйте стару копію без звірки останніх документів.', { cause })
    this.name = 'LocalDatabaseOpenError'
  }
}

/**
 * База новіша за програму: на цьому компʼютері запустили стару збірку каси.
 *
 * Так уже було 05.09.2026 — касу відкрили резервною копією exe від 19.08, і
 * черга тієї збірки мовчки перестала повторювати 137 застряглих операцій, з
 * них 113 продажів. Ззовні каса виглядала цілком справною.
 *
 * Стара збірка не знає ні нових таблиць, ні нових правил черги, тому далі не
 * йдемо. Це НЕ пошкодження бази: відновлювати з бекапу тут не можна, інакше
 * старий exe відкотить магазин на добу назад.
 */
export class OutdatedBuildError extends Error {
  constructor(readonly databaseVersion: number, readonly buildVersion: number) {
    super(
      `Ця копія Форсажу старіша за локальну базу: база має версію ${databaseVersion}, `
      + `а програма знає лише ${buildVersion}. Запустіть актуальну версію каси.`,
    )
    this.name = 'OutdatedBuildError'
  }
}

export interface LocalDatabaseOpenResult {
  database: LocalDatabase
  /** Відкриття НІКОЛИ не підміняє робочу базу резервною копією. */
  recovery: null
}

const DATABASE_FILE = 'forsage.db'
/** WAL і SHM — частина стану бази. Їх не можна лишати від старого файлу. */
const SIDECAR_SUFFIXES = ['-wal', '-shm']
const BACKUP_FILE_PATTERN = /^Forsage-\d{4}-\d{2}-\d{2}_.+\.db$/
const DATABASE_IDENTITY_FILE = 'database-identity.json'
export const MAX_CACHED_STATEMENTS = 512
export type ExistingDatabaseIdentity = { deviceId: string; schemaVersion: number }

export class LocalDatabase {
  private readonly database: DatabaseSync
  private readonly statements = new Map<string, StatementSync>()
  private backupInProgress: Promise<string> | null = null
  private transactionSequence = 0
  private backgroundWrite: Promise<unknown> | null = null
  private backgroundWriteActive = false
  readonly dataRoot: string
  readonly databasePath: string
  readonly backupsPath: string
  readonly deviceId: string
  /** Чи робилась повна перевірка сторінок (PRAGMA quick_check) під час цього відкриття. */
  integrityChecked = false
  /** Основне зʼєднання каси (не допоміжне з потоку): лише воно ставить позначку штатного закриття. */
  private readonly primary: boolean

  constructor(dataRoot: string, existing?: ExistingDatabaseIdentity) {
    this.dataRoot = dataRoot
    this.primary = !existing
    const dataPath = path.join(dataRoot, 'data')
    this.backupsPath = path.join(dataRoot, 'backups')
    this.databasePath = path.join(dataPath, DATABASE_FILE)
    if (existing) {
      if (!existsSync(this.databasePath) || !statSync(this.databasePath).isFile() || statSync(this.databasePath).size === 0) {
        throw new Error('Робочу базу не знайдено. Порожню базу не створено.')
      }
    } else {
      mkdirSync(dataPath, { recursive: true })
      mkdirSync(this.backupsPath, { recursive: true })
    }
    this.database = new DatabaseSync(this.databasePath, { timeout: 5_000 })
    this.database.function('forsage_lower', { deterministic: true }, (value) => String(value ?? '').toLocaleLowerCase('uk-UA'))
    this.database.function('forsage_phone', { deterministic: true }, (value) => customerPhoneKey(value))
    // 11.12.2026: пошук замовлень без пробілів і розділових знаків («GDB 1330» = «GDB1330», «W753» = «W75/3»).
    this.database.function('forsage_compact', { deterministic: true }, (value) => compactSearchText(value))
    for (const [name, match] of Object.entries(SALE_SEARCH_SQL_FUNCTIONS)) this.database.function(name, { deterministic: true }, match)

    // Якщо база бита, впаде щось із наступного — і тоді дескриптор ОБОВʼЯЗКОВО
    // треба закрити. Інакше Windows тримає файл заблокованим, і відновлення не
    // може навіть перейменувати його: `EBUSY: resource busy or locked`.
    let deviceId: string
    try {
      if (existing) {
        const mode = this.database.prepare('PRAGMA journal_mode').get() as { journal_mode: string }
        if (mode.journal_mode !== 'wal') throw new Error('LOCAL_WORKER_DATABASE_MODE_MISMATCH')
      } else this.database.exec('PRAGMA journal_mode = WAL')
      this.database.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
        PRAGMA synchronous = FULL;
      `)
      if (existing) {
        // A worker attaches to an already opened database. Never migrate, restore
        // photos, recover documents or generate a new identity from this path.
        const version = this.database.prepare('SELECT max(version) version FROM schema_migrations').get() as { version: number }
        const identity = this.database.prepare("SELECT value_json FROM app_meta WHERE key='device_id'").get() as { value_json: string } | undefined
        if (!Number.isSafeInteger(existing.schemaVersion) || version.version !== existing.schemaVersion
          || version.version !== Math.max(...LOCAL_MIGRATIONS.map(migration => migration.version))
          || !identity || JSON.parse(identity.value_json) !== existing.deviceId) {
          throw new Error('LOCAL_WORKER_DATABASE_IDENTITY_MISMATCH')
        }
        deviceId = existing.deviceId
      } else {
        this.migrate()
        // 25.11.2026 (власник: «холодний пуск довгий»): перевірка всіх сторінок бази (115 МБ) після ввімкнення ПК — ~7 с.
        // Робимо її, лише якщо минулого разу базу НЕ закрито штатно (збій, світло, примусове завершення) або позначки
        // немає (стара збірка, відновлена копія). Після штатного закриття її перевіряє нічна перевірка.
        this.integrityChecked = !this.closedCleanly()
        if (this.integrityChecked) this.assertIntegrity()
        this.database.prepare("DELETE FROM app_meta WHERE key = 'clean_close'").run()
        restoreEmbeddedPhotos(this.database, dataRoot)
        deviceId = this.getOrCreateDeviceId()
      }
    } catch (error) {
      try { this.database.close() } catch { /* уже закрита або не відкривалась */ }
      throw error
    }
    this.deviceId = deviceId
  }

  /** Помилка відкриття не є дозволом відкотити продажі, приходи й ревізії. */
  static open(dataRoot: string): LocalDatabaseOpenResult {
    const databasePath = path.join(dataRoot, 'data', DATABASE_FILE)
    const identityPath = path.join(dataRoot, DATABASE_IDENTITY_FILE)
    try {
      const missing = !existsSync(databasePath) || statSync(databasePath).size === 0
      if (missing && (existsSync(identityPath) || LocalDatabase.listBackups(dataRoot).length > 0
        || existsSync(path.join(dataRoot, 'corrupt'))
        || SIDECAR_SUFFIXES.some((suffix) => existsSync(`${databasePath}${suffix}`)))) {
        throw new Error('Робочий файл бази відсутній або порожній, але на ПК уже були дані магазину')
      }
      const database = new LocalDatabase(dataRoot)
      try {
        if (!existsSync(identityPath)) {
          writeFileSync(identityPath, JSON.stringify({ deviceId: database.deviceId }), { flag: 'wx' })
        }
      } catch (error) {
        database.close()
        throw error
      }
      return { database, recovery: null }
    } catch (error) {
      if (error instanceof OutdatedBuildError) throw error
      throw new LocalDatabaseOpenError(databasePath, error)
    }
  }

  /** Бекапи від найсвіжішого до найстарішого. */
  static listBackups(dataRoot: string): LocalDatabaseBackup[] {
    const backupsPath = path.join(dataRoot, 'backups')
    if (!existsSync(backupsPath)) return []
    return readdirSync(backupsPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && BACKUP_FILE_PATTERN.test(entry.name))
      .map((entry) => {
        const filePath = path.join(backupsPath, entry.name)
        const stats = statSync(filePath)
        return {
          fileName: entry.name,
          filePath,
          sizeBytes: stats.size,
          createdAt: new Date(stats.mtimeMs).toISOString(),
        }
      })
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  /**
   * Ставить ЯВНО обраний власником бекап на місце робочої бази.
   *
   * База МАЄ бути закрита. Далі програма перезапускається — тримати відкриті
   * репозиторії на підмінений файл не можна.
   */
  static stageBackupForRestart(dataRoot: string, fileName: string): LocalDatabaseBackup {
    const candidate = LocalDatabase.listBackups(dataRoot)
      .find((entry) => entry.fileName === fileName)
    if (!candidate) throw new Error('LOCAL_BACKUP_NOT_FOUND')

    // Спершу переконуємось, що копія взагалі відкривається, і лише потім
    // чіпаємо робочу базу. Інакше невдалий відкат залишив би касу без даних.
    LocalDatabase.assertBackupIsUsable(candidate.filePath)
    assertClosedRestoreTarget(dataRoot)

    // Materialize photos and their rewritten URLs in a private candidate first.
    // A valid SQLite file is not enough: disk-full, a conflicting photo or a
    // redirected photos folder must fail before moving the authoritative DB.
    const dataPath = path.join(dataRoot, 'data')
    mkdirSync(dataPath, { recursive: true })
    const prepared = path.join(dataPath, 'restore-' + randomUUID() + '.db.partial')
    try {
      copyFileSync(candidate.filePath, prepared, constants.COPYFILE_EXCL)
      const probe = new DatabaseSync(prepared, { timeout: 5_000 })
      try {
        probe.exec('PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL;')
        restoreEmbeddedPhotos(probe, dataRoot)
      } finally { probe.close() }
      LocalDatabase.assertBackupIsUsable(prepared)
      const preparedHandle = openSync(prepared, 'r+')
      try { fsyncSync(preparedHandle) } finally { closeSync(preparedHandle) }
      publishPreparedRestore(dataRoot, prepared)
      return candidate
    } finally {
      for (const suffix of ['', '-journal', ...SIDECAR_SUFFIXES]) {
        const temporary = prepared + suffix
        if (existsSync(temporary)) unlinkSync(temporary)
      }
    }
  }

  static assertBackupIsUsable(sourcePath: string): void {
    const probe = new DatabaseSync(sourcePath, { readOnly: true, timeout: 5_000 })
    try {
      assertBackupContents(probe, LOCAL_MIGRATIONS.map(migration => migration.version),
        bytes => createHash('sha256').update(bytes).digest('hex'))
      const version = probe.prepare('SELECT max(version) AS version FROM schema_migrations').get() as { version: number }
      const buildVersion = Math.max(...LOCAL_MIGRATIONS.map((migration) => migration.version))
      if (version.version > buildVersion) throw new OutdatedBuildError(version.version, buildVersion)
    } finally {
      probe.close()
    }
  }

  private migrate(): void {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      this.database.exec(LOCAL_MIGRATIONS[0].sql)
      const appliedRows = this.database.prepare(
        'SELECT version FROM schema_migrations',
      ).all() as Array<{ version: number }>
      const applied = new Set(appliedRows.map((row) => row.version))
      this.assertBuildIsNotOlderThanDatabase(applied)

      for (const migration of LOCAL_MIGRATIONS) {
        if (applied.has(migration.version)) continue
        this.database.exec(migration.sql)
        this.database.prepare(
          'INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)',
        ).run(migration.version, new Date().toISOString())
      }
      this.database.exec(LOCAL_PERFORMANCE_INDEXES_SQL)

      this.database.exec('COMMIT')
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  /**
   * Міграції котяться лише вперед, тому версія бази, більша за найновішу
   * відому програмі, означає рівно одне: цей exe старіший за дані.
   */
  private assertBuildIsNotOlderThanDatabase(applied: ReadonlySet<number>): void {
    const databaseVersion = Math.max(0, ...applied)
    const buildVersion = Math.max(0, ...LOCAL_MIGRATIONS.map((migration) => migration.version))
    if (databaseVersion > buildVersion) throw new OutdatedBuildError(databaseVersion, buildVersion)
  }

  private closedCleanly(): boolean {
    const row = this.database.prepare("SELECT value_json FROM app_meta WHERE key = 'clean_close'").get() as { value_json: string } | undefined
    return row?.value_json === 'true'
  }

  private assertIntegrity(): void {
    const row = this.database.prepare('PRAGMA quick_check').get() as
      | { quick_check: string }
      | undefined
    const result = row?.quick_check
    if (result !== 'ok') {
      throw new Error(`Локальна база пошкоджена: ${result ?? 'невідома помилка'}`)
    }
  }

  private getOrCreateDeviceId(): string {
    const row = this.database.prepare(
      "SELECT value_json FROM app_meta WHERE key = 'device_id'",
    ).get() as { value_json: string } | undefined
    if (row) return JSON.parse(row.value_json) as string

    const deviceId = randomUUID()
    this.database.prepare(`
      INSERT INTO app_meta(key, value_json, updated_at)
      VALUES ('device_id', ?, ?)
    `).run(JSON.stringify(deviceId), new Date().toISOString())
    return deviceId
  }

  exec(sql: string): void {
    this.database.exec(sql)
  }

  prepare(sql: string): StatementSync {
    const cached = this.statements.get(sql)
    if (cached) {
      this.statements.delete(sql)
      this.statements.set(sql, cached)
      return cached
    }
    const statement = this.database.prepare(sql)
    this.statements.set(sql, statement)
    if (this.statements.size > MAX_CACHED_STATEMENTS) this.statements.delete(this.statements.keys().next().value!)
    return statement
  }

  transaction<T>(work: () => T): T {
    return this.runTransaction(work, 'BEGIN IMMEDIATE')
  }

  /** Consistent WAL snapshot for multi-query reads, without taking the writer lock. */
  readSnapshot<T>(work: () => T): T {
    return this.runTransaction(work, 'BEGIN')
  }

  private runTransaction<T>(work: () => T, begin: 'BEGIN' | 'BEGIN IMMEDIATE'): T {
    if (Object.prototype.toString.call(work) === '[object AsyncFunction]') throw new Error('LOCAL_ASYNC_TRANSACTION_FORBIDDEN')
    const savepoint = this.database.isTransaction ? `forsage_nested_${++this.transactionSequence}` : null
    this.database.exec(savepoint ? `SAVEPOINT ${savepoint}` : begin)
    try {
      const result = work()
      if (result != null && (typeof result === 'object' || typeof result === 'function') && typeof (result as { then?: unknown }).then === 'function') {
        // Do not let a rejected callback become an unhandled process rejection.
        void Promise.resolve(result).catch(() => {})
        throw new Error('LOCAL_ASYNC_TRANSACTION_FORBIDDEN')
      }
      this.database.exec(savepoint ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT')
      return result
    } catch (error) {
      if (savepoint) this.database.exec(`ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`)
      else this.database.exec('ROLLBACK')
      throw error
    }
  }

  info(): LocalDatabaseInfo {
    const pending = this.database.prepare(`
      SELECT count(*) AS count
      FROM sync_outbox
      WHERE status IN ('pending', 'failed')
    `).get() as { count: number }
    const schema = this.database.prepare(
      'SELECT max(version) AS version FROM schema_migrations',
    ).get() as { version: number | null }

    return {
      databasePath: this.databasePath,
      deviceId: this.deviceId,
      schemaVersion: schema.version ?? 0,
      pendingOperations: pending.count,
    }
  }


  /** Бекапи цієї бази — від найсвіжішого. */
  listBackups(): LocalDatabaseBackup[] {
    return LocalDatabase.listBackups(this.dataRoot)
  }

  async backupIfDue(maxAgeMs = 60 * 60_000, retain = 24): Promise<string | null> {
    if (this.backupInProgress) return this.backupInProgress
    const existing = this.listBackups()
    if (existing[0] && Date.now() - Date.parse(existing[0].createdAt) < Math.max(60_000, maxAgeMs)) {
      return null
    }

    const destination = await this.backupNow()
    for (const stale of backupsToPrune(this.listBackups(), retain)) {
      unlinkSync(stale.filePath)
    }
    return destination
  }

  backupNow(): Promise<string> {
    if (this.backupInProgress) return this.backupInProgress
    if (!this.database.isOpen) return Promise.reject(new Error('LOCAL_DATABASE_NOT_READY'))
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').replace('Z', '')
    const destination = path.join(this.backupsPath, `Forsage-${stamp}-${randomUUID().slice(0, 8)}.db`)
    const partial = `${destination}.partial`
    const operation = assertBackupSpace(this.backupsPath, this.databasePath)
      .then(() => createVerifiedBackup(this.databasePath, partial)).then(() => {
      // Неповний або неперевірений файл ніколи не потрапляє до списку копій.
      renameSync(partial, destination)
      return destination
    }).catch((error) => {
      if (existsSync(partial)) unlinkSync(partial)
      throw error
    })
    this.backupInProgress = operation
    const release = () => { if (this.backupInProgress === operation) this.backupInProgress = null }
    operation.then(release, release)
    return operation
  }

  async waitForBackup(): Promise<void> {
    await this.backupInProgress
  }

  /** A background writer owns a separate connection. WAL readers keep working;
   * synchronous competing writes must fail promptly, never stall the event loop.
   * The caller's promise must settle only after its worker has actually exited. */
  runBackgroundWrite<T>(work: () => Promise<T>): Promise<T> {
    if (!this.database.isOpen) return Promise.reject(new Error('LOCAL_DATABASE_NOT_READY'))
    if (this.database.isTransaction) return Promise.reject(new Error('LOCAL_ASYNC_TRANSACTION_FORBIDDEN'))
    if (this.backgroundWriteActive) return Promise.reject(new Error('Копіювання вже триває. Дочекайтеся завершення.'))
    const prior = Number((this.database.prepare('PRAGMA busy_timeout').get() as { timeout: number }).timeout)
    this.database.exec('PRAGMA busy_timeout = 0')
    this.backgroundWriteActive = true
    let pending: Promise<T>
    try { pending = Promise.resolve(work()) } catch (error) { pending = Promise.reject(error) }
    const finished = pending.finally(() => {
      try { if (this.database.isOpen) this.database.exec('PRAGMA busy_timeout = ' + prior) }
      finally { this.backgroundWriteActive = false; this.backgroundWrite = null }
    })
    this.backgroundWrite = finished
    return finished
  }

  async waitForBackgroundWrite(): Promise<void> {
    await this.backgroundWrite
  }

  close(): void {
    if (this.backgroundWriteActive) throw new Error('Копіювання ще триває. Базу поки не закрито.')
    if (!this.database.isOpen) return
    // Позначка штатного закриття: наступне відкриття може не перевіряти всі сторінки (див. конструктор).
    if (this.primary) try {
      this.database.prepare("INSERT OR REPLACE INTO app_meta(key, value_json, updated_at) VALUES ('clean_close', 'true', ?)").run(new Date().toISOString())
    } catch { /* без позначки наступний запуск просто перевірить базу повністю */ }
    try { this.database.exec('PRAGMA wal_checkpoint(TRUNCATE)') }
    finally {
      this.statements.clear()
      this.database.close()
    }
  }
}
