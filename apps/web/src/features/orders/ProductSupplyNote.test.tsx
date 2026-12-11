import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProductSupplyNote } from './ProductSupplyNote'
import type { ProductSupply } from './useProductSupply'

const option = { key: 'k', supplier: 'Омегаs', supplier_id: null, warehouse: 'Київs', qty: 5, days: 1, sell: 3400, buy: 2400, brand: 'MANNs' }
const text = (supply: ProductSupply | undefined, showPurchase = false) =>
  renderToStaticMarkup(<ProductSupplyNote supply={supply} showPurchase={showPurchase} />).replace(/<[^>]+>/g, '')

describe('рядок «звідки товар» під позицією', () => {
  it('нічого не знаємо — нічого не малюємо', () => {
    expect(text(undefined)).toBe('')
    expect(text({})).toBe('')
  })

  it('залишок, у кого купували й у кого є зараз; закупка — лише з правом', () => {
    const supply: ProductSupply = {
      card: { name: 'Фільтр s', sku: 'W79s', qty_on_hand: 2 } as never,
      bought: [{ product_id: 'p', supplier_id: 's', supplier_name: 'GPLs', purchase_price: 2500, received_at: '2026-12-01T10:00:00Z' }],
      available: [option],
    }
    const hidden = text(supply)
    expect(hidden).toContain('На складі: 2 шт')
    expect(hidden).toContain('Купували: GPLs')
    expect(hidden).toContain('У постачальників зараз: Омегаs 5 шт')
    expect(hidden).not.toContain('закупка')
    expect(text(supply, true)).toContain('закупка')
  })

  it('чесно каже, коли накладних немає, у постачальників немає або немає звʼязку', () => {
    expect(text({ bought: [], available: [] })).toBe('Купували: накладних на цей товар немає · У постачальників зараз: немає')
    expect(text({ offline: true })).toBe('У постачальників зараз: немає звʼязку — не перевірено')
    expect(text({ card: null })).toContain('товару вже немає в базі')
    expect(text({ available: [option], copyAt: '' })).toContain('копія прайсів')
  })
})
