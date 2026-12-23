import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import type { OrderLine } from './OrderLineRow'
import { linesWithRefillCard, clearedLinePatch } from './orderLineRefill'
import { linesWithAnalogCard } from './orderLineAnalogs'
import { autoSourceOption, lineSourceOptions, lineWithOurCard, sourceHint, currentSourceKey } from './orderLineSources'
import { replaceOrderProduct } from './orderUx'
import { resolveArticle } from './orderArticleLookup'
import { orderItemPreview } from './orderConvenience'
import { mixedOrderProgress } from './orderStage'
import { partTitle, supplierOfferFields } from './orderAvailabilityModel'

const card = { id: 'w79', name: 'Фільтр MANN W79', sku: 'W79', qty_on_hand: 10, qty_available: 10, retail_price: 36500, purchase_price: 19000 } as Product
const line: OrderLine = { name: 'Фільтр MANN', sku: 'W79', supplier_id: '', product_id: null, qty: '3', sell_price: '365', car_key: 'vw' }
const twin: OrderLine = { ...line, product_id: card.id, qty: '1', source_type: 'warehouse' }
const offer = (supplier: string, qty: number, brand = 'MANN', price = 31000): SupplierOffer => ({
  name: 'Фільтр W79', brand, number: 'W79', external_id: supplier, supplier_id: supplier, supplier,
  retail_price: price, total_qty: qty, image_url: null, product_id: null,
  stock: [{ warehouse: '1', city: null, qty, days_to_ship: null }],
})

describe('order manager: part identity, quantity and price', () => {
  for (const [label, change] of [
    ['analog', (rows: OrderLine[]) => linesWithAnalogCard(rows, 0, card, 'W79')],
    ['source', (rows: OrderLine[]) => lineWithOurCard(rows, 0, card)],
    ['article', (rows: OrderLine[]) => linesWithRefillCard(rows, 0, card, 'W79')],
  ] as const) {
    it(label + ' only combines one compatible line on the same car', () => {
      const other = { ...twin, car_key: 'reno' }
      expect(change([line, other]).map(item => item.qty)).toEqual(['3', '1'])
      expect(change([line, other, twin, twin]).map(item => item.qty)).toEqual(['1', '4', '1'])
      expect(change([line, twin])[0].car_key).toBe('vw')
    })
    it(label + ' respects an agreed price, a discount, a saved row and a locked row', () => {
      for (const patch of [{ sell_price: '330' }, { discount_input: '0' }, { item_status: 'canceled' as const }]) {
        expect(change([line, { ...twin, ...patch }])).toHaveLength(2)
      }
      expect(change([{ ...line, id: 'persisted' }, twin])).toHaveLength(2)
    })
  }
  it('clears photo, discount and supplier hint without clearing quantity', () => {
    const old = { ...line, photo_data_url: 'old', discount_input: '15', supplier_hint: 'old' }
    expect({ ...old, ...clearedLinePatch() }).toMatchObject({ photo_data_url: '', supplier_hint: '', discount_input: '', qty: '3' })
    expect(replaceOrderProduct(old, card)).toMatchObject({ photo_data_url: '', supplier_hint: '', sell_price: '365', qty: '3' })
  })
  it('never accepts a different maker when the requested maker is absent', async () => {
    expect(lineSourceOptions(line, [offer('wrong', 4, 'BOSCH')])).toEqual([])
    const deps = { searchOurs: async () => [card], searchOffers: async () => [offer('x', 3)] }
    expect(await resolveArticle('BOSCH W79', deps)).toMatchObject({ kind: 'none' })
    expect(await resolveArticle('BOSCH W79', { ...deps, searchOffers: async () => [offer('x', 3, 'BOSCH')] }))
      .toMatchObject({ kind: 'offer', pick: { offer: { brand: 'BOSCH' } } })
  })
  it('uses one warehouse with enough units, not the cheapest partial delivery', async () => {
    const few = offer('cheap', 1), enough = offer('full', 3, 'MANN', 33000)
    const deps = { searchOurs: async () => [], searchOffers: async () => [few, enough] }
    expect(await resolveArticle('W79', deps, 3)).toMatchObject({ kind: 'offer', pick: { offer: enough } })
    expect(await resolveArticle('W79', deps, 5)).toMatchObject({ kind: 'none', insufficient: true })
    const options = lineSourceOptions(line, [few, enough])
    expect(autoSourceOption({ ...line, source_type: 'supplier' }, options, 'supplier')?.supplier).toBe('full')
    expect(autoSourceOption({ ...line, source_type: 'supplier', qty: '5' }, options, 'supplier')).toBeNull()
    expect(sourceHint(options[1].key, options, 0, 3)).toContain('1 з 3')
  })
  it('does not repeat brand or article, keeps unlinked supplier and trusts a linked ID over an old note', () => {
    expect(partTitle('Сайлентблок ZZ-900', 'TESTBRAND', 'ZZ-900')).toBe('Сайлентблок ZZ-900 TESTBRAND')
    expect(partTitle('MANN W790', 'MANN', 'W79')).toBe('MANN W790 W79')
    const free = { ...offer('GPL', 5), supplier_id: null }
    expect(supplierOfferFields({ offer: free, warehouse: free.stock[0] })).toMatchObject({ name: 'Фільтр W79 MANN (GPL)', supplier_hint: 'GPL' })
    const options = lineSourceOptions(line, [free, offer('other', 5)])
    expect(currentSourceKey({ supplier_id: 'other', source_type: 'supplier', name: 'Old (GPL)' }, options)).toContain('other')
  })
  it('shows open parts first but honors a search for a canceled part', () => {
    const items = [{ name: 'old', item_status: 'canceled' }, { name: 'active' }, { name: 'next' }, { name: 'last' }]
    expect(orderItemPreview(items, '').items.map(i => i.name)).toEqual(['active', 'next', 'last'])
    expect(orderItemPreview(items, 'old').items[0].name).toBe('old')
  })
  it('distinguishes reserved from picked, omitting canceled parts and services', () => {
    const items = [{ source_type: 'warehouse', item_status: 'pending' }, { source_type: 'warehouse', item_status: 'arrived' },
      { source_type: 'supplier', item_status: 'arrived' }, { source_type: 'supplier', item_status: 'canceled' },
      { source_type: 'warehouse', item_type: 'service' }]
    expect(mixedOrderProgress({ status: 'new', items })).toBe('Зібрано зі складу 1/2 · Приїхало від постачальників 1/1')
  })
})
