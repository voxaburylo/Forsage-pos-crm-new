import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { LocalNetworkCoordinator, type LanSession } from '../src/lan/localNetwork'
import { LanUnavailableError } from '../src/lan/orderQueue'
import { InternetRelay, LAN_RELAY_CHANNEL, RelayError, describeNoRoute, type InternetRelayDeps } from '../src/lan/internetRelay'
import { lanRelayId, sealLanEnvelope, secureNonce } from '../src/lan/secureTransport'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'
import { LAN_RELAY_RETRY_MS, TillDeviceLink, type TillDeviceLinkDeps } from '../src/link/tillDeviceLink'
import { createDeviceKeyStore } from '../src/link/deviceKeyStore'

// 04.12.2026 (власник: «ПК менеджера знову відлетів і оновлення не встановились… так, роби»): ПК менеджера стояв в іншій
// мережі, ніж головний ПК. Тепер, коли головного в локальній мережі немає, ті самі запечатані запити йдуть через сервер.
const actor: LanSession = { id: 'employee', tenant_id: 'shop', role: 'manager' }
const code = '1234567890abcdef1234567890abcdef'
const roots: string[] = [], peers: LocalNetworkCoordinator[] = [], servers: Server[] = []
function root() { const p = mkdtempSync(path.join(tmpdir(), 'forsage-relay-')); roots.push(p); return p }
async function listen(server: Server, port = 0) {
  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve))
  return (server.address() as { port: number }).port
}
async function freePort() { const s = createServer(), p = await listen(s); await new Promise<void>(resolve => s.close(() => resolve())); return p }
async function close(server: Server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
afterEach(async () => {
  vi.restoreAllMocks()
  for (const peer of peers.splice(0)) await peer.stop()
  for (const server of servers.splice(0)) if (server.listening) await close(server)
  for (const p of roots.splice(0)) if (path.dirname(p) === path.resolve(tmpdir()) && path.basename(p).startsWith('forsage-relay-')) rmSync(p, { recursive: true, force: true })
})

/** Сервер-листоноша: знає лише номер передачі головного ПК і передає пакети, як вони є (через JSON, як справжній). */
function postman(hub: () => LocalNetworkCoordinator) {
  const seen: string[] = []
  const state = { online: true, internet: true, known: true, pending: false, calls: 0 }
  const waiting = new Map<string, unknown>()
  const deps: InternetRelayDeps = {
    apiUrl: () => 'https://server.example/',
    sleep: async () => undefined,
    fetch: async (url, init) => {
      state.calls++
      if (!state.internet) throw new TypeError('fetch failed')
      seen.push(url, JSON.stringify(init.headers), init.body ?? '')
      const reply = (status: number, body: unknown) => { seen.push(JSON.stringify(body)); return { status, json: async () => JSON.parse(JSON.stringify(body)) as unknown } }
      if (!state.known || init.headers['X-Forsage-Relay'] !== hub().relayId()) return reply(404, { error: { code: 'LAN_RELAY_UNKNOWN', message: 'x', status: 404 } })
      if (init.headers['X-Forsage-Client'] !== 'desktop') return reply(403, { error: { code: 'WEB_IS_READ_ONLY' } })
      if (init.method === 'GET') {
        const id = url.split('/').pop()!
        return reply(200, { data: waiting.has(id) ? { status: 'done', result: waiting.get(id) } : { status: 'pending' } })
      }
      expect(url).toBe('https://server.example/api/v1/lan-relay')
      if (!state.online) return reply(409, { error: { code: 'TILL_OFFLINE', message: 'x', status: 409 } })
      const result = await hub().handleRelay(JSON.parse(init.body!))
      if (state.pending) { const id = '00000000-0000-4000-8000-00000000000' + waiting.size; waiting.set(id, result); return reply(202, { pending: { id } }) }
      return reply(200, { data: result })
    },
  }
  return { deps, seen, state }
}

async function pair(over: { authenticate?: boolean; phoneKey?: string } = {}) {
  const hubPort = await freePort(), calls: string[] = []
  const hub: LocalNetworkCoordinator = new LocalNetworkCoordinator(root(), async (channel, args) => { calls.push(channel); return { saved: true, echo: args } }, () => actor, {
    discovery: false,
    authenticate: over.authenticate === false ? undefined : async (phone, password) => password === 'secret-password' ? { ...actor, full_name: 'Менеджер', phone, is_active: true } : null,
    updateMetadata: async () => ({ protocol: 1, releaseId: 'build-1', sha256: 'a'.repeat(64), size: 4 }),
    updateChunk: async input => ({ offset: input.offset, data: Uint8Array.from([1, 2, 3, 4]) }),
    ...(over.phoneKey ? { phone: { key: () => over.phoneKey!, dispatch: async () => 'phone' } } : {}),
  })
  peers.push(hub); await hub.update({ mode: 'hub', port: hubPort, accessKey: code, allowedUserId: actor.id })
  // «Локальна мережа» ПК менеджера — окремий порт, який можна вимкнути: так виглядає інший Wi-Fi.
  const wifi = () => createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const reply = await fetch(`http://127.0.0.1:${hubPort}${req.url}`, { method: req.method, headers: { 'Content-Type': 'application/json' }, ...(req.method === 'POST' ? { body: Buffer.concat(chunks).toString('utf8') } : {}) })
    res.writeHead(reply.status).end(await reply.text())
  })
  let lan = wifi(); servers.push(lan); const lanPort = await listen(lan)
  const post = postman(() => hub)
  const client = new LocalNetworkCoordinator(root(), async () => null, () => null, { discovery: false, relay: post.deps }); peers.push(client)
  await client.pairRemote({ hubAddress: `127.0.0.1:${lanPort}`, accessKey: code })
  return { hub, client, calls, post,
    lanOff: () => close(lan),
    lanOn: async () => { lan = wifi(); servers.push(lan); await listen(lan, lanPort) } }
}

