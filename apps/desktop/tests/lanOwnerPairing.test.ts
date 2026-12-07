import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LocalNetworkCoordinator, type LanSession } from '../src/lan/localNetwork'
import { createPairKeys, OwnerPairLimiter, ownerPairRequest, pairSessionCode } from '../src/lan/ownerPairing'
import { allowedUserIds, isAllowedUser, normalizeAllowedUserIds } from '../src/lan/allowedUsers'
import { parsePairInput } from '../src/lan/pairInput'

// 07.12.2026, рішення власника: новий ПК підключається логіном власника (без коду й без інтернету);
// головний ПК пускає з інших ПК кількох працівників.
const owner: LanSession = { id: 'owner-1', tenant_id: 'shop', role: 'owner' }
const manager: LanSession = { id: 'manager-1', tenant_id: 'shop', role: 'manager' }
const cashier: LanSession = { id: 'cashier-1', tenant_id: 'shop', role: 'cashier' }
const staff: Record<string, LanSession> = { [owner.id]: owner, [manager.id]: manager, [cashier.id]: cashier }
const code = 'abcdef1234567890abcdef1234567890'
const roots: string[] = [], peers: LocalNetworkCoordinator[] = [], servers: Server[] = []
function root() { const p = mkdtempSync(path.join(tmpdir(), 'forsage-owner-pair-')); roots.push(p); return p }
async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as { port: number }).port
}
async function port() { const s = createServer(), p = await listen(s); await new Promise<void>(resolve => s.close(() => resolve())); return p }
afterEach(async () => {
  for (const peer of peers.splice(0)) await peer.stop()
  for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
  for (const p of roots.splice(0)) if (path.dirname(p) === path.resolve(tmpdir()) && path.basename(p).startsWith('forsage-owner-pair-')) rmSync(p, { recursive: true, force: true })
})

const passwords: Record<string, { profile: LanSession; password: string }> = {
  '0670000001': { profile: owner, password: 'owner-secret-s' },
  '0670000002': { profile: manager, password: 'manager-secret' },
  '0670000003': { profile: cashier, password: 'cashier-secret' },
}
// Двоє з однаковим паролем — пароль не каже, хто це (як staffRepository.loginWithPasswordOnly).
const duplicates = ['0670000004', '0670000005']
async function authenticate(phone: string, password: string) {
  if (!phone) {
    if (password === 'same-secret') throw new Error('Цей пароль мають кілька працівників. Власник має змінити пароль одному з них (Працівники).')
    const found = Object.entries(passwords).find(([, row]) => row.password === password)
    if (!found) throw new Error('Невірний пароль')
    phone = found[0]
  }
  if (duplicates.includes(phone) && password === 'same-secret') return { ...manager, full_name: 'manager', phone, is_active: true }
  const row = passwords[phone]
  if (!row || row.password !== password) throw new Error('Невірний номер телефону або пароль')
  return { ...row.profile, full_name: row.profile.role, phone, is_active: true }
}

/** allowed: список відмічених або 'all' — усі працівники (типово з 07.12.2026). */
async function startHub(allowed: string[] | 'all') {
  const hubPort = await port()
  const sessions: LanSession[] = []
  const hub = new LocalNetworkCoordinator(root(), async (_channel, _args, session) => { sessions.push(session); return 'ok' }, id => staff[id] ?? null, { discovery: false, authenticate })
  peers.push(hub)
  await hub.update(allowed === 'all' ? { mode: 'hub', port: hubPort, accessKey: code, staffAccess: 'all' } : { mode: 'hub', port: hubPort, accessKey: code, allowedUserIds: allowed })
  return { hub, hubPort, sessions }
}

