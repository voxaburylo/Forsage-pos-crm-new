import { createHash, randomUUID } from 'node:crypto'
import { ACCEPT_CUSTOMER, customerDraft, localCustomer, type PendingCustomer } from './offlineCustomers'
import { customerPhoneKey } from '../repositories/pos/customerValidation'
import type { LocalDatabase } from '../db/localDatabase'
import type { LanSession } from './localNetwork'
import { assertOrderItemAmounts, assertOrderTotal } from '../repositories/orderValidation'
import { orderPhoneNeedle } from '../repositories/orders/orderListSearch'
import type { LanCopyStore } from './copyStore'

export class LanUnavailableError extends Error {}
export type OrderSender = (channel: string, args: unknown[], session: LanSession) => Promise<any>
type Job = { operationId: string; payload: any; attempted: boolean; expectedVersion?: string; followsPrevious: boolean }
type Draft = { id: string; serverId?: string; baseVersion?: string; createOperationId?: string; createFingerprint?: string; view: any; jobs: Job[]; error?: string }
export type CustomerDecision = { id: string; action: 'retry' | 'discard' | 'correct' | 'link'; phone?: string; targetId?: string }
const phoneConflict = (row: PendingCustomer) => row.error?.includes('Телефон уже належить іншому імені') === true
type State = { customers?: PendingCustomer[]; drafts: Draft[]; cache: Record<string, { value: any; at: string }> }
const PREFIX = 'lan-order-workspace:v1:'
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

/** Deliberately stores only order envelopes in app_meta, never warehouse rows or the cloud outbox. */
const copyTime = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
/** «станом на 08.12, 14:32» — коли копія прийшла з головного ПК. */
export function copyMoment(at: string): string {
  const time = Date.parse(at)
  return Number.isFinite(time) ? copyTime.format(new Date(time)) : 'невідомо'
}
const COPY_NOTE = 'Оплата, видача та зміна статусу потребують звʼязку з головним ПК.'

export class LanOrderQueue {
  private flights = new Map<string, Promise<void>>()
  /** 08.12.2026: повна копія замовлень головного ПК (lan/copyStore.ts) — без звʼязку її видно всім на цьому ПК. */
  private copy: LanCopyStore | null = null
  constructor(private readonly db: LocalDatabase, private readonly send: OrderSender) {}
  useCopy(copy: LanCopyStore | null): void { this.copy = copy }
  private copyOrders(): { at: string; read: <T>(work: (orders: ReturnType<LanCopyStore['orders']>) => T) => T | undefined } | null {
    const copy = this.copy
    if (!copy) return null
    let at: string | undefined
    try { at = copy.stamps().orders } catch { return null }
    if (!at) return null
    return { at, read: work => { try { return work(copy.orders()) } catch { return undefined } } }
  }

  // Preserve the legacy workspace (including save receipts) when DHCP moves a paired hub.
  pairedScope(pairHash: string, legacy: string): string {
    const key = 'lan-order-scope:v1:' + pairHash
    const lookup = () => this.db.prepare('SELECT value_json FROM app_meta WHERE key=?').get(key) as { value_json: string } | undefined
    const known = lookup()
    if (known) return JSON.parse(known.value_json)
    this.db.prepare('INSERT OR IGNORE INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)').run(key, JSON.stringify(legacy), new Date().toISOString())
    return JSON.parse(lookup()!.value_json)
  }

