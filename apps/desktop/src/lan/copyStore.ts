import path from 'node:path'
import { Worker, parentPort, workerData } from 'node:worker_threads'
import { LocalDatabase } from '../db/localDatabase'
import { LocalCatalogRepository } from '../repositories/catalogRepository'
import { LocalOrderRepository } from '../repositories/orderRepository'
import { LocalPosRepository } from '../repositories/posRepository'
import { COPY_GROUPS, COPY_TABLES, type CopyGroup, type CopyPage } from './copyTables'
import { replaceOrderCopyNotes } from './orderCopyNotes'
import { replaceCopyReceipts } from './copyReceipts'

/**
 * 08.12.2026: копія даних головного ПК на ПК менеджера (див. copyTables.ts). Окремий файл `<дані>/lan-copy/data/forsage.db`
 * з тією самою будовою, що й база каси, — тому пошук товарів, клієнтів і замовлень працює тим самим кодом, що й на
 * головному ПК. Власна база ПК менеджера (вхід, черга офлайн-замовлень) цим не зачіпається; копії бази, флешка й
 * «Відновити» її не бачать. Копія лише для читання без звʼязку — у неї нічого не пишуть, крім заміни з головного ПК.
 */
export type CopyStamps = Partial<Record<CopyGroup, string>>
const STAMP_KEY = 'lan-copy:at:'
const ANSWER_KEY = 'lan-copy:answer:'

export class LanCopyStore {
  private db: LocalDatabase | null = null
  private catalogRepo: LocalCatalogRepository | null = null
  private posRepo: LocalPosRepository | null = null
  private ordersRepo: LocalOrderRepository | null = null

  constructor(private readonly root: string) {}

  static forDataRoot(dataRoot: string): LanCopyStore {
    return new LanCopyStore(path.join(dataRoot, 'lan-copy'))
  }

  private database(): LocalDatabase {
    if (!this.db) this.db = new LocalDatabase(this.root)
    return this.db
  }

