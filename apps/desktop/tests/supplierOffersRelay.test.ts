import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { isLanProxyChannel } from '../src/lan/localNetwork'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'
import { isAssistantRequest } from '../src/link/tillDeviceLink'
import { registerSupplierOffersRelay, SUPPLIER_OFFERS_CHANNEL, supplierOffersPath } from '../src/link/supplierOffersRelay'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'

// 30.11.2026 (власник: «додавали крос-номери, але в замовленні вони не працюють»): замовлення оформлює менеджер на ПК
// менеджера, а там запит до бази постачальників не мав чим піти. Тепер його передає головний ПК — вузькою командою.
describe('supplier goods for the order form reach the manager PC through the main PC', () => {
  it('builds only the three read addresses, and every one of them is accepted by the device link', () => {
    expect(supplierOffersPath({ kind: 'search', q: ' ман W79 ' })).toBe('/supplier-offers/search?q=%D0%BC%D0%B0%D0%BD%20W79')
    expect(supplierOffersPath({ kind: 'crosses', q: 'CBKK-10' })).toBe('/supplier-offers/crosses?q=CBKK-10')
    expect(supplierOffersPath({ kind: 'details', q: "W79(1)*!'" })).toBe('/supplier-offers/details?q=W79%281%29%2A%21%27')
    // 04.12.2026: заводський штрихкод з коробки — і з головного ПК, і з ПК менеджера.
    expect(supplierOffersPath({ kind: 'by-barcode', q: '4009026510575' })).toBe('/supplier-offers/by-barcode?q=4009026510575')
    expect(isAssistantRequest('GET', '/supplier-offers/by-barcode?q=4009026510575')).toBe(true)
    // Артикул і штрихкод для наших карток — лише читання, курсор — код картки.
    expect(isAssistantRequest('GET', '/supplier-card-codes')).toBe(true)
    expect(isAssistantRequest('GET', '/supplier-card-codes?after=00000000-0000-4000-8000-000000000001')).toBe(true)
    expect(isAssistantRequest('POST', '/supplier-card-codes')).toBe(false)
    expect(isAssistantRequest('GET', '/supplier-card-codes?after=../site-admin')).toBe(false)
    expect(isAssistantRequest('GET', '/supplier-offers/bulk?q=s')).toBe(false)
    for (const input of [{ kind: 'search', q: 'ман W79' }, { kind: 'crosses', q: 'CBKK-10' }, { kind: 'details', q: "W79(1)*!' s" }, { kind: 'search', q: 'Я'.repeat(26) }]) {
      expect(isAssistantRequest('GET', supplierOffersPath(input)!), JSON.stringify(input)).toBe(true)
    }
    for (const bad of [null, {}, { kind: 'search' }, { kind: 'search', q: '' }, { kind: 'search', q: '   ' }, { kind: 'search', q: 'x'.repeat(81) },
      { kind: 'bulk', q: 'W79' }, { kind: '../site-admin', q: 'W79' }, { kind: 'search', q: 7 }]) expect(supplierOffersPath(bad), JSON.stringify(bad)).toBeNull()
  })

  it('goes over the local network to the main PC, with the rights of the person at the manager PC; never from the web', () => {
    expect(isLanProxyChannel(SUPPLIER_OFFERS_CHANNEL)).toBe(true)
    expect(webRpcChannelAllowed(SUPPLIER_OFFERS_CHANNEL)).toBe(false)
    for (const role of ['owner', 'admin', 'manager', 'cashier']) expect(isDesktopChannelAllowed(SUPPLIER_OFFERS_CHANNEL, role)).toBe(true)
    for (const role of ['storekeeper', 'sto_viewer', 'tire_worker']) expect(isDesktopChannelAllowed(SUPPLIER_OFFERS_CHANNEL, role)).toBe(false)
    // Широкий запит помічника ключем ПК через мережу лишається закритим.
    expect(isLanProxyChannel('desktop:link:assistant')).toBe(false)
    // Сервер має той самий запис у списку «не з вебу».
    const server = readFileSync(path.join(__dirname, '..', '..', '..', 'server', 'src', 'services', 'tillRpcService.ts'), 'utf8')
    expect(server).toContain("'desktop:supplier-offers:',")
  })

  it('the main PC asks the server with its key and the caller’s role; without a key or on another PC the answer is «not this way»', async () => {
    const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
    const assistant = vi.fn(async () => ({ status: 200, content_type: 'application/json', text: '{"data":[]}' }))
    const state = { main: true, available: true }
    registerSupplierOffersRelay({ handle: (channel, handler) => { handlers.set(channel, handler) }, session: () => ({ id: 'staff-7', role: 'manager' }),
      isMainTill: () => state.main, link: () => ({ available: () => state.available, assistant }) })
    const run = handlers.get(SUPPLIER_OFFERS_CHANNEL)!
    expect(await run(null, { kind: 'search', q: 'W79' })).toEqual({ status: 200, content_type: 'application/json', text: '{"data":[]}' })
    expect(assistant).toHaveBeenCalledWith({ method: 'GET', path: '/supplier-offers/search?q=W79', role: 'manager', staffId: 'staff-7' })
    await expect(run(null, { kind: 'site-admin', q: 'W79' })).rejects.toThrow('Некоректний запит')
    state.available = false
    expect(await run(null, { kind: 'search', q: 'W79' })).toBeNull()
    state.available = true; state.main = false
    expect(await run(null, { kind: 'search', q: 'W79' })).toBeNull()
    expect(assistant).toHaveBeenCalledTimes(1)
  })

  // 07.12.2026 (перевірка на копії каси): без ключа звʼязку копію прайсів не питали — бланк писав «Постачальників не видно».
  it('without a link key the main PC still answers a number search from its price copy; the server is not asked', async () => {
    const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
    const assistant = vi.fn(async () => ({ status: 200, content_type: 'application/json', text: '{"data":[]}' }))
    registerSupplierOffersRelay({ handle: (channel, handler) => { handlers.set(channel, handler) }, session: () => ({ id: 'staff-7', role: 'manager' }),
      isMainTill: () => true, link: () => ({ available: () => false, assistant }),
      copy: () => ({ search: () => ({ offers: [{ supplier: 'Омега', external_id: 'o-1', number: 'MZAB-056s' }], at: '2026-12-07T15:00:00.000Z' }) }) })
    const run = handlers.get(SUPPLIER_OFFERS_CHANNEL)!
    const answer = await run(null, { kind: 'search', q: 'MZAB-056s' }) as { status: number; text: string }
    expect(answer.status).toBe(200)
    expect(JSON.parse(answer.text)).toEqual({ data: [{ supplier: 'Омега', external_id: 'o-1', number: 'MZAB-056s' }], copy: { at: '2026-12-07T15:00:00.000Z' } })
    // Кроси й опис без сервера не відповідає ніхто — екран працює по-старому.
    expect(await run(null, { kind: 'crosses', q: 'MZAB-056s' })).toBeNull()
    expect(assistant).not.toHaveBeenCalled()
  })

  it('is wired into the program and the screen falls back to it when the PC has no key of its own', () => {
    const read = (...parts: string[]) => readFileSync(path.join(__dirname, '..', ...parts), 'utf8')
    // 04.12.2026: підключення винесено з main.ts у supplierCopy/wiring.ts (разом із копією прайсів для роботи без інтернету).
    expect(read('src', 'main.ts')).toContain('wireSupplierOffers({ handle: handleDesktopIpc, session: requireDesktopSession, isMainTill, link: getTillDeviceLink,')
    expect(read('src', 'supplierCopy', 'wiring.ts')).toContain('registerSupplierOffersRelay({ handle: deps.handle, session: deps.session, isMainTill: deps.isMainTill, link: deps.link,')
    expect(read('src', 'desktopApi.ts')).toContain("ipcRenderer.invoke('desktop:supplier-offers:get', input)")
    const web = read('..', 'web', 'src', 'lib', 'assistantViaMainPc.ts')
    expect(web).toContain('const relay = bridge?.supplierOffers?.get')
    expect(web).toContain("if (method !== 'GET') return null")
  })
})
