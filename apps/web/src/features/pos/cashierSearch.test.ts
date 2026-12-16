import { describe, expect, it } from 'vitest'
import { cashierMoney, checkoutMatches, checkoutPages, type SearchOrder } from './cashierSearch'

const payer = { id: 'a', phone: '0670000001', full_name: 'СТО Північ', card_barcode: '20000004', debt_balance: 130000 }
const order: SearchOrder = {
  id: 'o1', order_number: 4, pickup_cell: null, status: 'ordered', customer: payer,
  total_amount: 210050, discount_amount: 10000, total_paid: 120000, prepayment: 30000,
  items: [
    { name: 'Колодки', sku: 'ABC-1', qty: 2, item_status: 'ordered', source_type: 'supplier' },
    { name: 'Стартер', sku: 'DEF', qty: 1, item_status: 'returned', source_type: 'supplier' },
  ],
}
const other = { ...order, customer: null, id: 'o2', order_number: 20000004 }

describe('cashier order search', () => {
  it('matches a pickup cell and keeps exact order number searches separate', () => {
    const packed = {...order,pickup_cell:'К-17'}
    expect(checkoutMatches([packed,other],[],'к-17').found.map(row=>row.order.id)).toEqual([packed.id])
    expect(checkoutMatches([packed,other],[],'№17').found).toEqual([])
  })
  it('keeps kopecks when present in the compact checkout summary', () => {
    expect(cashierMoney(20000)).toBe('200 ₴')
    expect(cashierMoney(20001)).toBe('200,01 ₴')
    expect(cashierMoney(20050)).toBe('200,50 ₴')
  })
  it('matches discounted total, remaining balance and credit without adding them up', () => {
    for (const query of ['2 000,50 грн','800.50','1300 ₴','ПІВНІЧ','+38 (067) 000-00-01','ABC-1','колод','20000004']) {
      const { found, balances } = checkoutMatches([order],[payer],query)
      expect(found).toMatchObject([{ order, due: 80050, total: 200050, debt: 130000 }])
      expect(balances).toEqual([])
    }
    for (const query of ['2100.50','2100','DEF','Стартер']) expect(checkoutMatches([order],[],query).found).toEqual([])
  })
  it('prefers exact cards but respects an explicit order number and scanned customer identity', () => {
    const rows = [other, order]
    expect(checkoutMatches(rows, [], '20000004').found.map(r => r.order)).toEqual([order])
    expect(checkoutMatches(rows, [], 'ORD-20000004').found.map(r => r.order)).toEqual([other])
    expect(checkoutMatches(rows, [], 'other', 'a').found.map(r => r.order)).toEqual([order])
    expect(checkoutMatches([other], [payer], '20000004')).toEqual({ found: [], balances: [payer] })
  })
  it('prioritises collectible orders and leaves paid ones visible', () => {
    const ready = { ...order, id: 'ready', status: 'ready', items: [{ ...order.items[0], item_status: 'arrived', product_id: 'p1' }] }
    const paid = { ...order, id: 'paid', total_paid: 200050 }
    expect(checkoutMatches([paid, order, ready], [], '').found.map(r => r.order.id)).toEqual(['ready','o1','paid'])
  })
  it('finds СТО as a label without matching unrelated names', () => {
    const individual = { ...other, customer: { ...payer, id: 'b', full_name: 'Тестовий' } }
    expect(checkoutMatches([individual,order], [], 'сто').found.map(r => r.order)).toEqual([order])
  })
  it('reads beyond 200, deduplicates and detects an outdated till ignoring offset', async () => {
    const rows = Array.from({length: 421}, (_,i) => ({id: String(i)}))
    rows[200] = rows[199]
    const all = await checkoutPages(async ({offset,limit}) => rows.slice(offset, offset+limit), () => true)
    expect(all).toHaveLength(420)
    expect(all[419].id).toBe('420')
    await expect(checkoutPages(async () => rows.slice(0,200), () => true)).rejects.toThrow('оновіть')
  })
})
