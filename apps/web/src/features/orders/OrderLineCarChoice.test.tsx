import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OrderLineCarChoice, orderLineCarLabel, OrderLineCarSelect, type OrderLineCarOption } from './OrderLineCarChoice'

// 10.12.2026, огляд після пакета 191: позицію, додану не до того авто, можна було лише видалити й додати знову.
const options: OrderLineCarOption[] = [
  { key: null, number: 1, title: 'Renault Megane 2012' },
  { key: 'car-2', number: 2, title: 'Volkswagen Golf Variant 1.6 TDI 2015' },
]
const render = (value?: string, list: OrderLineCarOption[] | null = options) => renderToStaticMarkup(
  <OrderLineCarChoice.Provider value={list}><OrderLineCarSelect value={value} index={2} onChange={() => undefined} /></OrderLineCarChoice.Provider>)

describe('moving an order line to another car', () => {
  it('the label names the car; a long title is cut so the list does not widen the row', () => {
    expect(orderLineCarLabel(options[0])).toBe('Авто 1: Renault Megane 2012')
    expect(orderLineCarLabel(options[1])).toBe('Авто 2: Volkswagen Golf Varia…')
    expect(orderLineCarLabel({ key: 'car-3', number: 3, title: ' ' })).toBe('Авто 3')
  })

  it('the choice is shown only when the order has several cars; the line car is selected', () => {
    // Без списку авто (звичайний бланк на одне авто) — нічого.
    expect(renderToStaticMarkup(<OrderLineCarSelect index={0} onChange={() => undefined} />)).toBe('')
    expect(render(undefined, null)).toBe('')
    expect(render(undefined, [options[0]])).toBe('')
    const html = render('car-2')
    expect(html).toContain('aria-label="Авто позиції 3"')
    expect(html).toContain('data-order-line-car')
    expect(html).toContain('<option value="">Авто 1: Renault Megane 2012</option>')
    expect(html).toMatch(/<option value="car-2" selected="">Авто 2: /)
    // Невідоме авто (прибрали) — показуємо перше.
    expect(render('car-9')).toMatch(/<option value="" selected="">Авто 1/)
  })

  it('wiring: the form gives the list of cars, the line row patches car_key only', () => {
    const sections = readFileSync(new URL('./OrderCarSections.tsx', import.meta.url), 'utf8')
    const row = readFileSync(new URL('./OrderLineRow.tsx', import.meta.url), 'utf8')
    expect(sections).toContain('<OrderLineCarChoice.Provider value={carChoice}>')
    expect(row).toContain('<OrderLineCarSelect value={row.car_key} index={index} onChange={key => onPatch({ car_key: key })} />')
  })
})
