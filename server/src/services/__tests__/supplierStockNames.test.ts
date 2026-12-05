import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { namedStock } from '../supplierStockNames.js'

// 05.12.2026 (пакет 167): у бланку замовлення склади Автотехнікса стояли кодами й двічі — «КИЕВ1» і «Київ1».
describe('supplier warehouses are shown by their names, the same warehouse once', () => {
  const book = new Map([
    ['КИЕВ1', { name: 'Київ1', city: 'Київ', days_to_ship: 2, is_active: true }],
    ['Київ1', { name: 'Київ1', city: 'Київ', days_to_ship: 1, is_active: true }],
    ['ЦЕНТР', { name: 'Київ_П', city: 'Київ', days_to_ship: 2, is_active: true }],
    ['ДНЕПР1', { name: 'ДНП1 s', city: 'ДНП', days_to_ship: 2, is_active: false }],
    ['ХРК', { name: '', city: 'ХРК', days_to_ship: null, is_active: true }],
  ])
  const lookup = (code: string) => book.get(code)

  it('two codes of one warehouse become one line: the quantity is summed, the term is the shortest', () => {
    expect(namedStock([{ w: 'КИЕВ1', q: 4 }, { w: 'Київ1', q: 3 }, { w: 'ЦЕНТР', q: 9 }], lookup)).toEqual([
      { warehouse: 'Київ1', city: 'Київ', qty: 7, days_to_ship: 1, active: true },
      { warehouse: 'Київ_П', city: 'Київ', qty: 9, days_to_ship: 2, active: true },
    ])
  })

  it('a switched-off warehouse is dropped; an unknown code or an empty name stays as the code', () => {
    expect(namedStock([{ w: 'ДНЕПР1', q: 5 }, { w: 'ХРК', q: 2 }, { w: 'НОВИЙ s', q: 1 }, { w: '', q: 8 }], lookup).map(line => [line.warehouse, line.qty])).toEqual([['ХРК', 2], ['НОВИЙ s', 1]])
    expect(namedStock(null, lookup)).toEqual([])
  })

  it('wiring: the search by number uses it', () => {
    expect(readFileSync(new URL('../supplierApiService.ts', import.meta.url), 'utf8')).toContain("namedStock(row.stock, code => byKey.get(row.connection_id + '|' + code)")
  })
})
