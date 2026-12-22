import { randomUUID } from 'node:crypto'
import { wakeDependentCopies } from './wakeDependentCopies'
import { writePullCompletion } from './syncPullCompletion'
import type { LocalDatabase } from '../db/localDatabase'
import { DEFAULT_TENANT_ID, type LocalBootstrapImportResult, type LocalBootstrapSnapshot, type LocalSyncOutboxOperation, type LocalSyncPullChanges, type LocalSyncPullResult, type LocalSyncPullState, type LocalSyncPushResult, type LocalSyncStuckOperation } from '../db/localTypes'
import { LocalBootstrapRepository } from './bootstrapRepository'
import { MAX_OUTBOX_ATTEMPTS, STUCK_OUTBOX_RETRY_MS } from './outboxPolicy'
import { outboxDependencyKeys, type OutboxDependencyRow } from './outboxDependencies'
import { LocalProblemRepository } from './problemRepository'
import { ChunkedSyncApplier } from './chunkedSyncApplier'
import type { LocalSyncPullExecutor } from './syncPullWorker'
import { readServerResetGeneration } from './localTenantReset'
import { recoverInventoryDocumentCopies } from './inventoryCopyRecovery'
import { attachBalanceSnapshots } from './balanceSnapshot'
import { matchesCompletedInventory } from './inventoryCopyValidation'
import { supersededProductSequences, type ProductOutboxVersion } from './productOutboxCoalescing'

const SERVER_PULL_SCOPE = 'desktop_server_pull'
const LAST_REFERENCE_SYNC_KEY = 'desktop_last_reference_sync_at'
const CORRUPT_OUTBOX_RETRY_MS = 5 * 60_000
function nowIso(): string {
  return new Date().toISOString()
}

/**
 * Каса свідомо працює без інтернету, тож обрив зв'язку — очікуваний стан, а не
 * проблема для журналу. Інакше журнал заповнився б однією й тією ж подією
 * за кожен магазинний день без мережі.
 */
const OFFLINE_ERROR_MARKERS = [
  'fetch failed', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN',
  'ETIMEDOUT', 'network', 'Немає зв', 'офлайн',
]

function isOfflineError(error: string | null | undefined): boolean {
  if (!error) return false
  const text = String(error).toLowerCase()
  return OFFLINE_ERROR_MARKERS.some((marker) => text.includes(marker.toLowerCase()))
}

function parseStoredString(valueJson: string | undefined): string | null {
  if (!valueJson) return null
  try {
    const parsed = JSON.parse(valueJson)
    return typeof parsed === 'string' ? parsed : null
  } catch {
    return null
  }
}
type OutboxCandidateRow = {
  sequence: number
  operation_id: string
  tenant_id: string
  device_id: string
  aggregate_type: string
  aggregate_id: string
  operation_type: string
  payload_json: string
  created_at: string
  attempts: number
  last_error: string | null
  next_attempt_at: string | null
  status: 'pending' | 'failed'
}

/**
 * Чи лишилася по цьому товару невідправлена робота — байдуже, під яким
 * документом. Ревізія, прихід і продаж міняють залишок товару, але живуть у
 * черзі під власним aggregate_type, тому перевірка «немає операції по товару»
 * їх не бачила: позначку «змінено локально» знімали з товару, поки його
 * підрахунок ще не доїхав на сервер.
 *
 * Умова свідомо в SQL: payload накладної важить сотні кілобайт, і розбирати
 * його в JS на кожне підтвердження було б дорожче, ніж дати це зробити SQLite.
 */
function unsyncedProductWorkExists(productExpression: string, tenantExpression: string): string {
  return `EXISTS (
    SELECT 1 FROM sync_outbox o
    WHERE o.status <> 'synced'
      AND o.tenant_id = ${tenantExpression}
      AND (
        (o.aggregate_type = 'product' AND o.aggregate_id = ${productExpression})
        OR (
          json_valid(o.payload_json)
          AND (
            json_extract(o.payload_json, '$.product_id') = ${productExpression}
            OR (o.operation_type = 'product.catalog_cleanup' AND EXISTS (
              SELECT 1 FROM json_each(o.payload_json, '$.source_ids') source
              WHERE source.value = ${productExpression}
            ))
            OR EXISTS (
              SELECT 1 FROM json_each(o.payload_json, '$.items') item
              WHERE json_valid(item.value)
                AND json_extract(item.value, '$.product_id') = ${productExpression}
            )
          )
        )
      )
  )`
}

interface OutboxDropCandidate {
  sequence: number
  tenant_id: string
  aggregate_type: string
  aggregate_id: string
  operation_type: string
  attempts: number
  last_error: string | null
  payload_json: string | null
}


export class LocalSyncRepository {
  private readonly problems: LocalProblemRepository

  constructor(private readonly db: LocalDatabase, private readonly signMirror?: (text: string) => string,
    private readonly pullExecutor?: LocalSyncPullExecutor) {
    this.problems = new LocalProblemRepository(db)
    recoverInventoryDocumentCopies(db)
    this.coalesceSupersededProductOperations()
    this.recoverLegacyReturnOutbox()
    this.recoverMissingCustomerVehicleOutbox()
    this.recoverOrphanProductDirtyFlags()
    this.recoverOrphanReturnedSaleDirtyFlags()
    this.recoverAcknowledgedDirtyFlags()
    this.wakeStuckOperations()
    this.autoResolveStaleInventories()
    this.releaseOrphanedReserves()
  }

  getPullState(): LocalSyncPullState {
    const row = this.db.prepare(`
      SELECT pull_cursor, last_success_at, last_error
      FROM sync_state
      WHERE scope = ?
    `).get(SERVER_PULL_SCOPE) as {
      pull_cursor: string | null
      last_success_at: string | null
      last_error: string | null
    } | undefined
    const referenceRow = this.db.prepare(`
      SELECT value_json
      FROM app_meta
      WHERE key = ?
    `).get(LAST_REFERENCE_SYNC_KEY) as { value_json: string } | undefined

    return {
      cursor: row?.pull_cursor ?? null,
      last_success_at: row?.last_success_at ?? null,
      last_reference_sync_at: parseStoredString(referenceRow?.value_json),
      reset_generation: readServerResetGeneration(this.db),
      last_error: row?.last_error ?? null,
    }
  }

  /**
   * Здоров'я синхронізації для індикатора в UI:
   *  - pending  — щойно створені, ще не відправлені;
   *  - retrying — впали, але ще будуть повторені швидко (attempts < MAX);
   *  - stuck    — вичерпали швидкі спроби (attempts >= MAX). Каса й далі
   *               пробує їх сама раз на STUCK_OUTBOX_RETRY_MS, тож зазвичай
   *               вони розсмоктуються без людини; лічильник потрібен власнику
   *               для звірки, а не касиру для чергування біля значка.
   */
  lastPushAt(): string | null {
    const row = this.db.prepare(`SELECT MAX(synced_at) AS stamp FROM sync_outbox
      WHERE status='synced' AND last_error IS NULL`).get() as { stamp: string | null }
    return row.stamp
  }

