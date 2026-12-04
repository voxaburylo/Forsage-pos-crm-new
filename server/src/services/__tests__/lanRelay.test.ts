import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query } }))
vi.mock('../tillWake.js', () => ({ wakeTill: async () => undefined, tillWakeTopic: (tenant: string) => 'till-rpc-' + tenant }))
import { LAN_RELAY_CHANNEL, LAN_RELAY_NOBODY, isLanRelayId, lanRelayRequestSchema, lanRelayTenant, readLanRelay, registerLanRelay, relayToTill } from '../lanRelayService.js'
import { callTill, webRpcChannelAllowed } from '../tillRpcService.js'
import { isWriteAllowed } from '../../middleware/localFirstWriteGuard.js'

// 04.12.2026 (власник: «ПК менеджера знову відлетів… так, роби автоперехід через інтернет»).
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const relayId = 'a'.repeat(64)
const hashed = createHash('sha256').update(relayId).digest('hex')
const online = (value: boolean) => ({ rows: [{ seen_at: '2026-12-04T10:00:00Z', online: value }] })
const noWake = async () => undefined
const wire = { version: 1 as const, hubNonce: 'b'.repeat(32), requestId: 'c'.repeat(32), deadline: 1_800_000_000_000, iv: 'AAAAAAAAAAAAAAAA', data: 'c2VjcmV0', tag: 'AAAAAAAAAAAAAAAAAAAAAA==' }

describe('the manager PC reaches the main PC through the server', () => {
  beforeEach(() => query.mockReset())

  it('the server stores only a hash of the relay number, and only for the PC that sent it', async () => {
    query.mockResolvedValue({ rows: [], rowCount: 1 })
    await expect(registerLanRelay('t', id(1), relayId)).resolves.toBe('ok')
    expect(query.mock.calls[0][1]).toEqual(['t', hashed, id(1)])
    expect(query.mock.calls[1][1]).toEqual(['t', id(1), hashed])
    expect(JSON.stringify(query.mock.calls)).not.toContain(relayId)
    // «Через інтернет до мене не можна» — номер стирається.
    query.mockClear()
    await registerLanRelay('t', id(1), null)
    expect(query.mock.calls[0][0]).toContain('lan_relay_hash = NULL')
    await expect(registerLanRelay('t', id(1), 'short')).rejects.toMatchObject({ status: 422 })
    await expect(registerLanRelay('t', 'not-a-device', relayId)).rejects.toMatchObject({ status: 422 })
  })

  it('a relay number of another shop is never taken over', async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 }).mockRejectedValueOnce(Object.assign(new Error('duplicate'), { code: '23505' }))
    await expect(registerLanRelay('t', id(1), relayId)).rejects.toMatchObject({ status: 409 })
  })

  it('finds the shop by the relay number; an unknown or malformed number finds nothing', async () => {
    query.mockResolvedValueOnce({ rows: [{ tenant_id: 't' }] })
    await expect(lanRelayTenant(relayId)).resolves.toBe('t')
    expect(query.mock.calls[0][1]).toEqual([hashed])
    query.mockResolvedValueOnce({ rows: [] })
    await expect(lanRelayTenant('d'.repeat(64))).resolves.toBeNull()
    query.mockClear()
    for (const bad of ['', 'A'.repeat(64), 'a'.repeat(63), "' OR 1=1 --"]) await expect(lanRelayTenant(bad)).resolves.toBeNull()
    expect(query).not.toHaveBeenCalled()
    expect(isLanRelayId(relayId)).toBe(true)
  })

  it('passes the sealed packet to the main PC untouched and returns its answer', async () => {
    query.mockResolvedValueOnce(online(true)).mockResolvedValueOnce({ rows: [{ id: id(2) }] })
      .mockResolvedValueOnce({ rows: [{ status: 'done', result: { status: 'ok', wire } }] })
    await expect(relayToTill('t', { kind: 'secure', wire }, noWake)).resolves.toEqual({ status: 'ok', wire })
    expect(query.mock.calls[1][1]).toEqual(['t', LAN_RELAY_NOBODY, LAN_RELAY_CHANNEL, JSON.stringify([{ kind: 'secure', wire }])])
  })

  it('refuses at once when the main PC is not online, and stores nothing', async () => {
    query.mockResolvedValueOnce(online(false))
    await expect(relayToTill('t', { kind: 'bootstrap' }, noWake)).rejects.toMatchObject({ status: 409, code: 'TILL_OFFLINE' })
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('a request the main PC took but has not answered is waited for by its number, never sent twice', async () => {
    query.mockResolvedValueOnce(online(true)).mockResolvedValueOnce({ rows: [{ id: id(3) }] }).mockResolvedValue({ rows: [{ status: 'claimed' }], rowCount: 0 })
    await expect(relayToTill('t', { kind: 'secure', wire }, noWake, 200)).rejects.toMatchObject({ code: 'TILL_PENDING', details: { request_id: id(3) } })
    query.mockReset()
    query.mockResolvedValueOnce({ rows: [{ status: 'done', result: { status: 'ok' } }] })
    await expect(readLanRelay('t', id(3))).resolves.toEqual({ status: 'done', result: { status: 'ok' } })
    // Лише запити передачі цього магазину: запит вебу за тим самим номером звідси не прочитати.
    expect(query.mock.calls[0][1]).toEqual(['t', id(3), LAN_RELAY_CHANNEL])
    query.mockResolvedValueOnce({ rows: [] })
    await expect(readLanRelay('t', id(4))).rejects.toMatchObject({ status: 404 })
    query.mockResolvedValueOnce({ rows: [{ status: 'expired' }] })
    await expect(readLanRelay('t', id(4))).resolves.toEqual({ status: 'expired' })
    await expect(readLanRelay('t', 'x')).rejects.toMatchObject({ status: 422 })
  })

  it('accepts only the two packet kinds, in the exact sealed shape', () => {
    expect(lanRelayRequestSchema.safeParse({ kind: 'bootstrap' }).success).toBe(true)
    expect(lanRelayRequestSchema.safeParse({ kind: 'secure', wire }).success).toBe(true)
    for (const bad of [{ kind: 'rpc', channel: 'desktop:pos:checkout' }, { kind: 'secure' }, { kind: 'secure', wire: { ...wire, extra: 1 } },
      { kind: 'secure', wire: { ...wire, hubNonce: 'zz' } }, { kind: 'bootstrap', channel: 'desktop:pos:checkout' }, { kind: 'secure', wire: { ...wire, version: 2 } }])
      expect(lanRelayRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })

  it('nobody in the web can use the relay channel: it is closed for web requests', async () => {
    expect(webRpcChannelAllowed(LAN_RELAY_CHANNEL)).toBe(false)
    await expect(callTill('t', 'u', { channel: LAN_RELAY_CHANNEL, args: [{ kind: 'bootstrap' }] }, noWake)).rejects.toMatchObject({ status: 403 })
    expect(query).not.toHaveBeenCalled()
  })

  it('the write guard lets the program through and nobody else', () => {
    const request = (client?: string) => ({ method: 'POST', path: '/api/v1/lan-relay', get: (name: string) => name.toLowerCase() === 'x-forsage-client' ? client : undefined })
    expect(isWriteAllowed(request('desktop') as never)).toBe(true)
    expect(isWriteAllowed(request() as never)).toBe(false)
  })
})