describe('owner pairing over the local network', () => {
  it('the owner phone and password pair a new PC; neither the password nor the code travel in clear', async () => {
    const { hubPort } = await startHub([manager.id, cashier.id])
    const wire: string[] = []
    const proxy = createServer(async (req, res) => {
      const chunks = []; for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const body = Buffer.concat(chunks).toString('utf8'); wire.push(body)
      const reply = await fetch(`http://127.0.0.1:${hubPort}${req.url}`, { method: req.method, headers: { 'Content-Type': 'application/json' }, ...(req.method === 'POST' ? { body } : {}) })
      const output = await reply.text(); wire.push(output); res.writeHead(reply.status).end(output)
    })
    servers.push(proxy); const proxyPort = await listen(proxy)
    const directory = root(), client = new LocalNetworkCoordinator(directory, async () => null, () => null, { discovery: false }); peers.push(client)
    await client.pairWithOwner({ hubAddress: `127.0.0.1:${proxyPort}`, phone: '0670000001', password: 'owner-secret-s' })
    expect(client.getStatus()).toMatchObject({ mode: 'client', secureTransport: 1, connected: true, accessKey: code })
    expect(JSON.parse(readFileSync(path.join(directory, 'lan-config.json'), 'utf8')).accessKey).toBe(code)
    for (const secret of [code, 'owner-secret-s', '0670000001']) expect(wire.join('\n')).not.toContain(secret)
    // Після підключення обидва дозволені працівники входять своїми паролями.
    expect(await client.loginRemote('0670000003', 'cashier-secret')).toMatchObject({ id: cashier.id })
    expect(await client.loginRemote('0670000002', 'manager-secret')).toMatchObject({ id: manager.id })
  })

  it('a wrong password or an unticked employee is refused and nothing is saved; repeated failures lock pairing for a while', async () => {
    const { hubPort } = await startHub([manager.id])
    const directory = root(), client = new LocalNetworkCoordinator(directory, async () => null, () => null, { discovery: false }); peers.push(client)
    await expect(client.pairWithOwner({ hubAddress: `127.0.0.1:${hubPort}`, phone: '0670000001', password: 'wrong' })).rejects.toThrow('Невірний номер телефону або пароль')
    // Правильний пароль невідміченого касира — відмова, але не «невдала спроба».
    await expect(client.pairWithOwner({ hubAddress: `127.0.0.1:${hubPort}`, phone: '0670000003', password: 'cashier-secret' })).rejects.toThrow('Власник не дозволив цьому працівнику')
    expect(client.getStatus().mode).toBe('standalone')
    for (let i = 0; i < 4; i++) await expect(client.pairWithOwner({ hubAddress: `127.0.0.1:${hubPort}`, phone: '0670000001', password: 'wrong' })).rejects.toThrow()
    // П'ять невдалих — далі навіть правильний пароль чекає.
    await expect(client.pairWithOwner({ hubAddress: `127.0.0.1:${hubPort}`, phone: '0670000001', password: 'owner-secret-s' })).rejects.toThrow('Забагато невдалих спроб')
    expect(client.getStatus().mode).toBe('standalone')
  })

  it('by default any employee pairs a new PC with only their own password and then works; a shared password asks for the phone', async () => {
    const { hub, hubPort, sessions } = await startHub('all')
    expect(hub.getStatus()).toMatchObject({ staffAccess: 'all' })
    const client = new LocalNetworkCoordinator(root(), async () => null, () => null, { discovery: false }); peers.push(client)
    await expect(client.pairWithOwner({ hubAddress: `127.0.0.1:${hubPort}`, phone: '', password: 'same-secret' })).rejects.toThrow('Вкажіть ще номер телефону')
    await expect(client.pairWithOwner({ hubAddress: `127.0.0.1:${hubPort}`, phone: '', password: 'nope' })).rejects.toThrow('Невірний пароль')
    await client.pairWithOwner({ hubAddress: `127.0.0.1:${hubPort}`, phone: '', password: 'cashier-secret' })
    expect(client.getStatus()).toMatchObject({ mode: 'client', connected: true })
    // Той самий пароль одразу входить (екран робить це сам — lanAutoLogin.ts), і касир працює з головним ПК.
    expect(await client.loginRemote('', 'cashier-secret')).toMatchObject({ id: cashier.id })
    expect(await client.invoke('desktop:orders:list', [], cashier)).toBe('ok')
    expect(sessions.map(session => session.id)).toEqual([cashier.id])
  })

  it('a session key is shared only by the two ends; garbage is rejected without details', async () => {
    const hub = createPairKeys(), pc = createPairKeys(), other = createPairKeys(), nonce = 'a'.repeat(32)
    expect(pairSessionCode(hub.privateKey, pc.publicKey, nonce)).toBe(pairSessionCode(pc.privateKey, hub.publicKey, nonce))
    expect(pairSessionCode(other.privateKey, hub.publicKey, nonce)).not.toBe(pairSessionCode(pc.privateKey, hub.publicKey, nonce))
    expect(pairSessionCode(hub.privateKey, pc.publicKey, nonce)).toMatch(/^[a-f0-9]{32}$/)
    expect(() => pairSessionCode(hub.privateKey, 'not-a-key', nonce)).toThrow('LAN_PAIR_INVALID')
    const { hubPort } = await startHub([manager.id])
    const reply = await fetch(`http://127.0.0.1:${hubPort}/forsage-lan/owner-pair`, { method: 'POST', body: JSON.stringify({ clientKey: pc.publicKey, wire: {} }) })
    expect(reply.status).toBe(401)
  })

  it('the limiter forgives after the window and on success', () => {
    let now = 0
    const limiter = new OwnerPairLimiter(() => now)
    for (let i = 0; i < OwnerPairLimiter.MAX_FAILURES; i++) { limiter.assertAllowed(); limiter.fail() }
    expect(() => limiter.assertAllowed()).toThrow('15 хв')
    now = OwnerPairLimiter.WINDOW_MS
    expect(() => limiter.assertAllowed()).not.toThrow()
    limiter.fail(); limiter.succeed(); expect(() => limiter.assertAllowed()).not.toThrow()
  })

  it('pair input: the owner way needs phone and password, the code way stays as it was', () => {
    expect(parsePairInput({ hubAddress: '192.168.0.5', ownerPhone: ' 0670000001 ', ownerPassword: 's' })).toEqual({ kind: 'owner', hubAddress: '192.168.0.5', phone: '0670000001', password: 's', port: undefined })
    expect(parsePairInput({ hubAddress: '192.168.0.5', accessKey: code, port: 3210 })).toEqual({ kind: 'code', hubAddress: '192.168.0.5', accessKey: code, port: 3210 })
    // Номер телефону не обовʼязковий — працівника визначає пароль.
    expect(parsePairInput({ hubAddress: '192.168.0.5', ownerPassword: 's' })).toEqual({ kind: 'owner', hubAddress: '192.168.0.5', phone: '', password: 's', port: undefined })
    expect(() => parsePairInput({ hubAddress: '192.168.0.5', ownerPhone: '1', ownerPassword: '' })).toThrow('пароль')
    expect(() => parsePairInput({ hubAddress: '', accessKey: code })).toThrow()
    expect(ownerPairRequest({ action: 'owner-pair', password: 'x' })).toEqual({ phone: '', password: 'x' })
    expect(() => ownerPairRequest({ action: 'owner-pair', phone: '', password: '' })).toThrow()
  })
})

