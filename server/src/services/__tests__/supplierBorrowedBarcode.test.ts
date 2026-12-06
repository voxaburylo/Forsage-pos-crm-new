import { describe, expect, it, vi } from 'vitest'
vi.mock('../../db/pg.js', () => ({ pool: { query: vi.fn() } }))
import { borrowedBarcodes, nameNumber, numberKeys } from '../supplierBorrowedBarcode.js'

describe('barcode from another supplier for the same part (owner, 06.12.2026)', () => {
  it('GPL code in front of the maker number is dropped, short remainders are not', () => {
    expect(numberKeys('TVL834440')).toEqual(['TVL834440', 'VL834440', 'L834440', '834440'])
    expect(numberKeys('T0250202001')).toEqual(['T0250202001', '0250202001'])
    expect(numberKeys('TAF156')).toEqual(['TAF156', 'AF156']) // у ALPHA FILTER справжній номер — AF156
    expect(numberKeys('T1234')).toEqual(['T1234'])
    expect(numberKeys('680895')).toEqual(['680895'])
  })

  it('maker number from the brackets at the end of a GPL name', () => {
    expect(nameNumber('Опора кульова RUVILLE (915372)')).toBe('915372')
    expect(nameNumber('Свічки запалювання BOSCH (0 250 202 001)')).toBe('0250202001')
    expect(nameNumber('Гальмівні колодки (12)')).toBe('')
    expect(nameNumber('Ремінь (без номера)')).toBe('')
    expect(numberKeys('BO0059', 'Глушник BOSAL (BS-123456)')).toEqual(['BO0059', 'O0059', 'BS123456'])
  })

  it('takes the barcode of the same maker from another supplier, exact number first', async () => {
    const rows = [
      { connection_id: 'auto', number_code: '834440', brand: 'VALEO', barcode: '3276428344408', supplier: 'Автотехнікс' },
      { connection_id: 'auto', number_code: '915372', brand: 'SKF', barcode: '1111111111111', supplier: 'Автотехнікс' },
      { connection_id: 'omega', number_code: 'T915372', brand: 'RUVILLE', barcode: '4011111111111', supplier: 'Омега' },
      { connection_id: 'auto', number_code: '915372', brand: 'RUVILLE', barcode: '4022222222222', supplier: 'Автотехнікс' },
    ]
    const found = await borrowedBarcodes('t', [
      { key: 'gpl:1', connection_id: 'gpl', number_code: 'TVL834440', brand: 'VALEO' },
      { key: 'gpl:2', connection_id: 'gpl', number_code: 'T915372', brand: 'RUVILLE' },
      { key: 'gpl:3', connection_id: 'gpl', number_code: 'T915372', brand: 'BOSCH' },
    ], async () => ({ rows }))
    expect(found.get('gpl:1')).toEqual({ barcode: '3276428344408', supplier: 'Автотехнікс' })
    expect(found.get('gpl:2')).toEqual({ barcode: '4011111111111', supplier: 'Омега' })
    expect(found.has('gpl:3')).toBe(false)
  })

  it('never borrows from the same supplier and does not query without data', async () => {
    let asked = 0
    const none = await borrowedBarcodes('t', [{ key: 'k', connection_id: 'x', number_code: '', brand: 'VALEO' }], async () => { asked++; return { rows: [] } })
    expect(none.size).toBe(0); expect(asked).toBe(0)
    const same = await borrowedBarcodes('t', [{ key: 'k', connection_id: 'auto', number_code: '834440', brand: 'VALEO' }],
      async () => ({ rows: [{ connection_id: 'auto', number_code: '834440', brand: 'VALEO', barcode: '1', supplier: 'A' }] }))
    expect(same.size).toBe(0)
  })
})