it('the main PC is not in the network of the manager PC: the same sealed request goes through the server', async () => {
  const { client, calls, post, lanOff } = await pair()
  expect(await client.invoke('desktop:orders:list', [], actor)).toMatchObject({ saved: true })
  expect(client.getStatus()).toMatchObject({ connected: true, viaInternet: false })
  expect(post.state.calls).toBe(0)

  await lanOff()
  expect(await client.invoke('desktop:orders:save', [{ note: 'лист s із сканера' }], actor)).toEqual({ saved: true, echo: [{ note: 'лист s із сканера' }] })
  expect(calls).toEqual(['desktop:orders:list', 'desktop:orders:save'])
  expect(client.getStatus()).toMatchObject({ connected: true, viaInternet: true, lastError: null })
  // Вхід працівника — теж через інтернет; пароль перевіряє головний ПК.
  expect(await client.loginRemote('0671234567', 'secret-password')).toMatchObject({ id: actor.id, full_name: 'Менеджер' })
  await expect(client.loginRemote('0671234567', 'wrong')).rejects.toThrow('Працівник не знайдений або заблокований')
  expect(client.getStatus().viaInternet).toBe(true)
  // Сервер бачив лише номер передачі й запечатані пакети: ні коду підключення, ні пароля, ні назви дії, ні даних.
  const wire = post.seen.join('\n')
  for (const secret of [code, 'secret-password', '0671234567', 'desktop:orders:save', 'сканера', actor.id]) expect(wire).not.toContain(secret)
  expect(wire).toContain(lanRelayId(code))
})

it('the manager PC returns to the local network by itself as soon as the main PC is visible again', async () => {
  const { client, post, lanOff, lanOn } = await pair()
  await lanOff()
  await client.invoke('desktop:orders:list', [], actor)
  expect(client.getStatus().viaInternet).toBe(true)
  await lanOn()
  // Перевірка локальної мережі — у фоні, не частіше ніж раз на пів хвилини; сам запит її не чекає.
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + 31_000)
  const before = post.state.calls
  await client.invoke('desktop:orders:list', [], actor)
  expect(post.state.calls).toBeGreaterThan(before)
  await vi.waitFor(() => expect(client.getStatus().viaInternet).toBe(false), { timeout: 5_000 })
  const through = post.state.calls
  await client.invoke('desktop:orders:list', [], actor)
  expect(post.state.calls).toBe(through)
  expect(client.getStatus()).toMatchObject({ connected: true, viaInternet: false })
})