describe('several employees may work from other PCs', () => {
  it('old settings with one employee still work; the list is cleaned', () => {
    expect(allowedUserIds({ allowedUserId: 'manager-1' })).toEqual(['manager-1'])
    expect(allowedUserIds({ allowedUserId: 'manager-1', allowedUserIds: ['a', ' a ', '', 'b'] })).toEqual(['a', 'b'])
    expect(normalizeAllowedUserIds('x')).toEqual([])
    expect(isAllowedUser({ allowedUserId: 'm', allowedUserIds: ['m', 'c'], staffAccess: 'list' }, 'c')).toBe(true)
    expect(isAllowedUser({ allowedUserId: 'm', staffAccess: 'list' }, 'c')).toBe(false)
    // Без позначки — усі працівники (рішення власника 07.12.2026).
    expect(isAllowedUser({ allowedUserId: 'm' }, 'c')).toBe(true)
  })

  it('every ticked employee works from another PC; an unticked one gets a clear refusal; the owner always may', async () => {
    const { hub, hubPort, sessions } = await startHub([manager.id, cashier.id])
    expect(hub.getStatus()).toMatchObject({ allowedUserId: manager.id, allowedUserIds: [manager.id, cashier.id] })
    const client = new LocalNetworkCoordinator(root(), async () => null, () => null, { discovery: false }); peers.push(client)
    await client.pairRemote({ hubAddress: `127.0.0.1:${hubPort}`, accessKey: code })
    expect(await client.invoke('desktop:orders:list', [], cashier)).toBe('ok')
    expect(await client.invoke('desktop:orders:list', [], owner)).toBe('ok')
    expect(sessions.map(session => session.id)).toEqual([cashier.id, owner.id])
    // Окремий головний ПК, де касира не відмічено (перезапуск на тому ж порту в одному процесі тест не перевіряє:
    // спільний пул зʼєднань бере мертве зʼєднання — так було й до 07.12, на різних ПК цього немає).
    const narrow = await startHub([manager.id])
    const fresh = new LocalNetworkCoordinator(root(), async () => null, () => null, { discovery: false }); peers.push(fresh)
    await fresh.pairRemote({ hubAddress: `127.0.0.1:${narrow.hubPort}`, accessKey: code })
    await expect(fresh.invoke('desktop:orders:list', [], cashier)).rejects.toThrow('Власник не дозволив цьому працівнику')
    await expect(narrow.hub.update({ mode: 'hub', port: narrow.hubPort, accessKey: code, allowedUserIds: [] })).rejects.toThrow('Оберіть працівників')
  })

  it('an old settings file with one allowedUserId keeps the list but now lets every employee in (the owner can narrow it)', async () => {
    const directory = root(), hubPort = await port()
    writeFileSync(path.join(directory, 'lan-config.json'), JSON.stringify({ mode: 'hub', port: hubPort, hubAddress: '', accessKey: code, allowedUserId: manager.id }))
    const hub = new LocalNetworkCoordinator(directory, async () => 'ok', id => staff[id] ?? null, { discovery: false, authenticate }); peers.push(hub)
    await hub.startConfigured()
    expect(hub.getStatus()).toMatchObject({ allowedUserId: manager.id, allowedUserIds: [manager.id], staffAccess: 'all' })
    const client = new LocalNetworkCoordinator(root(), async () => null, () => null, { discovery: false }); peers.push(client)
    await client.pairRemote({ hubAddress: `127.0.0.1:${hubPort}`, accessKey: code })
    expect(await client.invoke('desktop:orders:list', [], cashier)).toBe('ok')
  })
})