  private key(hub: string, session: LanSession): string {
    return PREFIX + createHash('sha256').update(JSON.stringify([hub, session.tenant_id, session.id])).digest('hex')
  }
  private load(key: string): State {
    const row = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(key) as { value_json: string } | undefined
    if (!row) return { drafts: [], cache: {} }
    const state = JSON.parse(row.value_json) as State
    if (!Array.isArray(state.drafts) || !state.cache) throw new Error('Локальна черга замовлень пошкоджена. Дані не видалено.')
    return state
  }
  private persist(key: string, state: State): void {
    this.db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at')
      .run(key, JSON.stringify(state), new Date().toISOString())
  }
  hasPending(): boolean {
    return (this.db.prepare('SELECT value_json FROM app_meta WHERE key LIKE ?').all(PREFIX + '%') as Array<{ value_json: string }>)
      .some(row => {
        const state = JSON.parse(row.value_json) as State
        return state.drafts.some(draft => draft.jobs.length > 0) || state.customers?.some(c => !c.serverId)
      })
  }
  status(hub: string, session: LanSession) {
    const state = this.load(this.key(hub, session))
    const drafts = state.drafts.filter(d => d.jobs.length)
    const customers = state.customers?.filter(row => !row.serverId) ?? []
    return { pending: drafts.length + customers.length, blocked: drafts.filter(d => d.error).length + customers.filter(c => c.error).length,
      ...(customers.length ? { pending_customers: customers.length, customer_error: customers.find(c => c.error)?.error,
        customer_conflicts: customers.filter(c => c.error).map(c => ({
          id: c.id, name: String(c.input.full_name || ''), phone: String(c.input.phone), message: c.error!,
          editable: phoneConflict(c), orders: drafts.filter(d => d.jobs.some(j => j.payload.customer_id === c.id)).length,
        })) } : {}) }
  }
  saveNewCustomer(hub: string, actor: LanSession, input: any) {
    const key = this.key(hub, actor), state = this.load(key)
    const row = customerDraft(input, actor)
    const customers = state.customers ??= []
    const existing = customers.find(c => !c.serverId && customerPhoneKey(c.input.phone) === customerPhoneKey(row.input.phone))
    if (existing) {
      if (JSON.stringify(existing.input) !== JSON.stringify(row.input)) throw new Error('Перевірте збережену картку з таким телефоном. Повтор із іншими даними не створено.')
      return { data: localCustomer(existing), meta: { reused: true, vehicle_added: false, offline: true } }
    }
    customers.push(row)
    this.persist(key, state)
    return { data: localCustomer(row), meta: { reused: false, vehicle_added: Boolean(row.input.vehicle), offline: true } }
  }
  customerRows(hub: string, actor: LanSession) {
    return this.load(this.key(hub, actor)).customers ?? []
  }
  resolveCustomer(hub: string, actor: LanSession, action: CustomerDecision, target?: { id: string; phone: string; full_name?: string }) {
    const key = this.key(hub, actor)
    if (this.flights.has(key)) throw new Error('Дочекайтеся завершення передавання')
    const state = this.load(key)
    const row = state.customers?.find(c => c.id === action.id && !c.serverId)
    if (!row?.error) throw new Error('Картку вже оброблено. Оновіть список.')
    const jobs = state.drafts.flatMap(d => d.jobs).filter(j => j.payload.customer_id === row.id)
    if (action.action === 'retry') {
      delete row.error
    } else {
      if (!phoneConflict(row) || jobs.some(j => j.attempted)) throw new Error('Спочатку перевірте результат передавання на головному ПК')
      if (action.action === 'discard') {
        if (jobs.length) throw new Error('Спочатку виправте клієнта в пов’язаних замовленнях')
        state.customers = state.customers!.filter(c => c !== row)
      } else if (action.action === 'correct') {
        const corrected = customerDraft({ ...row.input, phone: action.phone?.trim() }, actor)
        const next = customerPhoneKey(corrected.input.phone)
        if (next === customerPhoneKey(row.input.phone)) throw new Error('Вкажіть інший номер телефону')
        if (state.customers?.some(c => c !== row && !c.serverId && customerPhoneKey(c.input.phone) === next)) {
          throw new Error('Цей телефон уже є у черзі')
        }
        row.input = corrected.input
        delete row.error
      } else if (action.action === 'link' && target?.id && target.id === action.targetId
        && customerPhoneKey(target.phone) === customerPhoneKey(row.input.phone)) {
        row.serverId = target.id
        row.input = { phone: target.phone, full_name: target.full_name }
        for (const job of jobs) job.payload.customer_id = target.id
        delete row.error
      } else throw new Error('Виберіть картку головного ПК з тим самим телефоном')
      for (const draft of state.drafts) {
        if (draft.view.customer_id !== row.id) continue
        draft.view.customer_id = row.serverId ?? row.id
        draft.view.customer = localCustomer(row)
      }
    }
    this.persist(key, state)
  }
  private async sendCustomers(key: string, session: LanSession) {
    for (const row of this.load(key).customers ?? []) {
      if (row.serverId || row.error) continue
      try {
        const result = await this.send(ACCEPT_CUSTOMER, [{ id: row.id, input: row.input }], session)
        if (!result?.id) throw new LanUnavailableError('Не отримано підтвердження клієнта')
        const state = this.load(key), current = state.customers!.find(c => c.id === row.id)!
        current.serverId = result.id
        delete current.error
        for (const draft of state.drafts) {
          if (draft.view.customer_id === row.id) {
            draft.view.customer_id = result.id
            draft.view.customer = localCustomer(current)
          }
          for (const job of draft.jobs) if (job.payload.customer_id === row.id && !job.attempted) job.payload.customer_id = result.id
        }
        this.persist(key, state)
      } catch (error) {
        if (error instanceof LanUnavailableError) return
        const state = this.load(key)
        state.customers!.find(c => c.id === row.id)!.error = error instanceof Error ? error.message : 'Перевірте клієнта'
        this.persist(key, state)
      }
    }
  }
  async settle(): Promise<void> { await Promise.allSettled([...this.flights.values()]) }
  assertNoPending(hub: string, session: LanSession, id?: string): void {
    if (this.load(this.key(hub, session)).drafts.some(d => d.jobs.length && (!id || d.id === id || d.serverId === id))) {
      throw new Error('Замовлення ще не підтверджене головним ПК. Оплата, видача, видалення та зміна статусу поки недоступні.')
    }
  }