it('the update of the program never travels through the server', async () => {
  const { hub, client, post, lanOff } = await pair()
  await lanOff()
  await expect(client.requestUpdateMetadata(actor)).rejects.toBeInstanceOf(LanUnavailableError)
  await expect(client.requestUpdateChunk({ releaseId: 'build-1', sha256: 'a'.repeat(64), offset: 0, length: 4 }, actor)).rejects.toBeInstanceOf(LanUnavailableError)
  expect(post.state.calls).toBe(0)
  // Поки робота йде через інтернет, невдала перевірка оновлення не перемикає стан на «немає звʼязку».
  await client.invoke('desktop:orders:list', [], actor)
  const through = post.state.calls
  await expect(client.requestUpdateMetadata(actor)).rejects.toBeInstanceOf(LanUnavailableError)
  expect(post.state.calls).toBe(through)
  expect(client.getStatus()).toMatchObject({ connected: true, viaInternet: true, lastError: null })
  // Навіть правильно запечатаний запит оновлення головний ПК через сервер не виконує.
  const relay = new InternetRelay(post.deps)
  await expect(relay.request(code, { action: 'update-metadata', user_id: actor.id, tenant_id: actor.tenant_id })).rejects.toThrow('лише в локальній мережі')
  await expect(relay.request(code, { action: 'update-chunk', input: { releaseId: 'build-1', sha256: 'a'.repeat(64), offset: 0, length: 4 }, user_id: actor.id, tenant_id: actor.tenant_id })).rejects.toThrow('лише в локальній мережі')
  expect(hub.getStatus().mode).toBe('hub')
})

it('says plainly why neither way worked, and tries the local network first next time', async () => {
  const { client, post, lanOff } = await pair()
  await lanOff()
  post.state.online = false
  const offline = await client.invoke('desktop:orders:list', [], actor).catch((error: Error) => error) as Error
  expect(offline).toBeInstanceOf(LanUnavailableError)
  expect(offline.message).toContain('Через інтернет головний ПК теж не відповідає')
  expect(client.getStatus()).toMatchObject({ connected: false, viaInternet: false })
  expect(client.getStatus().lastError).toBe(offline.message)

  post.state.online = true; post.state.internet = false
  const noInternet = await client.invoke('desktop:orders:list', [], actor).catch((error: Error) => error) as Error
  expect(noInternet).toBeInstanceOf(LanUnavailableError)
  expect(noInternet.message).toContain('Інтернету на цьому компʼютері теж немає')

  post.state.internet = true; post.state.known = false
  const unknown = await client.invoke('desktop:orders:list', [], actor).catch((error: Error) => error) as Error
  expect(unknown).toBeInstanceOf(LanUnavailableError)
  expect(unknown.message).toContain('ще не виходив на звʼязок із сервером')

  post.state.known = true
  expect(await client.invoke('desktop:orders:list', [], actor)).toMatchObject({ saved: true })
  expect(client.getStatus()).toMatchObject({ connected: true, viaInternet: true, lastError: null })
})

it('survives a restart of the main PC: a refused packet is not executed and is sent once more with fresh data', async () => {
  const { hub, client, calls, post, lanOff } = await pair()
  await lanOff()
  await client.invoke('desktop:orders:list', [], actor)
  // Перезапуск головного ПК міняє одноразове число: старий пакет він не розпечатає.
  await hub.update({ mode: 'hub', port: hub.getStatus().port, accessKey: code, allowedUserId: actor.id })
  const before = post.state.calls
  expect(await client.invoke('desktop:orders:save', [1], actor)).toMatchObject({ saved: true })
  expect(post.state.calls).toBe(before + 2)
  expect(calls.filter(channel => channel === 'desktop:orders:save')).toHaveLength(1)
})

