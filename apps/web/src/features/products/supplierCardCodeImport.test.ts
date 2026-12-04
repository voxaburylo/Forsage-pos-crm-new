import { describe, expect, it, vi } from 'vitest'
import { CARD_CODES_AFTER_KEY, CARD_CODES_DONE_KEY, cardCodeChange, importSupplierCardCodes, isFactoryBarcode, isInternalBarcode, isInternalSku, type CardNow } from './supplierCardCodeImport'

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b', C = '00000000-0000-4000-8000-00000000000c'

// 04.12.2026: «артикули підставляти від постачальників усіх… внутрішні коди нам не потрібні, ми ними не користуємося».
describe('manufacturer article and factory code into our cards', () => {
  it('internal article and code are told apart from real ones', () => {
    expect([isInternalSku('78335'), isInternalSku('AUTO-4F45AE7D'), isInternalSku(''), isInternalSku('JBJ146'), isInternalSku('1234567'), isInternalSku('W 79 s')])
      .toEqual([true, true, true, false, false, false])
    expect([isInternalBarcode('2021013919002'), isInternalBarcode(null), isInternalBarcode('4009026510575'), isInternalBarcode('757522232890')]).toEqual([true, true, false, false])
    expect([isFactoryBarcode('4009026510575'), isFactoryBarcode('0480210139194'), isFactoryBarcode('2021013919002'), isFactoryBarcode('ABC')]).toEqual([true, true, false, false])
  })

  it('internal article → manufacturer article (old digits kept), internal sticker code → factory code; real values stay', () => {
    expect(cardCodeChange({ sku: '78335', barcode: '2021013919002' }, { number: 'JBJ146', barcode: '5012445834046' }))
      .toEqual({ sku: 'JBJ146', oldSku: '78335', barcode: '5012445834046' })
    // «AUTO-…» — не потрібен навіть у кросах.
    expect(cardCodeChange({ sku: 'AUTO-4F45AE7D', barcode: '757522232890' }, { number: 'OX436D', barcode: '4009026728529' })).toEqual({ sku: 'OX436D' })
    // Справжній артикул і справжній заводський код не чіпаємо; той самий номер в іншому написанні — теж.
    expect(cardCodeChange({ sku: 'JBJ 146', barcode: '3322937896783' }, { number: 'JBJ146', barcode: '5012445834046' })).toBeNull()
    expect(cardCodeChange({ sku: 'KX231D', barcode: '' }, { number: 'KX231D', barcode: '4009026718285' })).toEqual({ barcode: '4009026718285' })
    expect(cardCodeChange({ sku: '78335', barcode: null }, { number: null, barcode: null })).toBeNull()
  })

  it('goes through the pages, saves code and article apart, keeps the old article as a cross, finishes once a day', async () => {
    const cards: Record<string, CardNow> = { [A]: { sku: '78335', barcode: '2021013919002' }, [B]: { sku: 'JBJ146', barcode: '5012445834046' }, [C]: { sku: '80090', barcode: '' } }
    const pages: Record<string, unknown> = {
      start: { cards: [{ program_product_id: A, number: 'JBJ146', brand: 'TRW', barcode: '5012445834046' }, { program_product_id: 'bad', number: 'X' }], next_after: A },
      [A]: { cards: [{ program_product_id: B, number: 'JBJ146', barcode: '5012445834046' }, { program_product_id: C, number: 'VSB-068', barcode: '0480210139279' }], next_after: null },
    }
    const store = new Map<string, string>()
    const saved: Array<[string, unknown]> = [], crosses: Array<[string, string]> = []
    const deps = {
      list: vi.fn(async (after: string | null) => pages[after ?? 'start']),
      card: async (id: string) => cards[id] ?? null,
      save: async (id: string, patch: { sku?: string; barcode?: string }) => {
        // Штрихкод уже в іншої картки — програма відмовляє; артикул однаково записується.
        if (id === A && patch.barcode) throw new Error('Штрихкод уже в іншої картки')
        saved.push([id, patch])
      },
      keepOldSku: async (id: string, old: string) => { crosses.push([id, old]) },
      read: (name: string) => store.get(name) ?? null,
      write: (name: string, value: string | null) => { if (value == null) store.delete(name); else store.set(name, value) },
      now: () => Date.parse('2026-12-04T10:00:00Z'),
    }
    const result = await importSupplierCardCodes(deps)
    expect(result).toEqual({ checked: 3, skus: 2, barcodes: 1, failed: 1, finished: true, skipped: false })
    expect(saved).toEqual([[A, { sku: 'JBJ146' }], [C, { barcode: '0480210139279' }], [C, { sku: 'VSB-068' }]])
    expect(crosses).toEqual([[A, '78335'], [C, '80090']])
    expect(store.get(CARD_CODES_DONE_KEY)).toBe('2026-12-04T10:00:00.000Z')
    expect(store.has(CARD_CODES_AFTER_KEY)).toBe(false)
    // Тієї ж доби — не ходить; через добу — знову.
    expect((await importSupplierCardCodes(deps)).skipped).toBe(true)
    expect(deps.list).toHaveBeenCalledTimes(2)
    deps.now = () => Date.parse('2026-12-05T10:01:00Z')
    expect((await importSupplierCardCodes(deps)).skipped).toBe(false)
  })

  it('a long list continues from the remembered card next hour', async () => {
    const store = new Map<string, string>()
    const deps = {
      list: vi.fn(async (after: string | null) => ({ cards: [], next_after: after === null ? A : after === A ? B : null })),
      card: async () => null, save: async () => undefined, keepOldSku: async () => undefined,
      read: (name: string) => store.get(name) ?? null,
      write: (name: string, value: string | null) => { if (value == null) store.delete(name); else store.set(name, value) },
      now: () => 0,
    }
    expect((await importSupplierCardCodes(deps, 1)).finished).toBe(false)
    expect(store.get(CARD_CODES_AFTER_KEY)).toBe(A)
    expect((await importSupplierCardCodes(deps, 1)).finished).toBe(false)
    expect((await importSupplierCardCodes(deps, 1)).finished).toBe(true)
    expect(deps.list.mock.calls.map(call => call[0])).toEqual([null, A, B])
  })
})