  getSyncStatus(): {
    pending: number
    retrying: number
    stuck: number
    total: number
    oldest_created_at: string | null
    last_error: string | null
    pull_last_success_at: string | null
    pull_last_error: string | null
  } {
    const counts = this.db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'failed' AND attempts < ${MAX_OUTBOX_ATTEMPTS} THEN 1 ELSE 0 END) AS retrying,
        SUM(CASE WHEN status = 'failed' AND attempts >= ${MAX_OUTBOX_ATTEMPTS} THEN 1 ELSE 0 END) AS stuck,
        MIN(created_at) AS oldest_created_at
      FROM sync_outbox
      WHERE status IN ('pending', 'failed')
    `).get() as {
      pending: number | null
      retrying: number | null
      stuck: number | null
      oldest_created_at: string | null
    } | undefined

    const lastError = this.db.prepare(`
      SELECT last_error FROM sync_outbox
      WHERE status = 'failed' AND last_error IS NOT NULL
      ORDER BY sequence DESC LIMIT 1
    `).get() as { last_error: string | null } | undefined

    const pull = this.getPullState()
    const pending = counts?.pending ?? 0
    const retrying = counts?.retrying ?? 0
    const stuck = counts?.stuck ?? 0
    return {
      pending,
      retrying,
      stuck,
      total: pending + retrying + stuck,
      oldest_created_at: counts?.oldest_created_at ?? null,
      last_error: lastError?.last_error ?? null,
      pull_last_success_at: pull.last_success_at,
      pull_last_error: pull.last_error,
    }
  }

  /**
   * Операції, які вичерпали швидкі спроби. Каса повертається до них сама раз
   * на кілька годин, але список потрібен власнику: якщо рядок висить довго,
   * причина не лікується повтором і про неї треба знати.
   * Payload навмисно НЕ віддаємо: у накладній чи чеку він на сотні кілобайт,
   * а для екрана «застрягло» потрібні лише тип, час і текст помилки.
   */
  listStuck(limit = 100): LocalSyncStuckOperation[] {
    const maxRows = Math.max(1, Math.min(500, limit))
    return this.db.prepare(`
      SELECT sequence, operation_id, aggregate_type, aggregate_id,
             operation_type, created_at, attempts, last_error
      FROM sync_outbox
      WHERE status = 'failed' AND attempts >= ${MAX_OUTBOX_ATTEMPTS}
      ORDER BY sequence ASC
      LIMIT ?
    `).all(maxRows) as unknown as LocalSyncStuckOperation[]
  }

  /**
   * Розбудити застрягле при старті каси.
   *
   * Раніше це робила людина кнопкою «Повторити»: усунули причину на сервері —
   * натиснули. Кнопки більше немає й не буде: власник не має розбирати чергу
   * (див. `REFACTOR_PLAN.md`, ітерація 5). Натомість кожен запуск програми —
   * природний привід спробувати ще раз: між учора і сьогодні міг зʼявитися
   * інтернет, доїхати деплой, виправитися дані.
   *
   * Скидаємо ЛИШЕ час наступної спроби, не лічильник: рядок пробує один раз
   * зараз і, якщо знову не вийшло, повертається до рідкісного розкладу раз на
   * шість годин. Інакше кожен перезапуск давав би тридцять марних звернень
   * поспіль по кожній безнадійній операції.
   *
   * Рядки, які ще ретраяться самі, не чіпаємо — скидання їхнього
   * next_attempt_at зламало б експоненційні паузи й влаштувало шторм.
   */
  wakeStuckOperations(): { woken: number } {
    const result = this.db.prepare(`
      UPDATE sync_outbox
      SET next_attempt_at = NULL
      WHERE status = 'failed' AND attempts >= ${MAX_OUTBOX_ATTEMPTS}
        AND next_attempt_at IS NOT NULL
    `).run()
    return { woken: Number(result.changes ?? 0) }
  }

  /**
   * Копіювати документ окремо від актуального залишку.
   *
   * Йдеться про операції, яких сервер не прийме ніколи: наприклад ревізію з
   * серпня, відхилену тому, що відтоді залишок змінили інші проведені
   * документи. Повтор тут не допоможе, а поки рядок висить у черзі, він
   * тримає за собою все наступне по тих самих товарах.
   *
   * Викликається лише правилами самої каси. Кнопки для цього свідомо немає:
   * власник не має розбирати чергу руками — програма мусить давати раду
   * сама, як це роблять 1С та інші облікові системи. Слід лишається в
   * журналі проблем. Успіх фіксуємо тільки після відповіді сервера.
   */
  private queueInventoryCopies(sequences: number[]): { queued: number; corrected: number } {
    const dropped: OutboxDropCandidate[] = []
    let corrected = 0

    this.db.transaction(() => {
      for (const sequence of sequences) {
        const row = this.db.prepare(`
          SELECT sequence, tenant_id, aggregate_type, aggregate_id,
                 operation_type, attempts, last_error, payload_json
          FROM sync_outbox
          WHERE sequence = ? AND status = 'failed' AND attempts >= ${MAX_OUTBOX_ATTEMPTS}
          LIMIT 1
        `).get(sequence) as OutboxDropCandidate | undefined
        if (!row) continue

        this.db.prepare(`
          UPDATE sync_outbox
          SET operation_type = 'inventory.document_copied', status = 'pending',
              synced_at = NULL, attempts = 0, next_attempt_at = NULL, last_error = ?
          WHERE sequence = ?
        `).run(
          `Очікує копіювання документа без повторного перерахунку залишків. Остання відповідь: ${row.last_error ?? 'без пояснення'}`,
          sequence,
        )
        dropped.push(row)
      }

      // Документ поставлено в чергу, але сервер лишився з чужим залишком: саме ця
      // операція мала його вирівняти. Каса — джерело правди для залишків
      // (веб для вечірньої звірки), тому надсилаємо свій залишок як
      // виправлення. Без цього зняття з черги лікує чергу і залишає
      // розбіжність, через яку її й довелося чіпати.
      corrected = this.enqueueStockCorrections(dropped)
    })

    // Журнал пишемо після коміту: він фіксує те, що вже сталося з чергою.
    for (const row of dropped) {
      this.problems.record({
        source: 'sync',
        code: 'sync.inventory_copy_queued',
        severity: 'warning',
        title: 'Ревізія очікує копіювання на сервер',
        detail: `Сервер відхиляв її як застарілу: ${row.last_error ?? 'без пояснення'}. Документ і актуальний залишок поставлено в чергу окремо. Локальні дані не змінено.`,
        entity_type: row.aggregate_type,
        entity_id: row.aggregate_id,
        context: { sequence: row.sequence, attempts: row.attempts, operation_type: row.operation_type },
        tenant_id: row.tenant_id,
      })
    }

    return { queued: dropped.length, corrected }
  }

  /**
   * Залишок з каси як виправлення для сервера. Надсилаємо тільки кількість:
   * решту полів сервер бере зі свого рядка, щоб ціна, змінена у вебі, не
   * поїхала назад разом зі складом.
   */
  private enqueueStockCorrections(operations: Array<{
    tenant_id: string
    aggregate_type: string
    aggregate_id: string
    payload_json: string | null
  }>): number {
    const byTenant = new Map<string, Set<string>>()
    for (const operation of operations) {
      let payload: any = null
      try { payload = operation.payload_json ? JSON.parse(operation.payload_json) : null } catch { payload = null }
      const ids = new Set<string>()
      if (operation.aggregate_type === 'product') ids.add(operation.aggregate_id)
      if (typeof payload?.product_id === 'string') ids.add(payload.product_id)
      for (const item of Array.isArray(payload?.items) ? payload.items : []) {
        if (typeof item?.product_id === 'string') ids.add(item.product_id)
      }
      if (ids.size === 0) continue
      const bucket = byTenant.get(operation.tenant_id) ?? new Set<string>()
      for (const id of ids) bucket.add(id)
      byTenant.set(operation.tenant_id, bucket)
    }

    const timestamp = nowIso()
    let queued = 0
    for (const [tenantId, productIds] of byTenant) {
      for (const productId of productIds) {
        const product = this.db.prepare(`
          SELECT id, sku, name, COALESCE(qty_on_hand, 0) AS qty_on_hand
          FROM products
          WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
          LIMIT 1
        `).get(productId, tenantId) as
          { id: string; sku: string; name: string; qty_on_hand: number } | undefined
        // Видаленого товару на сервері вирівнювати нічого.
        if (!product) continue

        queued += this.queueStockCorrection(tenantId, product, Number(product.qty_on_hand ?? 0))
      }
    }
    return queued
  }

  /**
   * Один рядок «ось стільки товару насправді» для сервера. Надсилаємо лише
   * кількість: решту полів сервер бере зі свого рядка, щоб ціна, змінена у
   * вебі, не поїхала назад разом зі складом.
   */
  private queueStockCorrection(
    tenantId: string,
    product: { id: string; sku: string; name: string },
    qtyOnHand: number,
  ): number {
    const timestamp = nowIso()
    this.db.prepare(`
      INSERT INTO sync_outbox (
        operation_id, tenant_id, device_id, aggregate_type, aggregate_id,
        operation_type, payload_json, status, created_at
      )
      VALUES (?, ?, ?, 'product', ?, 'product.upsert', ?, 'pending', ?)
    `).run(
      randomUUID(), tenantId, this.db.deviceId, product.id,
      JSON.stringify({
        id: product.id,
        tenant_id: tenantId,
        sku: product.sku,
        name: product.name,
        qty_on_hand: qtyOnHand,
        stock_correction: true,
      }),
      timestamp,
    )
    return 1
  }

  /**
   * Ревізія, яку сервер відхиляє як застарілу, безнадійна за визначенням:
   * залишок відтоді змінили інші проведені документи, і застосувати старий
   * перерахунок означало б відкотити склад назад. Раніше такий рядок висів у
   * черзі вічно, тримав за собою все по тих самих товарах — і власник ішов
   * рахувати ще раз, бо кількість «знову не та».
   *
   * Це правило, а не вибір, тому питати нікого не треба: каса — джерело
   * правди для залишків. Копіюємо документ і окремо надсилаємо свою кількість.
   *
   * Після вичерпання спроб звіряємо повний документ із локальною ревізією.
   * Очікувати пізніші операції не можна: вони самі можуть чекати цю ревізію.
   */
  private autoResolveStaleInventories(): number {
    const candidates = this.db.prepare(`
      SELECT sequence, tenant_id, aggregate_id, payload_json
      FROM sync_outbox
      WHERE status = 'failed'
        AND attempts >= ${MAX_OUTBOX_ATTEMPTS}
        AND operation_type = 'inventory.completed'
        AND (
          last_error LIKE '%змінився після початку ревізії%'
          OR last_error LIKE '%SYNC_INVENTORY_CONFLICT%'
        )
    `).all() as Array<{ sequence: number; tenant_id: string; aggregate_id: string; payload_json: string | null }>
    if (candidates.length === 0) return 0

    const ready = candidates.filter((candidate) => {
      let payload: any = null
      try { payload = candidate.payload_json ? JSON.parse(candidate.payload_json) : null } catch { return false }
      // Waiting for later product work deadlocks: that work waits behind this count.
      // Copy only after checking every item against the completed local document.
      return matchesCompletedInventory(this.db, candidate.tenant_id, candidate.aggregate_id, payload)
    })
    if (ready.length === 0) return 0

    return this.queueInventoryCopies(ready.map((candidate) => candidate.sequence)).queued
  }

  /**
   * БАГ-5 FIX (07.11.2026): При запуску звільняємо резерви, що залишились
   * прив'язаними до замовлень у термінальному стані (completed / archived / canceled).
   *
   * Такі «примарні» резерви виникали через:
   *   – clearChildren('stock_reserves', ...) у order.completed знімав лише dirty_at,
   *     але не виставляв released_at (виправлено у БАГ-1, але старі рядки лишились);
   *   – order.canceled не мав обробника звільнення резервів взагалі.
   *
   * Цей метод запускається один раз при кожному старті програми, тому «старі»
   * бази також очищуються автоматично після оновлення.
   */
  private releaseOrphanedReserves(): void {
    const now = new Date().toISOString()
    this.db.prepare(`
      UPDATE stock_reserves
      SET released_at = COALESCE(released_at, ?),
          updated_at  = ?
      WHERE released_at IS NULL
        AND deleted_at  IS NULL
        AND order_id    IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM customer_orders o
          WHERE o.id = stock_reserves.order_id
            AND o.status IN ('completed', 'archived', 'canceled')
        )
    `).run(now, now)
  }

  /**
   * Продаж, який сервер не пускає через відʼємний залишок.
   *
   * Це не помилка каси: товар зі складу пішов, чек надрукований, гроші в
   * касі. Сервер просто не знає про якийсь прихід і думає, що товару менше.
   * Викидати такий чек не можна — зникне виторг; лишати в черзі теж не
   * можна — він тримає все наступне по цих товарах.
   *
   * Повторно передаємо документ і поточний залишок. Не додаємо продане назад:
   * сервер тепер отримує копію чека, а не нову операцію списання.
   */
  private autoResolveBlockedSales(): number {
    const candidates = this.db.prepare(`
      SELECT sequence, tenant_id, payload_json
      FROM sync_outbox
      WHERE status = 'failed'
        AND attempts >= ${MAX_OUTBOX_ATTEMPTS}
        AND operation_type = 'sale.completed'
        AND last_error LIKE '%NEGATIVE_STOCK_BLOCKED%'
    `).all() as Array<{ sequence: number; tenant_id: string; payload_json: string | null }>
    if (candidates.length === 0) return 0

    let repaired = 0
    for (const candidate of candidates) {
      let payload: any = null
      try { payload = candidate.payload_json ? JSON.parse(candidate.payload_json) : null } catch { continue }
      const items = Array.isArray(payload?.items) ? payload.items : []
      if (items.length === 0) continue

      // Тільки коли по цих товарах більше нічого не стоїть у черзі: інакше
      // порядок документів ще може змінити залишок на сервері сам.
      const sold = new Map<string, number>()
      let blocked = false
      for (const item of items) {
        const productId = typeof item?.product_id === 'string' ? item.product_id : ''
        if (!productId) continue
        if (this.hasOtherUnsyncedWork(productId, candidate.sequence)) { blocked = true; break }
        sold.set(productId, (sold.get(productId) ?? 0) + Math.max(0, Number(item?.qty ?? 0)))
      }
      if (blocked || sold.size === 0) continue

      const queued = this.db.transaction(() => {
        let corrections = 0
        for (const productId of sold.keys()) {
          const product = this.db.prepare(`
            SELECT id, sku, name, COALESCE(qty_on_hand, 0) AS qty_on_hand
            FROM products
            WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
            LIMIT 1
          `).get(productId, candidate.tenant_id) as
            { id: string; sku: string; name: string; qty_on_hand: number } | undefined
          if (!product) continue
          corrections += this.queueStockCorrection(
            candidate.tenant_id,
            product,
            Number(product.qty_on_hand ?? 0),
          )
        }
        if (corrections === 0) return 0
        // Чек піде слідом за виправленням — черга тримає порядок за sequence.
        this.db.prepare(`
          UPDATE sync_outbox
          SET status = 'pending', attempts = 0, next_attempt_at = NULL, last_error = NULL
          WHERE sequence = ?
        `).run(candidate.sequence)
        return corrections
      })
      if (queued > 0) repaired += 1
    }
    return repaired
  }

  /** Чи тримає цей товар ще якась невідправлена операція, крім названої. */
  private hasOtherUnsyncedWork(productId: string, exceptSequence: number): boolean {
    const row = this.db.prepare(`
      SELECT 1 AS found FROM sync_outbox o
      WHERE o.status <> 'synced'
        AND o.sequence <> ?
        AND (
          (o.aggregate_type = 'product' AND o.aggregate_id = ?)
          OR (
            json_valid(o.payload_json)
            AND (
              json_extract(o.payload_json, '$.product_id') = ?
              OR EXISTS (
                SELECT 1 FROM json_each(o.payload_json, '$.items') item
                WHERE json_valid(item.value)
                  AND json_extract(item.value, '$.product_id') = ?
              )
            )
          )
        )
      LIMIT 1
    `).get(exceptSequence, productId, productId, productId) as { found: number } | undefined
    return row !== undefined
  }

  applyPullChanges(changes: LocalSyncPullChanges): LocalSyncPullResult {
    if (!changes.cursor) throw new Error('LOCAL_PULL_CURSOR_REQUIRED')
    const timestamp = nowIso()
    const tenantId = changes.tenant_id ?? DEFAULT_TENANT_ID
    const importer = new LocalBootstrapRepository(this.db)
    const result = this.db.transaction(() => {
      this.markPullAttempt(timestamp)
      return importer.applySyncChanges(tenantId, changes, () => {
        writePullCompletion(this.db, {
          cursor: changes.cursor, appliedAt: timestamp, referencesIncluded: changes.references_included,
        })
      })
    })
    return result
  }

  applyPullChangesChunked(changes: LocalSyncPullChanges): Promise<LocalSyncPullResult> {
    return (this.pullExecutor ?? new ChunkedSyncApplier(this.db)).applyPullChanges(changes)
  }

  importSnapshotChunked(snapshot: LocalBootstrapSnapshot): Promise<LocalBootstrapImportResult> {
    return (this.pullExecutor ?? new ChunkedSyncApplier(this.db)).importSnapshot(snapshot)
  }

  markPullFailed(error: string): void {
    const timestamp = nowIso()
    this.db.prepare(`
      INSERT INTO sync_state(scope, last_attempt_at, last_error, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(scope) DO UPDATE SET
        last_attempt_at = excluded.last_attempt_at,
        last_error = excluded.last_error,
        updated_at = excluded.updated_at
    `).run(SERVER_PULL_SCOPE, timestamp, error, timestamp)
    // Вимкнений інтернет — це нормальна робота офлайн-каси, а не проблема.
    // У журнал потрапляє лише те, що не лікується відновленням зв'язку.
    if (!isOfflineError(error)) {
      this.problems.record({
        source: 'sync',
        code: 'sync.pull_failed',
        severity: 'warning',
        title: 'Каса не змогла завантажити зміни з сервера',
        detail: error,
      })
    }
  }

  listPending(limit = 50): LocalSyncOutboxOperation[] {
    const currentTime = nowIso()
    const maxOperations = Math.max(1, Math.min(100, limit))
    const failedRows = this.db.prepare(`
      SELECT sequence, operation_id, tenant_id, device_id, aggregate_type,
             aggregate_id, operation_type, payload_json, created_at,
             attempts, last_error, next_attempt_at, status
      FROM sync_outbox
      WHERE status = 'failed'
      ORDER BY sequence ASC
    `).all() as unknown as OutboxCandidateRow[]

    // Failed operations are barriers only for the same aggregate or an explicit
    // supplier/product/invoice dependency. They must not freeze unrelated sales.
    const blockedAt = new Map<string, number>()
    const block = (keys: string[], sequence: number) => {
      for (const key of keys) {
        const current = blockedAt.get(key)
        if (current === undefined || sequence < current) blockedAt.set(key, sequence)
      }
    }
    for (const row of failedRows) {
      let payload: any = null
      try { payload = JSON.parse(row.payload_json) } catch {}
      block(outboxDependencyKeys(row, payload), row.sequence)
    }

    // Pending work is intentionally considered before retries. A failed retry
    // can therefore never block an independent fresh sale, while dependency
    // barriers above still preserve causal order for related rows.
    const rows = this.db.prepare(`
      SELECT sequence, operation_id, tenant_id, device_id, aggregate_type,
             aggregate_id, operation_type, payload_json, created_at,
             attempts, last_error, next_attempt_at, status
      FROM sync_outbox
      WHERE status IN ('pending', 'failed')
        AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
      ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, sequence ASC
    `).all(currentTime) as unknown as OutboxCandidateRow[]

    const operations: LocalSyncOutboxOperation[] = []
    const corruptSequences: number[] = []
    for (const row of rows) {
      let payload: any
      try {
        payload = JSON.parse(row.payload_json)
      } catch {
        corruptSequences.push(row.sequence)
        block(outboxDependencyKeys(row, null), row.sequence)
        continue
      }
      const keys = outboxDependencyKeys(row, payload)
      // A failed document may be waiting for this very catalog card after
      // coalescing retired an older copy. The prerequisite must be allowed to
      // arrive; otherwise the invoice and its missing product wait forever.
      // Keep the aggregate barrier (older versions of the same card), brand /
      // category barriers, and all stock-correction/deletion barriers intact.
      const catalogCopy = row.aggregate_type === 'product' && row.operation_type === 'product.upsert'
        && payload?.stock_correction !== true
      const ownReference = `${row.tenant_id}:reference:product:${row.aggregate_id}`
      const blocked = keys.some((key) => {
        if (catalogCopy && key === ownReference) return false
        const sequence = blockedAt.get(key)
        return sequence !== undefined && sequence < row.sequence
      })
      if (blocked) {
        block(keys, row.sequence)
        continue
      }
      operations.push({
        sequence: row.sequence,
        operation_id: row.operation_id,
        tenant_id: row.tenant_id,
        device_id: row.device_id,
        aggregate_type: row.aggregate_type,
        aggregate_id: row.aggregate_id,
        operation_type: row.operation_type,
        payload,
        created_at: row.created_at,
        attempts: row.attempts,
        last_error: row.last_error,
      })
      if (operations.length >= maxOperations) break
    }

    if (corruptSequences.length > 0) this.markCorruptPayloads(corruptSequences)
    return attachBalanceSnapshots(this.db, operations, this.signMirror)
  }
  applyPushResults(results: LocalSyncPushResult[]): void {
    const timestamp = nowIso()
    const rejected: number[] = []
    this.db.transaction(() => {
      const acknowledged: Array<{
        tenant_id: string
        aggregate_type: string
        aggregate_id: string
        operation_type: string
        payload_json: string | null
        created_at: string
      }> = []
      for (const result of results) {
        if (result.status === 'synced' || result.status === 'discarded') {
          const operation = this.db.prepare(`
            SELECT tenant_id, aggregate_type, aggregate_id, operation_type, payload_json, created_at
            FROM sync_outbox
            WHERE sequence = ? AND operation_id = ?
            LIMIT 1
          `).get(result.sequence, result.operation_id) as {
            tenant_id: string
            aggregate_type: string
            aggregate_id: string
            operation_type: string
            payload_json: string | null
            created_at: string
          } | undefined

          this.db.prepare(`
            UPDATE sync_outbox
            SET status = 'synced',
                synced_at = ?,
                last_error = NULL,
                next_attempt_at = NULL
            WHERE sequence = ?
              AND operation_id = ?
          `).run(timestamp, result.sequence, result.operation_id)
          // Discard is terminal, but the obsolete mutation was not accepted.
          if (operation && result.status === 'synced') acknowledged.push(operation)
          continue
        }

        const nextAttemptAt = new Date(Date.now() + this.retryDelayMs(result.sequence)).toISOString()
        const failure = this.db.prepare(`
          UPDATE sync_outbox
          SET status = 'failed',
              attempts = attempts + 1,
              last_error = ?,
              next_attempt_at = ?
          WHERE sequence = ?
            AND operation_id = ?
            AND status <> 'synced'
        `).run(result.error ?? 'Помилка синхронізації', nextAttemptAt, result.sequence, result.operation_id)
        if (failure.changes > 0) rejected.push(result.sequence)
      }
      // All statuses must be final before dirty flags are inspected. Otherwise
      // a reverse-ordered acknowledgement batch can leave a newer dirty_at orphaned.
      wakeDependentCopies(this.db, acknowledged)
      for (const operation of acknowledged) this.clearDirtyAfterPush(operation)
    })
    // Пишемо після коміту: журнал фіксує те, що вже реально сталося з чергою.
    this.recordRejectedOperations(rejected)
    // Черга лікує себе сама: власник не має розбирати її вручну.
    this.autoResolveStaleInventories()
    this.autoResolveBlockedSales()
  }

  /**
   * Відхилена сервером операція — це або незбережений товар, або незарахований
   * прихід. На касі це видно лише як «кількість не та», тому кожне відхилення
   * лишає слід у журналі, а вичерпані спроби підвищують його до окремої проблеми.
   */
  private recordRejectedOperations(sequences: number[]): void {
    if (sequences.length === 0) return
    for (const sequence of sequences) {
      const row = this.db.prepare(`
        SELECT tenant_id, aggregate_type, aggregate_id, operation_type, attempts, last_error
        FROM sync_outbox
        WHERE sequence = ?
        LIMIT 1
      `).get(sequence) as {
        tenant_id: string
        aggregate_type: string
        aggregate_id: string
        operation_type: string
        attempts: number
        last_error: string | null
      } | undefined
      if (!row) continue

      const exhausted = row.attempts >= MAX_OUTBOX_ATTEMPTS
      this.problems.record({
        source: 'sync',
        code: exhausted ? 'sync.operation_stuck' : 'sync.operation_rejected',
        severity: exhausted ? 'error' : 'warning',
        title: exhausted
          ? `Операцію «${row.operation_type}» сервер так і не прийняв`
          : `Сервер відхилив операцію «${row.operation_type}»`,
        detail: row.last_error,
        entity_type: row.aggregate_type,
        entity_id: row.aggregate_id,
        context: { sequence, attempts: row.attempts, operation_type: row.operation_type },
        tenant_id: row.tenant_id,
      })
    }
  }

  markBatchFailed(sequences: number[], error: string): void {
    if (sequences.length === 0) return
    const rejected: number[] = []
    this.db.transaction(() => {
      for (const sequence of sequences) {
        // Затримку рахуємо по кожному рядку окремо: давно застрягле не має
        // повертатися через 15 секунд і ганяти сервер по колу.
        const nextAttemptAt = new Date(Date.now() + this.retryDelayMs(sequence)).toISOString()
        const failure = this.db.prepare(`
          UPDATE sync_outbox
          SET status = 'failed',
              attempts = attempts + 1,
              last_error = ?,
              next_attempt_at = ?
          WHERE sequence = ?
            AND status <> 'synced'
        `).run(error, nextAttemptAt, sequence)
        if (failure.changes > 0) rejected.push(sequence)
      }
    })
    this.recordRejectedOperations(rejected)
  }


  private hasUnsyncedAggregate(tenantId: string, aggregateType: string, aggregateId: string): boolean {
    return Boolean(this.db.prepare(`
      SELECT 1 FROM sync_outbox
      WHERE tenant_id = ? AND aggregate_type = ? AND aggregate_id = ?
        AND status IN ('pending', 'failed', 'sending')
      LIMIT 1
    `).get(tenantId, aggregateType, aggregateId))
  }

  private clearDirtyAfterPush(operation: {
    tenant_id: string
    aggregate_type: string
    aggregate_id: string
    operation_type: string
    payload_json: string | null
    created_at: string
  }): void {
    // Acknowledging an older operation must never clear a dirty flag while a
    // newer retry for the same aggregate is still pending or failed.
    if (this.hasUnsyncedAggregate(operation.tenant_id, operation.aggregate_type, operation.aggregate_id)) return

    let payload: any = null
    try {
      payload = operation.payload_json ? JSON.parse(operation.payload_json) : null
    } catch {
      payload = null
    }

    const clearRow = (table: string, id: unknown, idColumn = 'id') => {
      if (typeof id !== 'string' || !id) return
      this.db.prepare(`
        UPDATE ${table}
        SET dirty_at = NULL
        WHERE ${idColumn} = ? AND (dirty_at IS NULL OR dirty_at <= ?)
      `).run(id, operation.created_at)
    }
    const clearChildren = (table: string, parentColumn: string, parentId: unknown) => {
      if (typeof parentId !== 'string' || !parentId) return
      this.db.prepare(`
        UPDATE ${table}
        SET dirty_at = NULL
        WHERE ${parentColumn} = ? AND (dirty_at IS NULL OR dirty_at <= ?)
      `).run(parentId, operation.created_at)
    }

    if (operation.operation_type === 'product.upsert' || operation.operation_type === 'product.deleted') {
      clearRow('products', operation.aggregate_id)
      return
    }

    if (operation.operation_type === 'product.catalog_cleanup') {
      clearRow('products', operation.aggregate_id)
      for (const id of Array.isArray(payload.source_ids) ? payload.source_ids : []) clearRow('products', id)
      return
    }

    if (operation.operation_type.startsWith('category.')) {
      clearRow('categories', operation.aggregate_id)
      if (operation.operation_type === 'category.deleted') {
        this.db.prepare(`
          UPDATE products SET dirty_at = NULL
          WHERE category_id IS NULL AND dirty_at = ?
        `).run(operation.created_at)
      }
      return
    }
    if (operation.operation_type.startsWith('brand.')) {
      clearRow('brands', operation.aggregate_id)
      if (operation.operation_type === 'brand.deleted') {
        this.db.prepare(`
          UPDATE products SET dirty_at = NULL
          WHERE brand_id IS NULL AND dirty_at = ?
        `).run(operation.created_at)
      }
      return
    }

    if (operation.operation_type === 'customer.created'
      || operation.operation_type === 'customer.updated'
      || operation.operation_type === 'customer.debt_adjusted'
      || operation.operation_type === 'customer.deleted') {
      clearRow('customers', operation.aggregate_id)
      if (operation.operation_type === 'customer.deleted') {
        clearChildren('customer_vehicles', 'customer_id', operation.aggregate_id)
      }
      return
    }
    // 22.12.2026: об'єднання карток клієнта — обидві картки й перенесені авто більше не «брудні».
    if (operation.operation_type === 'customer.merged') {
      clearRow('customers', operation.aggregate_id)
      if (typeof payload.duplicate_id === 'string') clearRow('customers', payload.duplicate_id)
      for (const id of [...(Array.isArray(payload.moved_vehicle_ids) ? payload.moved_vehicle_ids : []), ...(Array.isArray(payload.dropped_vehicle_ids) ? payload.dropped_vehicle_ids : [])]) clearRow('customer_vehicles', id)
      return
    }
    if (operation.operation_type.startsWith('customer_vehicle.')) {
      clearRow('customer_vehicles', operation.aggregate_id)
      return
    }

    if (operation.operation_type === 'customer.debt_paid' || operation.operation_type === 'customer.deposit_changed') {
      clearRow('customers', operation.aggregate_id)
      clearRow('customer_deposit_transactions', payload?.transaction_id)
      if (typeof payload?.cash_operation_id === 'string' && payload.cash_operation_id) {
        clearRow('cash_operations', payload.cash_operation_id)
      } else {
        this.db.prepare(`
          UPDATE cash_operations
          SET dirty_at = NULL
          WHERE dirty_at = ? AND type = 'cash_in'
        `).run(operation.created_at)
      }
      return
    }
    if (operation.operation_type === 'customer.bonus_adjusted') {
      clearRow('customers', operation.aggregate_id)
      clearRow('bonus_transactions', payload?.transaction_id)
      return
    }
    if (operation.operation_type === 'supplier_catalog.item_upserted'
      || operation.operation_type === 'supplier_catalog.item_deleted') {
      clearRow('supplier_price_items', operation.aggregate_id)
      return
    }
    if (operation.operation_type === 'supplier_catalog.imported') {
      clearRow('supplier_price_imports', operation.aggregate_id)
      this.db.prepare(`
        UPDATE supplier_price_items
        SET dirty_at = NULL
        WHERE tenant_id = ? AND dirty_at = ?
      `).run(operation.tenant_id, operation.created_at)
      return
    }
    if (operation.operation_type.startsWith('supplier.')) {
      clearRow('suppliers', operation.aggregate_id)
      if (operation.operation_type === 'supplier.merged') {
        clearRow('suppliers', payload?.primary_supplier_id)
        clearRow('suppliers', payload?.duplicate_supplier_id)
        for (const table of ['supply_invoices', 'supplier_payments']) {
          this.db.prepare(`
            UPDATE ${table} SET dirty_at = NULL
            WHERE supplier_id = ? AND dirty_at = ?
          `).run(payload?.primary_supplier_id ?? null, operation.created_at)
        }
      }
      return
    }

    if (operation.operation_type === 'shift.opened' || operation.operation_type === 'shift.closed') {
      clearRow('shifts', operation.aggregate_id)
      return
    }

    if (operation.operation_type === 'sale.completed') {
      clearRow('sales', operation.aggregate_id)
      clearChildren('cash_operations', 'sale_id', operation.aggregate_id)
      clearChildren('bonus_transactions', 'source_sale_id', operation.aggregate_id)
      clearChildren('inventory_movements', 'source_id', operation.aggregate_id)
      clearRow('customers', payload?.customer_id)
      this.clearDirtyProductsFromPayload(operation)
      return
    }
    if (operation.operation_type === 'sale.suspended'
      || operation.operation_type === 'sale.suspended_resumed'
      || operation.operation_type === 'sale.suspended_deleted') {
      clearRow('sales', operation.aggregate_id)
      return
    }

    if (operation.operation_type === 'return.created') {
      clearRow('customer_returns', operation.aggregate_id)
      const localReturn = this.db.prepare(`
        SELECT customer_id FROM customer_returns WHERE id = ? LIMIT 1
      `).get(operation.aggregate_id) as { customer_id: string | null } | undefined
      clearRow('sales', payload?.sale_id)
      clearRow('customers', localReturn?.customer_id)
      clearChildren('inventory_movements', 'source_id', operation.aggregate_id)
      this.db.prepare(`
        UPDATE customer_deposit_transactions
        SET dirty_at = NULL
        WHERE sale_id = ?
          AND method = 'return_credit'
          AND (dirty_at IS NULL OR dirty_at <= ?)
      `).run(payload?.sale_id ?? null, operation.created_at)
      this.db.prepare(`
        UPDATE cash_operations
        SET dirty_at = NULL
        WHERE dirty_at = ? AND type = 'return_cash'
      `).run(operation.created_at)
      this.clearDirtyProductsFromPayload(operation)
      return
    }

    if (operation.operation_type === 'inventory.created' || operation.operation_type === 'inventory.started') {
      clearRow('inventory_sessions', operation.aggregate_id)
      return
    }
    if (operation.operation_type === 'inventory.deleted') {
      return
    }

    if (operation.operation_type === 'inventory.document_copied') {
      clearRow('inventory_sessions', operation.aggregate_id)
      return
    }

    if (operation.operation_type === 'inventory.completed') {
      clearRow('inventory_sessions', operation.aggregate_id)
      clearChildren('inventory_movements', 'source_id', operation.aggregate_id)
      this.clearDirtyProductsFromPayload(operation)
      return
    }

    if (operation.operation_type === 'order.payment_added') {
      clearRow('customer_orders', operation.aggregate_id)
      clearRow('customers', payload?.customer_id)
      clearRow('customer_deposit_transactions', payload?.account_transaction_id)
      clearRow('order_payments', payload?.payment_id)
      this.db.prepare(`
        UPDATE cash_operations
        SET dirty_at = NULL
        WHERE dirty_at = ? AND type = 'cash_in'
      `).run(operation.created_at)
      return
    }

    if (operation.operation_type === 'order.completed') {
      clearRow('customer_orders', operation.aggregate_id)
      clearChildren('customer_order_items', 'order_id', operation.aggregate_id)
      clearChildren('stock_reserves', 'order_id', operation.aggregate_id)
      // FIX: clearChildren зупиняє брудний прапор, але не звільняє резерв.
      // Строки з released_at = NULL залишаються «активними» у запиті доступного
      // залишку (sales.ts), накопичуються після кожного виконаного замовлення і
      // штучно зменшують qty_on_hand у попередженні «Недостатньо товару».
      // Встановлюємо released_at тут, щоб не чекати наступного повного bootstrap.
      this.db.prepare(`
        UPDATE stock_reserves
        SET released_at = COALESCE(released_at, ?), updated_at = ?
        WHERE order_id = ? AND released_at IS NULL AND deleted_at IS NULL
      `).run(operation.created_at, operation.created_at, operation.aggregate_id)
      clearRow('sales', payload?.sale_id)
      clearChildren('cash_operations', 'sale_id', payload?.sale_id)
      clearChildren('inventory_movements', 'source_id', operation.aggregate_id)
      clearChildren('inventory_movements', 'source_id', payload?.sale_id)
      clearRow('customers', payload?.customer_id)
      this.clearDirtyProductsFromPayload(operation)
      return
    }

    if (operation.operation_type === 'order.created'
      || operation.operation_type === 'order.updated'
      || operation.operation_type === 'order.deleted') {
      clearRow('customer_orders', operation.aggregate_id)
      clearChildren('customer_order_items', 'order_id', operation.aggregate_id)
      return
    }
    if (operation.operation_type === 'order.status_updated' || operation.operation_type === 'order.canceled') {
      clearRow('customer_orders', operation.aggregate_id)
      if (operation.operation_type === 'order.canceled') {
        // БАГ-5 FIX: звільняємо резерв при скасуванні замовлення.
        // Раніше reserves залишались активними вічно, блокуючи залишок.
        this.db.prepare(`
          UPDATE stock_reserves
          SET released_at = COALESCE(released_at, ?), updated_at = ?
          WHERE order_id = ? AND released_at IS NULL AND deleted_at IS NULL
        `).run(operation.created_at, operation.created_at, operation.aggregate_id)
      }
      return
    }
    if (operation.operation_type === 'order.item_status_updated') {
      clearRow('customer_order_items', payload?.item_id)
      return
    }
    if (operation.operation_type === 'order.items_arrived') {
      for (const id of Array.isArray(payload?.item_ids) ? payload.item_ids : []) {
        clearRow('customer_order_items', id)
      }
      return
    }

    if (operation.operation_type.startsWith('supplier_invoice.')) {
      clearRow('supply_invoices', operation.aggregate_id)
      clearChildren('supply_invoice_items', 'invoice_id', operation.aggregate_id)
      clearRow('supplier_payments', payload?.payment_id)
      this.db.prepare(`
        UPDATE cash_operations SET dirty_at = NULL
        WHERE type = 'supplier_payment'
          AND supplier_id = (SELECT supplier_id FROM supply_invoices WHERE id = ? LIMIT 1)
          AND dirty_at = ?
      `).run(operation.aggregate_id, operation.created_at)
      clearChildren('inventory_movements', 'source_id', operation.aggregate_id)
      this.clearDirtyProductsFromPayload(operation)
      return
    }

    if (operation.operation_type === 'staff_pin.updated') {
      return
    }
    if (operation.operation_type.startsWith('staff_user.')) {
      clearRow('staff_users', operation.aggregate_id)
      return
    }
    if (operation.operation_type.startsWith('commission_rule.')) {
      clearRow('commission_rules', operation.aggregate_id)
      return
    }
    if (operation.operation_type.startsWith('salary_payment.')) {
      const localSalary = this.db.prepare(`
        SELECT cash_operation_id FROM salary_payments WHERE id = ? LIMIT 1
      `).get(operation.aggregate_id) as { cash_operation_id: string | null } | undefined
      clearRow('salary_payments', operation.aggregate_id)
      clearRow('cash_operations', localSalary?.cash_operation_id)
      return
    }
    if (operation.operation_type === 'cash_operation.created') {
      clearRow('cash_operations', operation.aggregate_id)
      return
    }
    if (operation.operation_type === 'sale.core_deposit_refunded') {
      // Сервер записав, що заставу повернуто: чек знову можна оновлювати з pull.
      clearRow('sales', operation.aggregate_id)
      return
    }

    if (operation.operation_type === 'reserve.created' || operation.operation_type === 'reserve.released') {
      clearRow('stock_reserves', operation.aggregate_id)
      return
    }
    if (operation.operation_type === 'warehouse_movement.created') {
      clearRow('warehouse_movements', operation.aggregate_id)
      return
    }
    if (operation.operation_type === 'writeoff.created') {
      clearRow('writeoffs', operation.aggregate_id)
      clearChildren('inventory_movements', 'source_id', operation.aggregate_id)
      this.clearDirtyProductsFromPayload(operation)
    }
  }

  private clearDirtyProductsFromPayload(operation: { payload_json: string | null; created_at: string }): void {
    try {
      const payload = operation.payload_json ? JSON.parse(operation.payload_json) : null
      const ids: string[] = Array.isArray(payload?.items)
        ? [...new Set<string>(payload.items.map((item: any) => item?.product_id).filter((id: any): id is string => typeof id === 'string' && id.length > 0))]
        : []
      for (const productId of ids) {
        // Підтвердили продаж — це ще не привід віддавати серверу залишок,
        // який щойно порахувала ревізія і який досі стоїть у черзі.
        this.db.prepare(`
          UPDATE products
          SET dirty_at = NULL
          WHERE id = ? AND (dirty_at IS NULL OR dirty_at <= ?)
            AND NOT ${unsyncedProductWorkExists('products.id', 'products.tenant_id')}
        `).run(productId, operation.created_at)
      }
    } catch {
      // Якщо payload пошкоджений, pull пізніше вирівняє серверний стан.
    }
  }


  private recoverLegacyReturnOutbox(): void {
    // Builds before the shift-reconciliation fix permanently exhausted retries for
    // otherwise valid cash returns. Give only those known shift failures one retry
    // cycle; all other failed operations keep their normal safety limit.
    this.db.prepare(`
      UPDATE sync_outbox
      SET status = 'pending', attempts = 0, next_attempt_at = NULL, last_error = NULL
      WHERE operation_type = 'return.created'
        AND status = 'failed'
        AND (
          last_error LIKE '%кассов%смен%'
          OR last_error LIKE '%Кассов%смен%'
          OR last_error LIKE '%касов%змін%'
          OR last_error LIKE '%Касов%змін%'
          OR last_error LIKE '%SHIFT_REQUIRED%'
          OR last_error LIKE '%SHIFT_INVALID%'
          OR last_error LIKE '%сторнувати комісі%'
          OR last_error LIKE '%COMMISSION_REVERSAL_FAILED%'
        )
    `).run()
  }

  private recoverAcknowledgedDirtyFlags(): void {
    // Older builds sometimes acknowledged an outbox operation but crashed
    // before clearing the related dirty rows. Replaying only acknowledgements
    // whose timestamp is still present is safe: pending/failed work for the
    // same aggregate is checked again by clearDirtyAfterPush.
    const dirtyRows = this.db.prepare(`
      SELECT tenant_id, dirty_at FROM staff_users WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM brands WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM categories WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM suppliers WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM products WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM customers WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM customer_vehicles WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM customer_orders WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM customer_order_items WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM order_payments WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM shifts WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM sales WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM cash_operations WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM inventory_movements WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM inventory_sessions WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM supply_invoices WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM supply_invoice_items WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM supplier_payments WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM customer_deposit_transactions WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM customer_returns WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM bonus_transactions WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM warehouse_movements WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM stock_reserves WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM writeoffs WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM commission_rules WHERE dirty_at IS NOT NULL
      UNION ALL SELECT tenant_id, dirty_at FROM salary_payments WHERE dirty_at IS NOT NULL
    `).all() as Array<{ tenant_id: string; dirty_at: string }>
    if (dirtyRows.length === 0) return

    const dirtyKeys = new Set(dirtyRows.map((row) => `${row.tenant_id}:${row.dirty_at}`))
    const acknowledged = (this.db.prepare(`
      SELECT tenant_id, aggregate_type, aggregate_id, operation_type, payload_json, created_at
      FROM sync_outbox
      WHERE status = 'synced'
      ORDER BY sequence ASC
    `).all() as Array<{
      tenant_id: string
      aggregate_type: string
      aggregate_id: string
      operation_type: string
      payload_json: string | null
      created_at: string
    }>).filter((operation) => dirtyKeys.has(`${operation.tenant_id}:${operation.created_at}`))
    if (acknowledged.length === 0) return

    this.db.transaction(() => {
      for (const operation of acknowledged) this.clearDirtyAfterPush(operation)
    })
  }

  private recoverOrphanProductDirtyFlags(): void {
    // A row must stay dirty only while it still has work in the outbox. Older
    // builds could leave dirty_at behind after the last product operation had
    // already been acknowledged. Such a row then rejected every newer server
    // stock value forever. Clear only proven orphans and request a canonical
    // reference snapshot on the next pull.
    //
    // «Робота по товару» — це не лише product.upsert. Ревізія, прихід і продаж
    // теж міняють залишок, і поки вони стоять у черзі, локальна кількість —
    // єдина правильна. Стара перевірка їх не бачила: на кожному старті каси
    // позначку знімало, наступний pull повертав серверний залишок, і
    // перерахунок власника зникав. Саме тому ревізію доводилося робити знову.
    const result = this.db.prepare(`
      WITH backlog AS MATERIALIZED (
        SELECT tenant_id, aggregate_type, aggregate_id, operation_type,
               CASE WHEN json_valid(payload_json) THEN payload_json ELSE '{}' END AS body
        FROM sync_outbox WHERE status <> 'synced'
      ), protected_products(tenant_id, product_id) AS MATERIALIZED (
        SELECT tenant_id, aggregate_id FROM backlog WHERE aggregate_type = 'product'
        UNION SELECT tenant_id, json_extract(body, '$.product_id') FROM backlog
        UNION SELECT o.tenant_id, s.value FROM backlog o, json_each(o.body, '$.source_ids') s
          WHERE o.operation_type = 'product.catalog_cleanup'
        UNION SELECT o.tenant_id, json_extract(i.value, '$.product_id')
          FROM backlog o, json_each(o.body, '$.items') i WHERE json_valid(i.value)
      )
      UPDATE products SET dirty_at = NULL
      WHERE dirty_at IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM protected_products p WHERE p.tenant_id = products.tenant_id AND p.product_id = products.id
      )
    `).run()
    if (result.changes > 0) {
      this.db.prepare('DELETE FROM app_meta WHERE key = ?').run(LAST_REFERENCE_SYNC_KEY)
    }
  }

  private recoverOrphanReturnedSaleDirtyFlags(): void {
    // Старі версії позначали продаж як returned, але не знімали його dirty_at
    // після успішного return.created. Чистимо лише рядки без будь-якої
    // незавершеної операції повернення або самого продажу.
    this.db.prepare(`
      UPDATE sales
      SET dirty_at = NULL
      WHERE status = 'returned'
        AND dirty_at IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM customer_returns r
          WHERE r.tenant_id = sales.tenant_id
            AND r.sale_id = sales.id
            AND r.status = 'completed'
            AND r.deleted_at IS NULL
        )
        AND NOT EXISTS (
          SELECT 1
          FROM sync_outbox o
          WHERE o.tenant_id = sales.tenant_id
            AND o.status IN ('pending', 'sending', 'failed')
            AND (
              (o.aggregate_type = 'sale' AND o.aggregate_id = sales.id)
              OR (
                o.operation_type = 'return.created'
                AND o.aggregate_id IN (
                  SELECT r.id FROM customer_returns r
                  WHERE r.tenant_id = sales.tenant_id AND r.sale_id = sales.id
                )
              )
            )
        )
    `).run()
  }
  private recoverMissingCustomerVehicleOutbox(): void {
    const rows = this.db.prepare(`
      SELECT v.id, v.tenant_id, v.customer_id, v.brand, v.model, v.year, v.vin,
             v.notes, v.remote_updated_at, v.deleted_at, v.dirty_at, v.created_at, v.updated_at
      FROM customer_vehicles v
      WHERE v.dirty_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM sync_outbox o
          WHERE o.tenant_id = v.tenant_id
            AND o.aggregate_type = 'customer_vehicle'
            AND o.aggregate_id = v.id
            AND o.status <> 'synced'
        )
    `).all() as any[]

    if (rows.length === 0) return
    this.db.transaction(() => {
      for (const row of rows) {
        const timestamp = row.dirty_at ?? row.updated_at ?? nowIso()
        const operationType = row.deleted_at
          ? 'customer_vehicle.deleted'
          : (row.remote_updated_at ? 'customer_vehicle.updated' : 'customer_vehicle.created')
        this.db.prepare(`
          INSERT INTO sync_outbox (
            operation_id, tenant_id, device_id, aggregate_type, aggregate_id,
            operation_type, payload_json, status, created_at
          ) VALUES (?, ?, ?, 'customer_vehicle', ?, ?, ?, 'pending', ?)
        `).run(
          randomUUID(),
          row.tenant_id,
          this.db.deviceId,
          row.id,
          operationType,
          JSON.stringify({
            id: row.id,
            customer_id: row.customer_id,
            brand: row.brand,
            model: row.model,
            year: row.year,
            vin: row.vin,
            notes: row.notes,
          }),
          timestamp,
        )
      }
    })
  }

  private coalesceSupersededProductOperations(): void {
    const rows = this.db.prepare(`
      WITH cleanups AS MATERIALIZED (
        SELECT tenant_id, aggregate_id, payload_json FROM sync_outbox
        WHERE operation_type='product.catalog_cleanup' AND status<>'synced' AND json_valid(payload_json)
      )
      SELECT sequence, aggregate_id, operation_type, payload_json
      FROM sync_outbox product_version
      WHERE aggregate_type = 'product'
        AND operation_type IN ('product.upsert', 'product.deleted')
        AND status IN ('pending', 'failed')
        AND NOT EXISTS (
          SELECT 1 FROM cleanups cleanup
          WHERE cleanup.tenant_id=product_version.tenant_id
            AND (cleanup.aggregate_id=product_version.aggregate_id OR EXISTS (
              SELECT 1 FROM json_each(cleanup.payload_json,'$.source_ids') source
              WHERE source.value=product_version.aggregate_id
            ))
        )
      ORDER BY aggregate_id, sequence DESC
    `).all() as ProductOutboxVersion[]
    if (rows.length < 2) return

    const superseded = supersededProductSequences(rows)
    if (superseded.length === 0) return

    const timestamp = nowIso()
    this.db.transaction(() => {
      const update = this.db.prepare(`
        UPDATE sync_outbox
        SET status = 'synced', synced_at = ?, next_attempt_at = NULL,
            last_error = 'Замінено новішою версією товару'
        WHERE sequence = ? AND status IN ('pending', 'failed')
      `)
      for (const sequence of superseded) update.run(timestamp, sequence)
    })
  }
  private retryDelayMs(sequence: number): number {
    const row = this.db.prepare('SELECT attempts FROM sync_outbox WHERE sequence = ?').get(sequence) as { attempts: number } | undefined
    const attempts = Math.max(0, row?.attempts ?? 0)
    // Рахуємо за станом ПІСЛЯ цієї невдачі: інакше на самому переході в
    // «застрягло» операція ще раз пішла б за швидким розкладом.
    // Після вичерпання швидких спроб не здаємось, а переходимо на рідкісні:
    // причина відмови часто на сервері, і коли її виправлять, черга має
    // розібратися сама, без участі касира.
    if (attempts + 1 >= MAX_OUTBOX_ATTEMPTS) return STUCK_OUTBOX_RETRY_MS
    return Math.min(5 * 60_000, 15_000 * (2 ** attempts))
  }

  private markCorruptPayloads(sequences: number[]): void {
    const nextAttemptAt = new Date(Date.now() + CORRUPT_OUTBOX_RETRY_MS).toISOString()
    this.db.transaction(() => {
      for (const sequence of sequences) {
        this.db.prepare(`
          UPDATE sync_outbox
          SET status = 'failed',
              attempts = attempts + 1,
              last_error = ?,
              next_attempt_at = ?
          WHERE sequence = ?
            AND status <> 'synced'
        `).run('Пошкоджений локальний запис синхронізації: неможливо прочитати payload_json', nextAttemptAt, sequence)
      }
    })
  }

  private markPullAttempt(timestamp: string): void {
    this.db.prepare(`
      INSERT INTO sync_state(scope, last_attempt_at, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(scope) DO UPDATE SET
        last_attempt_at = excluded.last_attempt_at,
        updated_at = excluded.updated_at
    `).run(SERVER_PULL_SCOPE, timestamp, timestamp)
  }
}