  private present(draft: Draft): any {
    const view = clone(draft.view)
    if (view.customer && view.customer.id !== view.customer_id) view.customer = null
    if (draft.jobs.length) view.lan_sync = { state: draft.error ? 'blocked' : 'pending', message: draft.error || 'Правки збережено тут. Очікують підтвердження головного ПК; наявність і резерв ще не перевірено.', local_id: draft.id }
    return view
  }

  getSaveResult(hub: string, session: LanSession, operationId: string, orderId?: string): any {
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(operationId)) throw new Error('Некоректний номер операції замовлення')
    const key = this.key(hub, session)
    const receipt = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?')
      .get(`lan-order-form-save:v1:${key}:${operationId}`) as { value_json: string } | undefined
    if (!receipt) return null
    const saved = JSON.parse(receipt.value_json)
    if ((saved.orderId ?? null) !== (orderId ?? null)) throw new Error('Операція належить іншому замовленню')
    const draft = this.load(key).drafts.find(d => d.id === saved.id)
    if (!draft) throw new Error('Збережені локальні правки були відкинуті. Повтор не створено.')
    return this.present(draft)
  }

  enqueue(hub: string, session: LanSession, input: any, orderId?: string): any {
    if (!['owner', 'admin', 'manager'].includes(session.role)) throw new Error('Офлайн-замовлення доступні лише менеджеру та власнику')
    if (!input || !Array.isArray(input.items)) throw new Error('Немає позицій замовлення')
    if (input.tenant_id && input.tenant_id !== session.tenant_id) throw new Error('Операція належить іншому магазину')
    if (Number(input.prepayment || 0) !== 0 || input.prepayment_method || input.prepayment_is_fiscal || input.exchange_source_order_id) {
      throw new Error('Оплата та обмін потребують зв’язку з головним ПК')
    }
    const key = this.key(hub, session)
    return this.db.transaction(() => {
      if (input.operation_id && !/^[a-zA-Z0-9-]{16,80}$/.test(String(input.operation_id))) throw new Error('Некоректний номер операції замовлення')
      const receiptKey = input.operation_id ? `lan-order-form-save:v1:${key}:${input.operation_id}` : null
      const saveFingerprint = createHash('sha256').update(JSON.stringify([orderId ?? null, input])).digest('hex')
      const receipt = receiptKey ? this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(receiptKey) as { value_json: string } | undefined : undefined
      if (receipt) {
        if (JSON.parse(receipt.value_json).fingerprint !== saveFingerprint) throw new Error('Повтор збереження містить інші дані. Попереднє замовлення збережено.')
        return this.getSaveResult(hub, session, input.operation_id, orderId)
      }
      const state = this.load(key)
      let draft = state.drafts.find(d => orderId ? d.id === orderId || d.serverId === orderId : !!input.operation_id && d.createOperationId === input.operation_id)
      const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
      if (!orderId && draft) {
        if (draft.createFingerprint !== fingerprint) throw new Error('Повтор створення містить інші дані. Попереднє замовлення збережено.')
        return this.present(draft)
      }
      if (draft?.error) throw new Error('Спочатку перегляньте помилку передавання. Ваші попередні правки збережені: ' + draft.error)
      const base = draft?.jobs.length ? draft.view : state.cache['get:' + (draft?.serverId || orderId)]?.value ?? draft?.view ?? null
      if (orderId && !base) throw new Error('Спочатку відкрийте це замовлення з головного ПК. Локальної копії ще немає.')
      if (base && ['completed', 'canceled', 'archived'].includes(base.status)) throw new Error('Закрите замовлення не можна редагувати')
      if (orderId && (!input.expected_updated_at || input.expected_updated_at !== base.updated_at)) throw new Error('Замовлення вже змінено. Відкрийте актуальну картку перед редагуванням.')
      const ids = new Set<string>()
      const items = input.items.map((item: any) => {
        assertOrderItemAmounts(item)
        if (!String(item.name ?? '').trim() || !Number.isFinite(Number(item.qty)) || Number(item.qty) <= 0
          || !Number.isFinite(Number(item.sell_price)) || Number(item.sell_price) < 0
          || !Number.isFinite(Number(item.buy_price ?? 0)) || Number(item.buy_price ?? 0) < 0) throw new Error('Перевірте назву, кількість і ціни позицій')
        const status = item.item_status ?? 'pending'
        const previous = base?.items?.find((row: any) => row.id === item.id)
        if (status !== (previous?.item_status ?? 'pending')) throw new Error('Зміна статусу товару потребує зв’язку з головним ПК')
        if (['handed', 'returned'].includes(status)) throw new Error('Виданий або повернений товар не можна редагувати офлайн')
        const id = item.id || randomUUID()
        if (ids.has(id)) throw new Error('Ідентифікатор рядка замовлення повторюється')
        ids.add(id)
        return { ...item, id, item_status: status }
      })
      const timestamp = new Date(Math.max(Date.now(), (Date.parse(base?.updated_at ?? '') || 0) + 1)).toISOString()
      const payload = clone({ ...input, items, tenant_id: session.tenant_id })
      const newCustomer = state.customers?.find(c => c.id === payload.customer_id)
      if (newCustomer?.serverId) payload.customer_id = newCustomer.serverId
      delete payload.expected_updated_at
      delete payload.operation_id
      delete payload.manager_id
      delete payload.lan_sync
      for (const field of ['status', 'total_paid', 'discount_amount', 'sale_id', 'prepayment', 'prepayment_method', 'prepayment_is_fiscal']) delete payload[field]
      if (!draft) {
        draft = { id: orderId || 'lan-' + randomUUID(), serverId: orderId, baseVersion: base?.updated_at,
          createOperationId: !orderId ? input.operation_id || randomUUID() : undefined, createFingerprint: !orderId ? fingerprint : undefined, view: base, jobs: [] }
        state.drafts.push(draft)
      }
      if (!draft.jobs.length) draft.baseVersion = base?.updated_at
      if (state.drafts.filter(d => d.jobs.length > 0).length >= 500 && !draft.jobs.length) throw new Error('Передайте збережені замовлення на головний ПК перед створенням нових')
      if (draft.jobs.length >= 500) throw new Error('У цього замовлення забагато непереданих правок. Передайте їх на головний ПК; попередні правки збережено.')
      // Keep a copied price out of the write payload. The till recalculates the deposit from its current product.
      const displayItems = items.map((item: any) => {
        if (!item.product_id || Number(item.core_deposit_amount) > 0 || !this.copy) return item
        try {
          const product = this.copy.catalog().findById(item.product_id, session.tenant_id)
          if (product?.requires_core_return && product.core_deposit_amount) {
            return { ...item, core_deposit_amount: product.core_deposit_amount, core_return_status: 'pending' }
          }
        } catch { /* A missing catalog must not prevent a local draft. */ }
        return item
      })
      const totalAmount = displayItems.reduce((sum: number, item: any) => sum + (item.item_status === 'canceled' ? 0
        : Math.round(Number(item.sell_price) * Number(item.qty)) + Math.round(Number(item.core_deposit_amount ?? 0) * Number(item.qty))), 0)
      assertOrderTotal(totalAmount)
      draft.jobs.push({ operationId: randomUUID(), payload, attempted: false,
        expectedVersion: draft.baseVersion, followsPrevious: draft.jobs.length > 0 })
      const customerId = payload.customer_id === undefined ? base?.customer_id : payload.customer_id
      let customer = customerId && customerId === base?.customer?.id ? base.customer : null
      if (newCustomer) customer = localCustomer(newCustomer)
      if (customerId && !customer && this.copy) {
        try { customer = this.copy.pos().getCustomer(customerId, session.tenant_id) } catch { /* no cached card */ }
      }
      draft.view = { ...(base || {}), ...payload, id: draft.id, manager_id: session.id,
        // 28.11.2026: «Оформити замовлення» без зв'язку — у списку одразу оформлене (головний ПК створить його з бронню).
        order_number: base?.order_number ?? null, status: base?.status ?? (payload.initial_status === 'new' ? 'new' : 'lead'),
        created_at: base?.created_at ?? timestamp, updated_at: timestamp,
        customer, prepayment: base?.prepayment ?? 0,
        total_paid: base?.total_paid ?? 0, discount_amount: base?.discount_amount ?? 0,
        total_amount: totalAmount,
        items: displayItems.map((item: any) => ({ ...item, order_id: draft!.id })) }
      delete draft.view.lan_sync
      this.persist(key, state)
      if (receiptKey) this.db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)')
        .run(receiptKey, JSON.stringify({ id: draft.id, orderId, fingerprint: saveFingerprint }), timestamp)
      return this.present(draft)
    })
  }

  async save(hub: string, session: LanSession, input: any, orderId?: string): Promise<any> {
    const queued = this.enqueue(hub, session, input, orderId)
    await this.flush(hub, session)
    const draft = this.load(this.key(hub, session)).drafts.find(d => d.id === queued.id || d.serverId === queued.id)
    return draft ? this.present(draft) : queued
  }

  async flush(hub: string, session: LanSession): Promise<void> {
    const key = this.key(hub, session)
    if (this.flights.has(key)) return this.flights.get(key)!
    const work = this.drain(key, session).finally(() => { this.flights.delete(key) })
    this.flights.set(key, work)
    return work
  }
  private async drain(key: string, session: LanSession): Promise<void> {
    await this.sendCustomers(key, session)
    // A bounded pass cannot monopolise the app if the manager keeps adding work.
    for (let sent = 0; sent < 50; sent++) {
      const state = this.load(key)
      const draft = state.drafts.find(d => d.jobs.length > 0 && !d.error &&
        !state.customers?.some(c => !c.serverId && c.id === d.jobs[0].payload.customer_id))
      if (!draft) return
      const job = draft.jobs[0]
      job.attempted = true
      this.persist(key, state) // durable BEFORE the network request
      try {
        const result = await this.send('desktop:orders:accept-offline', [{
          operation_id: job.operationId, input: job.payload,
          order_id: draft.serverId, expected_updated_at: job.expectedVersion,
        }], session)
        if (!result?.id || !result.updated_at) throw new LanUnavailableError('Не отримано підтвердження збереження замовлення')
        const latest = this.load(key)
        const current = latest.drafts.find(d => d.id === draft.id)!
        if (current.jobs[0]?.operationId !== job.operationId) throw new Error('Черга замовлення змінилася під час передавання')
        current.jobs.shift()
        current.serverId = result.id
        current.baseVersion = result.updated_at
        if (current.jobs[0]?.followsPrevious) current.jobs[0].expectedVersion = result.updated_at
        if (!current.jobs.length) current.view = result
        latest.cache['get:' + result.id] = { value: result, at: new Date().toISOString() }
        this.persist(key, latest)
      } catch (error) {
        if (error instanceof LanUnavailableError) return
        const latest = this.load(key)
        const current = latest.drafts.find(d => d.id === draft.id)!
        current.error = error instanceof Error ? error.message : 'Передавання не виконано'
        this.persist(key, latest)
      }
    }
  }

  /** Never discard an ambiguous write: discard is only for a confirmed rejection or a never-sent draft. */
  discard(hub: string, session: LanSession, id: string): { success: true } {
    const key = this.key(hub, session), state = this.load(key)
    const draft = state.drafts.find(d => d.id === id)
    if (!draft?.jobs.length || this.flights.has(key) || (!draft.error && draft.jobs.some(job => job.attempted))) {
      throw new Error('Спочатку дочекайтеся підтвердження головного ПК. Результат передавання ще невідомий.')
    }
    state.drafts = state.drafts.filter(d => d !== draft)
    this.persist(key, state)
    return { success: true }
  }
  async retry(hub: string, session: LanSession, id: string): Promise<void> {
    const key = this.key(hub, session), state = this.load(key)
    if (this.flights.has(key)) throw new Error('Передавання вже виконується')
    const draft = state.drafts.find(d => d.id === id)
    if (!draft?.jobs.length) throw new Error('Немає локальних правок для передавання')
    delete draft.error
    this.persist(key, state)
    await this.flush(hub, session) // the SAME immutable operation and expected version, never force-overwrite
  }

  private cache(key: string, entry: string, value: any, at = new Date().toISOString()): void {
    const state = this.load(key)
    state.cache[entry] = { value, at }
    const keys = Object.keys(state.cache).sort((a, b) => state.cache[b].at.localeCompare(state.cache[a].at))
    for (const old of keys.slice(200)) delete state.cache[old]
    this.persist(key, state)
  }

  /** Confirmations may be newer than the last background copy, especially just after reconnecting. */
  private confirmedRows(state: State, since = '', page: any[] = []) {
    const pending = new Set(state.drafts.filter(d => d.jobs.length && d.serverId).map(d => d.serverId))
    const rows = new Map<string, any>()
    const consider = (row: any) => {
      if (!row?.id || !row.updated_at || pending.has(row.id) || row.updated_at <= since) return
      const previous = rows.get(row.id)
      if (!previous || previous.updated_at < row.updated_at) rows.set(row.id, row)
    }
    for (const draft of state.drafts) if (!draft.jobs.length && draft.serverId) consider(draft.view)
    for (const [key, cached] of Object.entries(state.cache)) if (key.startsWith('get:')) consider(cached.value)
    for (const row of page) consider(row)
    return [...rows.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id))
  }

  async get(hub: string, session: LanSession, id: string, offline = false): Promise<any> {
    const key = this.key(hub, session)
    const state = this.load(key), draft = state.drafts.find(d => d.id === id || d.serverId === id)
    if (draft?.jobs.length) return this.present(draft)
    const serverId = draft?.serverId || id
    try {
      if (offline) throw new LanUnavailableError()
      const result = await this.send('desktop:orders:get', [serverId], session)
      this.cache(key, 'get:' + serverId, result)
      return result
    } catch (error) {
      if (!(error instanceof LanUnavailableError)) throw error
      const latest = this.load(key)
      const pending = latest.drafts.find(d => d.jobs.length && (d.id === id || d.serverId === serverId))
      if (pending) return this.present(pending)
      const cached = latest.cache['get:' + serverId]
      const confirmed = this.confirmedRows(latest).find(row => row.id === serverId)
      // Копія головного ПК — якщо вона свіжіша за те, що цей працівник сам відкривав.
      const copy = this.copyOrders()
      const fromCopy = copy?.read(orders => orders.getOrder(serverId, session.tenant_id))
      if (fromCopy && (!confirmed || fromCopy.updated_at >= confirmed.updated_at)) {
        this.cache(key, 'get:' + serverId, fromCopy, copy!.at)
        return { ...fromCopy, lan_sync: { state: 'cached', message: `Копія з головного ПК станом на ${copyMoment(copy!.at)}. ${COPY_NOTE}`, cached_at: copy!.at } }
      }
      if (!confirmed) throw new Error('Немає зв’язку з головним ПК і збереженої копії цього замовлення')
      return { ...confirmed, lan_sync: { state: 'cached', message: 'Збережена копія. Оплата, видача та зміна статусу потребують зв’язку з головним ПК.', cached_at: cached?.at ?? confirmed.updated_at } }
    }
  }

  async list(hub: string, session: LanSession, input: any = {}, offline = false): Promise<any[]> {
    const key = this.key(hub, session)
    const state = this.load(key)
    const pending = state.drafts.filter(d => d.jobs.length).map(d => this.present(d))
    const q = String(input.search ?? '').trim().toLocaleLowerCase('uk-UA')
    const phone = orderPhoneNeedle(q)
    const statuses = String(input.status ?? '').split(',').map(s => s.trim()).filter(Boolean)
    const matches = (row: any) => (!input.customer_id || row.customer_id === input.customer_id)
      && (!input.chat_id || row.chat_id === input.chat_id)
      && (!statuses.length || statuses.includes(row.status))
      && (!q || (phone && customerPhoneKey(row.customer?.phone).includes(phone)) || [row.order_number, row.kp_number, row.comment, row.customer?.phone, row.customer?.full_name, row.customer?.card_barcode,
        row.vehicle_info?.vin, row.vehicle_info?.make, row.vehicle_info?.model,
        ...(Array.isArray(row.vehicle_info?.cars) ? row.vehicle_info.cars.flatMap((car: any) => [car?.vin, car?.car]) : []), ...(row.items ?? []).flatMap((item: any) => [item.name, item.sku])].join(' ').toLocaleLowerCase('uk-UA').includes(q))
    const local = pending.filter(matches)
    const offset = Math.max(0, Math.trunc(Number(input.offset) || 0)), limit = Math.min(500, Math.max(1, Math.trunc(Number(input.limit) || 200)))
    const pageLocal = local.slice(offset, offset + limit)
    const remoteInput = { ...input, offset: Math.max(0, offset - local.length), limit: limit - pageLocal.length,
      exclude_ids: state.drafts.filter(d => d.jobs.length && d.serverId).map(d => d.serverId) }
    if (!remoteInput.limit) return pageLocal
    const entry = 'list:' + JSON.stringify(remoteInput)
    let rows: any[]
    try {
      if (offline) throw new LanUnavailableError()
      rows = await this.send('desktop:orders:list', [remoteInput], session)
      const updated = this.load(key), at = new Date().toISOString()
      updated.cache[entry] = { value: rows, at }
      // Lists contain full order items, so these can be opened while the hub is down.
      for (const row of rows) updated.cache['get:' + row.id] = { value: row, at }
      const keys = Object.keys(updated.cache).sort((a, b) => updated.cache[b].at.localeCompare(updated.cache[a].at))
      for (const old of keys.slice(500)) delete updated.cache[old]
      this.persist(key, updated)
    } catch (error) {
      if (!(error instanceof LanUnavailableError)) throw error
      // 08.12.2026: повна копія замовлень головного ПК — та сама вибірка (пошук, статуси, клієнт), що й на головному ПК.
      const copy = this.copyOrders()
      const latest = this.load(key)
      const recent = this.confirmedRows(latest, copy?.at)
      const copyRows = copy?.read(orders => {
        // Hide outdated versions even when their replacements no longer match the filter.
        const changed = recent.filter(row => {
          const stored = orders.getOrder(row.id, session.tenant_id)
          return !stored || stored.updated_at < row.updated_at
        })
        const extra = changed.filter(matches)
        const first = extra.slice(remoteInput.offset, remoteInput.offset + remoteInput.limit)
        const remaining = remoteInput.limit - first.length
        if (!remaining) return first
        const hide = new Set(changed.map(row => row.id))
        let skip = Math.max(0, remoteInput.offset - extra.length)
        let cursor = 0
        const collected: any[] = []
        // Keep the repository's exclusion limit for pending writes. Additional newer rows may span several pages.
        if (!hide.size) return orders.listOrders({ ...remoteInput, tenant_id: session.tenant_id })
        while (collected.length < remaining) {
          const batch = orders.listOrders({ ...remoteInput, offset: cursor, limit: 200, tenant_id: session.tenant_id })
          for (const row of batch) {
            if (hide.has(row.id)) continue
            if (skip > 0) { skip--; continue }
            collected.push(row)
            if (collected.length === remaining) break
          }
          if (batch.length < 200) break
          cursor += batch.length
        }
        return [...first, ...collected]
      })
      if (copy && Array.isArray(copyRows)) {
        return [...pageLocal, ...copyRows.map(row => {
          const at = row.updated_at > copy.at ? row.updated_at : copy.at
          const message = `Копія з головного ПК станом на ${copyMoment(at)}. ${COPY_NOTE}`
          return { ...row, lan_sync: { state: 'cached', message, cached_at: at } }
        })]
      }
      // Before the first full copy, an exact cached page can predate a receipt or a status change.
      const cached = latest.cache[entry]?.value
      const page = Array.isArray(cached) ? cached : []
      const known = this.confirmedRows(latest, '', page).filter(matches)
      // A fetched page may be the only page on disk. Do not skip its offset twice.
      const start = page.length ? Math.min(remoteInput.offset, Math.max(0, known.length - page.length)) : remoteInput.offset
      const available = known.slice(start, start + remoteInput.limit)
      if (available.length) return [...pageLocal, ...available.map(row => ({ ...row, lan_sync: {
        state: 'cached', history_incomplete: true, cached_at: row.updated_at,
        message: 'Показано лише відомі на цьому ПК замовлення. Повну історію не завантажено.',
      } }))]
      if (!pageLocal.length) {
        throw new Error('Немає зв’язку з головним ПК і збереженої історії за цим запитом. Відсутність замовлень не підтверджена.')
      }
      return pageLocal.map(row => ({ ...row, lan_sync: { ...row.lan_sync, history_incomplete: true,
        message: row.lan_sync.message + ' Історію головного ПК не завантажено. Показано лише локальні замовлення.' } }))
    }
    return [...pageLocal, ...rows]
  }
}