it('the main PC refuses a repeated packet, a packet sealed with another code, and the phone code', async () => {
  const { hub, calls } = await pair({ phoneKey: 'f'.repeat(32) })
  const boot = await hub.handleRelay({ kind: 'bootstrap' }) as { nonce: string; serverTime: number; service: string }
  expect(boot).toMatchObject({ service: 'forsage-lan', version: 3, bootstrap: 1 })
  const packet = (key: string) => sealLanEnvelope({ action: 'rpc', channel: 'desktop:orders:save', args: [], user_id: actor.id, tenant_id: actor.tenant_id }, key, 'request',
    { hubNonce: boot.nonce, requestId: secureNonce(), deadline: boot.serverTime + 30_000 })
  const good = packet(code)
  expect(await hub.handleRelay({ kind: 'secure', wire: good })).toMatchObject({ status: 'ok', nonce: boot.nonce })
  expect(await hub.handleRelay({ kind: 'secure', wire: good })).toMatchObject({ status: 'rejected' })
  expect(await hub.handleRelay({ kind: 'secure', wire: packet('0'.repeat(32)) })).toMatchObject({ status: 'rejected' })
  // Код для телефонів діє лише у Wi-Fi магазину.
  expect(await hub.handleRelay({ kind: 'secure', wire: packet('f'.repeat(32)) })).toMatchObject({ status: 'rejected' })
  expect(await hub.handleRelay({ kind: 'secure', wire: { ...good, requestId: secureNonce() } })).toMatchObject({ status: 'rejected' })
  await expect(hub.handleRelay({ kind: 'rpc', channel: 'desktop:pos:checkout' })).rejects.toThrow('Некоректний пакет передачі')
  expect(calls).toEqual(['desktop:orders:save'])
})

it('only the main PC answers relay packets and has a relay number', async () => {
  const { hub, client } = await pair()
  expect(hub.relayId()).toBe(lanRelayId(code))
  expect(client.relayId()).toBeNull()
  await expect(client.handleRelay({ kind: 'bootstrap' })).rejects.toThrow('не головний ПК')
  const alone = new LocalNetworkCoordinator(root(), async () => null, () => null, { discovery: false }); peers.push(alone)
  expect(alone.relayId()).toBeNull()
})

it('the relay number says nothing about the connection code and differs for every code', () => {
  const id = lanRelayId(code)
  expect(id).toMatch(/^[a-f0-9]{64}$/)
  expect(lanRelayId(code.toUpperCase())).toBe(id)
  expect(id).not.toContain(code)
  expect(lanRelayId('0'.repeat(32))).not.toBe(id)
  expect(() => lanRelayId('short')).toThrow()
})

it('a long action: the manager PC waits for the answer by the number of the same request and never sends it twice', async () => {
  const { client, calls, post, lanOff } = await pair()
  await lanOff()
  post.state.pending = true
  expect(await client.invoke('desktop:orders:save', [7], actor)).toEqual({ saved: true, echo: [7] })
  expect(calls).toEqual(['desktop:orders:save'])
  expect(post.seen.filter(line => line.startsWith('https://server.example/api/v1/lan-relay/'))).not.toHaveLength(0)
})

it('reads the answers of the server: old main PC, wrong code, nonsense', async () => {
  const hubTime = { nonce: 'a'.repeat(32), serverTime: Date.now() }
  const relay = (answers: Array<{ status: number; body: unknown }>) => new InternetRelay({ apiUrl: () => 'https://server.example', sleep: async () => undefined,
    fetch: async () => { const next = answers.shift()!; return { status: next.status, json: async () => next.body } } })
  // Головний ПК на старій збірці: запит передачі він виконати не вміє.
  await expect(relay([{ status: 422, body: { error: { code: 'TILL_REFUSED', message: 'Ця дія доступна лише на самій касі' } } }]).request(code, { action: 'probe' }))
    .rejects.toMatchObject({ reason: 'refused' })
  await expect(relay([{ status: 200, body: { data: { service: 'other' } } }]).request(code, { action: 'probe' })).rejects.toMatchObject({ reason: 'refused' })
  await expect(relay([{ status: 504, body: { error: { code: 'TILL_OFFLINE' } } }]).request(code, { action: 'probe' })).rejects.toMatchObject({ reason: 'till-offline' })
  await expect(relay([{ status: 500, body: null }]).request(code, { action: 'probe' })).rejects.toMatchObject({ reason: 'server' })
  // Двічі «відхилено» — код підключення не той; це не «немає звʼязку».
  const twice = relay([{ status: 200, body: { data: { service: 'forsage-lan', version: 3, bootstrap: 1, ...hubTime } } },
    { status: 200, body: { data: { status: 'rejected', ...hubTime } } }, { status: 200, body: { data: { status: 'rejected', ...hubTime } } }])
  const wrong = await twice.request(code, { action: 'probe' }).catch((error: Error) => error) as Error
  expect(wrong).not.toBeInstanceOf(RelayError)
  expect(wrong.message).toContain('Невірний код підключення')
  // Підроблена відповідь (не запечатана нашим кодом) не приймається.
  const forged = relay([{ status: 200, body: { data: { service: 'forsage-lan', version: 3, bootstrap: 1, ...hubTime } } },
    { status: 200, body: { data: { status: 'ok', ...hubTime, wire: sealLanEnvelope({ ok: true, result: 'gift' }, '0'.repeat(32), 'response', { hubNonce: hubTime.nonce, requestId: secureNonce(), deadline: hubTime.serverTime + 30_000 }) } } }])
  await expect(forged.request(code, { action: 'probe' })).rejects.toThrow('Не вдалося перевірити захищену відповідь')
  expect(new InternetRelay({ apiUrl: () => null, fetch: async () => { throw new Error('never') } }).available()).toBe(false)
})

