import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import type { SupplierAccessAnswer } from '@/lib/desktopBridge'
import { accessErrorText, MainPcSupplierAccess } from './MainPcSupplierAccess'

// 07.12.2026 (пакет 181; власник: «програми повинні працювати напряму без версель», «роби роботу без інтернета також»).
const answer = (over: Partial<SupplierAccessAnswer> = {}): SupplierAccessAnswer => ({
  main_till: true, protected_storage: true,
  providers: [
    { provider: 'autotechnics', saved: true, hint: 'sho…', saved_at: '2026-12-07T16:00:00.000Z' },
    { provider: 'omega', saved: false, hint: null, saved_at: null },
    { provider: 'gpl', saved: false, hint: null, saved_at: null },
    { provider: 'elit', saved: false, hint: null, saved_at: null },
  ],
  live: { last_ok_at: null, last_error: 'Автотехнікс не прийняв логін або пароль', last_error_at: '2026-12-07T16:05:00.000Z' },
  ...over,
})
const previousWindow = globalThis.window
const withBridge = (bridge: unknown) => Object.defineProperty(globalThis, 'window', { configurable: true, value: { forsageDesktop: bridge } })
const bridge = { supplierAccess: { status: async () => answer(), save: async () => answer(), remove: async () => answer() } }

describe('supplier access on the main PC', () => {
  afterEach(() => { Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow }) })

  it('on the main PC: four suppliers, what is saved (only a hint) and the last live error', () => {
    withBridge(bridge)
    const html = renderToStaticMarkup(<MainPcSupplierAccess initialState={answer()} />)
    for (const name of ['Автотехнікс', 'Омега', 'GPL', 'Еліт', 'прямий вхід без Vercel']) expect(html).toContain(name)
    expect(html).toContain('Збережено (sho…)')
    expect(html).toContain('Не збережено')
    expect(html).toContain('Автотехнікс не прийняв логін або пароль')
    expect(html).toContain('Замінити')
    expect(html).toContain('Прибрати')
  })

  it('not the main PC, no bridge (web) — nothing is shown', () => {
    withBridge(bridge)
    expect(renderToStaticMarkup(<MainPcSupplierAccess initialState={answer({ main_till: false, providers: [] })} />)).toBe('')
    withBridge(undefined)
    expect(renderToStaticMarkup(<MainPcSupplierAccess initialState={answer()} />)).toBe('')
  })

  it('without Windows protection it says so', () => {
    withBridge(bridge)
    expect(renderToStaticMarkup(<MainPcSupplierAccess initialState={answer({ protected_storage: false })} />)).toContain('Шифрування Windows на цьому ПК недоступне')
  })

  it('shows the reason from the main process without the technical prefix', () => {
    expect(accessErrorText(new Error("Error invoking remote method 'desktop:supplier-access:save': Error: Автотехнікс не прийняв логін або пароль"))).toBe('Автотехнікс не прийняв логін або пароль')
    expect(accessErrorText('x')).toBe('Не вдалося виконати дію')
  })
})
