import { describe, expect, it } from 'vitest'
import { orderLinePrice, validDiscount } from './orderLineDiscount'
import { customerDiscountPct } from '../customers/customerDiscount'

const row = { name: 'Фільтр', sku: '', qty: '2', buy_price: '80', sell_price: '150', supplier_id: '', expected_date: '', product_id: null, core_deposit_amount: 5000 }

describe('net order prices', () => {
  it('uses the customer tier once, leaving collateral and the editable price untouched', () => {
    const priced = orderLinePrice(row, customerDiscountPct({ discount_pct: 20, price_tier: { discount_pct: 10 } }))
    expect(priced).toMatchObject({ sell_price: '135', core_deposit_amount: 5000 })
    expect(row.sell_price).toBe('150')
    expect(orderLinePrice({ ...priced, id: 'saved' }, 10).sell_price).toBe('135')
    expect(orderLinePrice(row, customerDiscountPct({ loyalty_mode: 'cashback', discount_pct: 10 }))).toBe(row)
  })
  it('replaces the card percentage, honors zero and never crosses purchase price', () => {
    expect(orderLinePrice({ ...row, discount_input: '20,00' }, 10).sell_price).toBe('120')
    expect(orderLinePrice({ ...row, discount_input: '0' }, 10).sell_price).toBe('150')
    expect(orderLinePrice({ ...row, discount_input: '90', buy_price: '83' }, 10).sell_price).toBe('85')
    expect(orderLinePrice({ ...row, discount_input: '100', buy_price: '83' }, 10).sell_price).toBe('83')
    expect(orderLinePrice({ ...row, discount_input: '100', buy_price: '0' }, 0).sell_price).toBe('150')
    expect(orderLinePrice({ ...row, discount_input: '20' }, undefined).sell_price).toBe('150')
    for (const invalid of ['abc', '101', '-1', '5.234', '1e1']) expect(validDiscount(invalid)).toBe(false)
  })
})
