import { createHash } from 'node:crypto'
import type { LanSession, LocalNetworkCoordinator } from './localNetwork'
import { localCustomer } from './offlineCustomers'
import { customerPhoneKey, customerPhoneFragment } from '../repositories/pos/customerValidation'
import { LanOrderQueue, LanUnavailableError, type CustomerDecision } from './orderQueue'
import { LanCopyStore } from './copyStore'
import { LanCopySync } from './copySync'
import path from 'node:path'
import { isCopyReadChannel, readFromCopy, rememberedKey } from './copyReader'

/**
 * Only orders and newly created customer cards enter the local queue.
 * 08.12.2026: без звʼязку читання для бланка (товари, клієнти, авто) відповідає копія головного ПК (copyReader.ts) —
 * окремий файл, не власна база цього ПК.
 */
export class LanOrderClient {
  private copy: LanCopyStore | null = null
  private replica: { key: string; sync: LanCopySync; store: LanCopyStore } | null = null
  constructor(private readonly network: LocalNetworkCoordinator, private readonly queue: LanOrderQueue, private readonly dataRoot?: string) {}
  private bind(session: LanSession): void {
    if (!this.dataRoot) return
    const eligible = this.network.getStatus().mode === 'client' && ['owner', 'admin', 'manager'].includes(session.role)
    const key = eligible ? createHash('sha256').update(JSON.stringify([this.scope(), session.tenant_id])).digest('hex') : ''
    if (this.replica?.key === key) return
    const old = this.replica
    this.replica = null
    this.copy = null
    this.queue.useCopy(null)
    if (old) void old.sync.settle().then(() => old.store.close())
    if (!key) return
    const store = new LanCopyStore(path.join(this.dataRoot, 'lan-copy', key))
    const sync = new LanCopySync({
      store, status: () => this.network.getStatus(), session: () => this.syncActor,
      invoke: (channel, args, actor) => {
        if (this.replica?.key !== key || this.network.getStatus().viaInternet) throw new LanUnavailableError('Змінилося підключення')
        return this.network.invoke(channel, args, actor)
      },
    })
    this.replica = { key, store, sync }
    this.useCopy(store)
  }
  private syncActor: LanSession | null = null
  async refresh(session: LanSession): Promise<void> {
    this.bind(session)
    this.syncActor = session
    await this.replica?.sync.tick()
  }
  async close(): Promise<void> {
    const active = this.replica
    this.replica = null
    await active?.sync.settle()
    active?.store.close()
  }
  useCopy(copy: LanCopyStore): void {
    this.copy = copy
    this.queue.useCopy(copy)
  }
  scope(): string {
    const config = this.network.getStatus()
    const legacy = createHash('sha256').update(JSON.stringify([config.hubAddress, config.accessKey])).digest('hex')
    return config.mode === 'client' && config.secureTransport === 1 && config.accessKey
      ? this.queue.pairedScope(createHash('sha256').update(config.accessKey).digest('hex'), legacy)
      : legacy
  }
  async invoke(channel: string, args: any[], session: LanSession): Promise<unknown> {
    this.bind(session)
    const hub = this.scope()
    if (channel === 'desktop:pos:save-customer' && !args[1] && ['owner', 'admin', 'manager'].includes(session.role)) {
      if (this.network.getStatus().connected !== false) {
        try { return await this.network.invoke(channel, args, session) }
        catch (error) { if (!(error instanceof LanUnavailableError)) throw error }
      }
      return this.queue.saveNewCustomer(hub, session, args[0])
    }
    if (channel === 'desktop:pos:get-customer' || channel === 'desktop:pos:list-customer-vehicles') {
      const row = this.queue.customerRows(hub, session).find(c => c.id === args[0])
      if (row?.serverId) args = [row.serverId, ...args.slice(1)]
      else if (row) return channel === 'desktop:pos:get-customer' ? localCustomer(row) :
        row.input.vehicle ? [{ ...row.input.vehicle, id: row.id, customer_id: row.id }] : []
    }
    if (channel === 'desktop:pos:list-customers' || channel === 'desktop:pos:search-customers') {
      const query = String(args[0]?.search ?? '').trim().toLowerCase()
      const digits = customerPhoneFragment(query)
      const matches = this.queue.customerRows(hub, session).filter(c => !c.serverId && args[0]?.has_debt !== true && args[0]?.has_debt !== 'true' &&
        (!args[0]?.tag || c.input.tags?.includes(args[0].tag)) && (!query ||
          [c.input.full_name, c.input.email, c.input.vehicle?.vin].some(v => String(v ?? '').toLowerCase().includes(query)) ||
          (digits && customerPhoneKey(c.input.phone).includes(digits)))).map(localCustomer)
      if (matches.length && !(Number(args[0]?.page) > 1)) {
        let result: any
        try { result = this.copy ? await this.readWithCopy(this.copy, channel, args, session) : await this.network.invoke(channel, args, session) }
        catch (error) { if (!(error instanceof LanUnavailableError)) throw error }
        if (channel === 'desktop:pos:search-customers') return [...matches, ...(result ?? [])]
        const pagination = result?.pagination ?? { page: 1, per_page: 50, total: 0, total_pages: 1 }
        return { data: [...matches, ...(result?.data ?? [])], pagination: { ...pagination, total: pagination.total + matches.length } }
      }
    }
    if (channel === 'desktop:orders:get-save-result') {
      return this.queue.getSaveResult(hub, session, args[0], args[1]) ?? this.network.invoke(channel, args, session)
    }
    if (channel === 'desktop:orders:save') {
      const body = args[0]
      // Preserve online-only workflows and roles; never enqueue money or exchanges.
      if (!['owner', 'admin', 'manager'].includes(session.role) || body?.exchange_source_order_id
        || Number(body?.prepayment || 0) !== 0 || body?.prepayment_method || body?.prepayment_is_fiscal) {
        this.queue.assertNoPending(hub, session, args[1] || body?.exchange_source_order_id)
        return this.network.invoke(channel, args, session)
      }
      if (this.network.getStatus().connected === false) return this.queue.enqueue(hub, session, body, args[1])
      return this.queue.save(hub, session, body, args[1])
    }
    if (channel === 'desktop:orders:list') return this.queue.list(hub, session, args[0], this.network.getStatus().connected === false)
    if (channel === 'desktop:orders:get') return this.queue.get(hub, session, args[0], this.network.getStatus().connected === false)
    if (channel.startsWith('desktop:orders:') && !['desktop:orders:count', 'desktop:orders:list-ready', 'desktop:orders:pending-items', 'desktop:orders:supplier-lines', 'desktop:orders:item-photos', 'desktop:orders:list-payments', 'desktop:orders:list-payments-period'].includes(channel)) {
      this.queue.assertNoPending(hub, session, typeof args[0] === 'string' ? args[0] : undefined)
    }
    if (this.copy && isCopyReadChannel(channel)) return this.readWithCopy(this.copy, channel, args, session)
    return this.network.invoke(channel, args, session)
  }
  private async readWithCopy(copy: LanCopyStore, channel: string, args: any[], session: LanSession): Promise<unknown> {
    const remembered = rememberedKey(channel, args, session)
    if (this.network.getStatus().connected === false) {
      try {
        const saved = readFromCopy(copy, channel, args, session)
        if (saved !== undefined) return saved
      } catch { /* let the hub try */ }
    }
    try {
      const result = await this.network.invoke(channel, args, session)
      if (remembered) { try { copy.rememberAnswer(remembered, result) } catch { /* копія — запасний шлях, роботу не зупиняє */ } }
      return result
    } catch (error) {
      if (!(error instanceof LanUnavailableError)) throw error
      let offline: unknown
      try { offline = readFromCopy(copy, channel, args, session) } catch { offline = undefined }
      if (offline === undefined) throw error
      return offline
    }
  }
  async flush(session: LanSession): Promise<void> {
    const hub = this.scope()
    if (this.queue.status(hub, session).pending) {
      await this.queue.flush(hub, session)
    } else {
      // Refresh cached order screens after reconnect even when there was nothing to send.
      try { await this.network.testConnection() } catch { /* status retains the connection error */ }
    }
  }
  status(session: LanSession) {
    this.bind(session)
    const network = this.network.getStatus()
    let copyAt: string | null = null, catalogAt: string | null = null
    if (network.mode === 'client' && this.copy) { try { const stamps = this.copy.stamps(); copyAt = stamps.orders ?? null; catalogAt = stamps.catalog ?? null } catch { copyAt = null } }
    return { client: network.mode === 'client', connected: network.connected,
      ...(network.mode === 'client' ? this.queue.status(this.scope(), session) : { pending: 0, blocked: 0 }),
      lastError: network.lastError, copy_at: copyAt, catalog_at: catalogAt }
  }
  async resolveCustomer(session: LanSession, decision: CustomerDecision) {
    const hub = this.scope()
    const target = decision.action === 'link' && decision.targetId
      ? await this.network.invoke('desktop:pos:get-customer', [decision.targetId, session.tenant_id], session) : undefined
    if (this.scope() !== hub) throw new Error('Змінилося підключення до головного ПК')
    this.queue.resolveCustomer(hub, session, decision, target as { id: string; phone: string; full_name?: string } | undefined)
    if (this.network.getStatus().connected) await this.queue.flush(hub, session)
  }
  discard(session: LanSession, id: string) { return this.queue.discard(this.scope(), session, id) }
  retry(session: LanSession, id: string) { return this.queue.retry(this.scope(), session, id) }
}