it('explains the failure starting with what to do in the local network', () => {
  const lan = 'Немає зв’язку з головним ПК: цей компʼютер зараз в іншій мережі (тут адреса 192.168.43.17, головний ПК — 192.168.0.105).'
  expect(describeNoRoute(lan, new RelayError('till-offline', 'x'))).toBe(lan + ' Через інтернет головний ПК теж не відповідає: його вимкнено, на ньому не запущено програму або немає інтернету.')
  expect(describeNoRoute(lan, new RelayError('no-internet', 'x'))).toContain('Інтернету на цьому компʼютері теж немає')
  expect(describeNoRoute(lan, new RelayError('not-configured', 'x'))).toBe(lan)
  expect(describeNoRoute(null, new RelayError('no-answer', 'Головний ПК не встиг відповісти'))).toBe('Головний ПК не встиг відповісти')
  expect(describeNoRoute(null, new RelayError('till-offline', 'x'))).toContain('Немає зв’язку з головним ПК. Через інтернет')
})

it('the relay channel is closed for the web and the phone on the main PC too', () => {
  expect(LAN_RELAY_CHANNEL).toBe('desktop:lan:relay')
  expect(webRpcChannelAllowed(LAN_RELAY_CHANNEL)).toBe(false)
})

// --- головний ПК: номер передачі серверу й пакети із сервера --------------------------------------------------------
const DEVICE = '00000000-0000-4000-8000-000000000004'
function link(over: Partial<TillDeviceLinkDeps>, beats: unknown[]) {
  const calls: Array<{ path: string; body: any }> = []
  let clock = 1_000_000
  const deps: TillDeviceLinkDeps = {
    fetch: async (url, init) => {
      const pathName = url.replace('https://server.example/api/v1/till-device', '')
      calls.push({ path: pathName, body: JSON.parse(init.body) })
      const data = pathName === '/beat' ? (beats.shift() ?? { rpc: false }) : pathName === '/rpc/claim' ? (over as { claimed?: unknown[] }).claimed ?? [] : { ok: true }
      return { ok: true, status: 200, json: async () => ({ data }) }
    },
    apiUrl: () => 'https://server.example/', deviceId: () => DEVICE, readKey: () => ({ token: 'k'.repeat(43), tenant_id: 't' }), writeKey: () => undefined,
    execute: async () => 'web', canRun: () => true, setTimer: () => 1, clearTimer: () => undefined, sleep: async () => undefined, now: () => clock,
    ...over,
  }
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
  return { link: new TillDeviceLink(deps), calls, settle, tick: (ms: number) => { clock += ms } }
}

it('the main PC tells the server its relay number until the server confirms, then stays silent', async () => {
  let id: string | null = 'a'.repeat(64)
  // Старий сервер про номер не знає — мовчить; каса повторює не частіше, ніж раз на 10 хв.
  const h = link({ lanRelay: { id: () => id, handle: async () => null } }, [{ rpc: false }, { rpc: false }, { rpc: false, lan_relay: 'ok' }, { rpc: false }, { rpc: false, lan_relay: 'ok' }])
  h.link.start(); await h.settle()
  expect(h.calls[0].body).toEqual({ lan_relay: id })
  await h.link.wake(); await h.settle()
  expect(h.calls.filter(call => call.path === '/beat').at(-1)!.body).toEqual({})
  h.tick(LAN_RELAY_RETRY_MS)
  await h.link.wake(); await h.settle()
  expect(h.calls.filter(call => call.path === '/beat').at(-1)!.body).toEqual({ lan_relay: id })
  h.tick(LAN_RELAY_RETRY_MS)
  await h.link.wake(); await h.settle()
  expect(h.calls.filter(call => call.path === '/beat').at(-1)!.body).toEqual({})
  // ПК перестав бути головним — сервер дізнається, що через інтернет до нього вже не можна.
  id = null
  await h.link.wake(); await h.settle()
  expect(h.calls.filter(call => call.path === '/beat').at(-1)!.body).toEqual({ lan_relay: null })
  h.link.stop()
})

