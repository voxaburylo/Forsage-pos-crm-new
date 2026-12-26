import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Product } from '@/types/product'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({ api: { get } }))
import { barcodePrice, barcodeRow, findBarcodeItem, ownCardFor, similarCard, withBarcodePrice } from './invoiceBarcodeFill'
import { makeDraftItem } from './invoiceFormModel'

const article = (extra: object = {}) => ({ number: '218.580', number_code: '218580', brand: 'ELRING', name: 'Кільце гумове', supplier: 'Автотехнікс', ...extra })
const card = (extra: object) => ({ id: 'c', name: '', sku: '', brand: null, qty_on_hand: 0, qty_reserved: 0, ...extra }) as unknown as Product

// 26.12.2026 (власник: «скануємо, і в Autotechnics є штрих-код — назву і ціну підтягує»).
describe('receiving by a factory barcode', () => {
  beforeEach(() => get.mockReset())
  it('takes the item from Autotechnics only and never guesses between several', async () => {
    get.mockResolvedValueOnce({ data: { barcode: '1', articles: [article({ supplier: 'Омега', number: 'X' }), article()], product_ids: ['p'] } })
    expect(await findBarcodeItem('4041248999844')).toMatchObject({ kind: 'one', article: { number: '218.580' }, productIds: ['p'] })
    get.mockResolvedValueOnce({ data: { barcode: '1', articles: [article({ supplier: 'Омега' })], product_ids: [] } })
    expect(await findBarcodeItem('4041248999851')).toEqual({ kind: 'none' })
    get.mockResolvedValueOnce({ data: { barcode: '1', articles: [article(), article({ number: 'R1' })], product_ids: [] } })
    expect(await findBarcodeItem('4041248999868')).toEqual({ kind: 'many', numbers: ['218.580', 'R1'] })
    expect(await findBarcodeItem('W 79 s')).toEqual({ kind: 'none' })
    expect(get).toHaveBeenCalledTimes(3)
  })
  it('names the row «name + maker + article» without repeating what is already there', () => {
    expect(barcodeRow(article())).toEqual({ product_name: 'Кільце гумове ELRING 218.580', sku: '218.580' })
    expect(barcodeRow(article({ name: 'Фільтр масляний Mann W 79s', brand: 'MANN', number: 'W79s' })).product_name).toBe('Фільтр масляний Mann W 79s')
    expect(barcodeRow(article({ brand: null })).product_name).toBe('Кільце гумове 218.580')
  })
  it('finds our own card by the same number and maker, not by the number of another maker', () => {
    expect(ownCardFor(article(), [card({ id: 'ours', name: 'Кільце ELRING 218580', sku: '218.580' })])?.id).toBe('ours')
    expect(ownCardFor(article(), [card({ name: 'Прокладка CORTECO 218.580', sku: '218.580' })])).toBeNull()
    expect(ownCardFor(article({ number: '802 462', brand: 'SACHS' }), [card({ id: 'glued', name: 'Опора Sachs 802 462', sku: '77001' })])?.id).toBe('glued')
    // Код виробника з накладної Автотехнікса: AJ — AJUSA, і не ELRING.
    const coded = card({ id: 'coded', name: 'Прокладка двигуна гумова кратність 10 AJ 24018400', sku: 'AJ 24018400' })
    expect(ownCardFor(article({ number: '24018400', brand: 'AJUSA' }), [coded])?.id).toBe('coded')
    expect(ownCardFor(article({ number: '24018400', brand: 'ELRING' }), [coded])).toBeNull()
    expect(ownCardFor(article({ number: 'W67', brand: 'MANN' }), [card({ name: 'Фільтр MANN W67/1', sku: '77002' })])).toBeNull()
    expect(ownCardFor(article({ number: 'W67s', brand: null }), [card({ name: 'Фільтр W67s', sku: 'W67s' })])).toBeNull()
  })
  it('warns about a card with the same number and no maker, but not about a bare digit code', () => {
    const ours = card({ id: 'bmw', name: 'Фільтр масляний BMW HU816X', sku: '77807' })
    expect(ownCardFor(article({ number: 'HU816X', brand: 'MANN' }), [ours])).toBeNull()
    expect(similarCard({ number: 'HU816X' }, [ours])?.id).toBe('bmw')
    expect(similarCard({ number: '77807' }, [ours])).toBeNull()
    expect(similarCard({ number: 'HU816' }, [ours])).toBeNull()
  })
  it('reads the price; a hidden or missing purchase price gives nothing', async () => {
    get.mockResolvedValueOnce({ data: { offers: [{ purchase_price: 15920, retail_price: 22000 }] } })
    expect(await barcodePrice('4041248999844')).toEqual({ purchase: 15920, retail: 22000 })
    get.mockResolvedValueOnce({ data: { offers: [{ purchase_price: 15920, retail_price: 100 }] } })
    expect(await barcodePrice('4041248999844')).toEqual({ purchase: 15920, retail: 0 })
    get.mockResolvedValueOnce({ data: { offers: [{ retail_price: 22000 }] } })
    expect(await barcodePrice('4041248999844')).toBeNull()
    get.mockRejectedValueOnce(new Error('offline'))
    expect(await barcodePrice('4041248999844')).toBeNull()
  })
  it('puts the price only where nobody has typed one', () => {
    const price = { purchase: 15920, retail: 22000 }
    const row = makeDraftItem({ barcode: '1', qty: 2 })
    expect(withBarcodePrice(row, '1', price)).toMatchObject({ purchase_price: 15920, retail_price: 22000, total: 31840 })
    expect(withBarcodePrice({ ...row, retail_price: 30000 }, '1', price).retail_price).toBe(30000)
    for (const kept of [{ ...row, purchase_price: 14000 }, { ...row, product_id: 'p' }, { ...row, barcode: '2' }]) expect(withBarcodePrice(kept, '1', price)).toBe(kept)
  })
})