  // The cashier can keep reading the previous snapshot while SQLite commits a large catalog.
  async install(group: CopyGroup, pages: CopyPage[], at: string): Promise<void> {
    if (pages.reduce((count, page) => count + page.rows.length, 0) < 1000) return this.replaceGroup(group, pages, at)
    const db = this.database()
    const identity = { deviceId: db.deviceId, schemaVersion: db.info().schemaVersion }
    await new Promise<void>((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'copyStore.js'), {
        workerData: { lanReplica: true, root: this.root, identity, group, pages, at },
      })
      const timer = setTimeout(() => { void worker.terminate() }, 120_000)
      let committed = false
      worker.on('message', value => { committed = value === 'committed' })
      worker.on('error', reject)
      worker.on('exit', code => {
        clearTimeout(timer)
        if (code || !committed) reject(new Error('Оновлення локальної копії перервано'))
        else resolve()
      })
    })
  }

  static applyInWorker(): void {
    const store = new LanCopyStore(workerData.root)
    store.db = new LocalDatabase(workerData.root, workerData.identity)
    try { store.replaceGroup(workerData.group, workerData.pages, workerData.at) }
    finally { store.close() }
    parentPort!.postMessage('committed')
  }

  /** Замінює всі таблиці групи разом: або вся група нова, або лишається попередня. */
  replaceGroup(group: CopyGroup, pages: CopyPage[], at: string): void {
    const db = this.database()
    const tables = COPY_TABLES.filter(spec => spec.group === group).map(spec => spec.table)
    for (const page of pages) if (!tables.includes(page.table)) throw new Error(`Таблиця ${page.table} не належить до групи ${group}`)
    for (const table of tables) {
      const parts = pages.filter(page => page.table === table)
      if (!parts.length || parts.at(-1)?.next !== null) throw new Error('Неповна копія: ' + table)
    }
    // Таблиці копії посилаються одна на одну (товар → категорія, позиція → замовлення); групи приходять у різний час.
    db.exec('PRAGMA foreign_keys = OFF')
    try {
      db.transaction(() => {
        // 21.12.2026 (перевірка агентами, пункт 6): тригери історії станів позицій (схема 31) спрацьовують і на
        // перезапис копії — кожні ~2 хв дописували рядки, яких на головному ПК немає. Копія історію не веде:
        // усе, що тригери додали за цей перезапис, прибираємо в тій самій транзакції.
        const history = group === 'orders' && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='order_item_status_history'").get()
        const historyBefore = history ? (db.prepare('SELECT COALESCE(MAX(id), 0) id FROM order_item_status_history').get() as { id: number }).id : 0
        for (const table of tables) {
          const own = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(column => column.name))
          db.prepare(`DELETE FROM ${table}`).run()
          for (const page of pages.filter(candidate => candidate.table === table)) {
            // Різні збірки на двох ПК: беремо лише спільні стовпці.
            const picked = page.columns.map((column, index) => ({ column, index })).filter(entry => own.has(entry.column) && /^[a-z_][a-z0-9_]*$/.test(entry.column))
            if (!picked.some(entry => entry.column === 'id') || !picked.some(entry => entry.column === 'tenant_id')) {
              throw new Error('Несумісна копія: ' + table)
            }
            const insert = db.prepare(`INSERT INTO ${table} (${picked.map(entry => entry.column).join(',')}) VALUES (${picked.map(() => '?').join(',')})`)
            for (const row of page.rows) insert.run(...picked.map(entry => row[entry.index] as never))
          }
        }
        if (history) db.prepare('DELETE FROM order_item_status_history WHERE id > ?').run(historyBefore)
        if (group==='orders') {
          replaceOrderCopyNotes(db,pages,at)
          replaceCopyReceipts(db,pages)
        }
        db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at')
          .run(STAMP_KEY + group, JSON.stringify(at), new Date().toISOString())
      })
    } finally {
      db.exec('PRAGMA foreign_keys = ON')
    }
  }

  /** Коли кожна група востаннє прийшла з головного ПК. */
  stamps(): CopyStamps {
    const result: CopyStamps = {}
    for (const group of COPY_GROUPS) {
      const row = this.database().prepare('SELECT value_json FROM app_meta WHERE key = ?').get(STAMP_KEY + group) as { value_json: string } | undefined
      if (row) result[group] = JSON.parse(row.value_json) as string
    }
    return result
  }

  has(group: CopyGroup): boolean {
    return Boolean(this.stamps()[group])
  }

  /** Остання відповідь головного ПК на невелике читання (налаштування, постачальники) — для бланка без звʼязку. */
  rememberAnswer(key: string, value: unknown): void {
    this.database().prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at')
      .run(ANSWER_KEY + key, JSON.stringify(value ?? null), new Date().toISOString())
  }

  answer(key: string): { value: unknown; at: string } | null {
    const row = this.database().prepare('SELECT value_json, updated_at FROM app_meta WHERE key = ?').get(ANSWER_KEY + key) as { value_json: string; updated_at: string } | undefined
    return row ? { value: JSON.parse(row.value_json), at: row.updated_at } : null
  }

  catalog(): LocalCatalogRepository {
    if (!this.catalogRepo) this.catalogRepo = new LocalCatalogRepository(this.database())
    return this.catalogRepo
  }

  pos(): LocalPosRepository {
    if (!this.posRepo) this.posRepo = new LocalPosRepository(this.database())
    return this.posRepo
  }

  orders(): LocalOrderRepository {
    if (!this.ordersRepo) this.ordersRepo = new LocalOrderRepository(this.database())
    return this.ordersRepo
  }

  close(): void {
    try { this.db?.close() } catch { /* уже закрита */ }
    this.db = null
    this.catalogRepo = null
    this.posRepo = null
    this.ordersRepo = null
  }
}

if (parentPort && workerData?.lanReplica === true) LanCopyStore.applyInWorker()