it('a PC that never was the main one tells the server nothing about the relay', async () => {
  const h = link({ lanRelay: { id: () => null, handle: async () => null } }, [])
  h.link.start(); await h.settle()
  expect(h.calls[0].body).toEqual({})
  h.link.stop()
})

it('a relay packet from the server goes to the network module, never to the web executor', async () => {
  const handled: unknown[] = [], executed: string[] = []
  const claimed = [{ id: 'r1', user_id: '00000000-0000-0000-0000-000000000000', channel: LAN_RELAY_CHANNEL, args: [{ kind: 'bootstrap' }] },
    { id: 'r2', user_id: 'u', channel: 'desktop:orders:list', args: [] }]
  const h = link({ claimed, lanRelay: { id: () => null, handle: async input => { handled.push(input); return { nonce: 'n' } } },
    execute: async (_user, channel) => { executed.push(channel); return 'web' } } as Partial<TillDeviceLinkDeps>, [{ rpc: true }])
  h.link.start(); await h.settle()
  expect(handled).toEqual([{ kind: 'bootstrap' }])
  expect(executed).toEqual(['desktop:orders:list'])
  expect(h.calls.find(call => call.path === '/rpc/r1/result')!.body).toEqual({ outcome: { status: 'done', result: { nonce: 'n' } } })
  h.link.stop()
  // Без мережевого модуля (не головний ПК) пакет не виконується взагалі.
  const none = link({ claimed: [claimed[0]], execute: async (_user, channel) => { executed.push(channel); return 'web' } } as Partial<TillDeviceLinkDeps>, [{ rpc: true }])
  none.link.start(); await none.settle()
  expect(none.calls.find(call => call.path === '/rpc/r1/result')!.body.outcome.status).toBe('failed')
  expect(executed).toEqual(['desktop:orders:list'])
  none.link.stop()
})

// --- ключ звʼязку головного ПК: винесено з main.ts без змін у поведінці -------------------------------------------
it('the device key is stored encrypted by Windows and read back; without protected storage it is neither read nor written', () => {
  const rows = new Map<string, string>()
  const db = { prepare: (sql: string) => ({
    get: () => rows.has('k') ? { value_json: rows.get('k')! } : undefined,
    run: (...values: unknown[]) => { if (sql.startsWith('DELETE')) rows.delete('k'); else rows.set('k', String(values[0])) },
  }) }
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from('enc:' + value), decryptString: (value: Buffer) => value.toString().replace('enc:', '') }
  const store = createDeviceKeyStore({ database: () => db, requireDatabase: () => db, safeStorage, platform: 'win32', now: () => new Date('2026-12-04T10:00:00Z') })
  expect(store.readKey()).toBeNull()
  store.writeKey({ token: 'secret-token-s', tenant_id: 't' })
  expect(rows.get('k')).not.toContain('secret-token-s')
  expect(store.readKey()).toEqual({ token: 'secret-token-s', tenant_id: 't' })
  const locked = createDeviceKeyStore({ database: () => db, requireDatabase: () => db, safeStorage: { ...safeStorage, isEncryptionAvailable: () => false }, platform: 'win32' })
  expect(locked.readKey()).toBeNull()
  expect(() => locked.writeKey({ token: 'x', tenant_id: 't' })).toThrow('Захищене сховище Windows недоступне')
  expect(createDeviceKeyStore({ database: () => db, requireDatabase: () => db, safeStorage, platform: 'linux' }).readKey()).toBeNull()
  store.writeKey(null)
  expect(store.readKey()).toBeNull()
  expect(createDeviceKeyStore({ database: () => null, requireDatabase: () => { throw new Error('База ще не відкрита') }, safeStorage, platform: 'win32' }).readKey()).toBeNull()
})
