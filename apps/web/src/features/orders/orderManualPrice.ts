/** Ручним є також вибір конкретної націнки. Після запису ціна вже погоджена з клієнтом. */
export function manualOrderPrice(value: string) {
  return { sell_price: value, sell_auto: false, sell_manual: true }
}

/** У межах тієї ж позиції міняється деталь, але погоджену вручну ціну клієнта лишаємо. */
export function agreedOrderPrice(row: { sell_price?: string; sell_manual?: boolean }) {
  return row.sell_manual && row.sell_price !== undefined ? manualOrderPrice(row.sell_price) : {}
}

export function markedUpPrice(buy: number, percent: number, rounding: { enabled: boolean; step: number; dir: 'up' | 'down' | 'nearest' }) {
  const cost = Math.round(buy * 100)
  let price = Math.round(cost * (1 + percent / 100))
  if (rounding.enabled) {
    const step = Math.max(1, rounding.step)
    const round = rounding.dir === 'up' ? Math.ceil : rounding.dir === 'down' ? Math.floor : Math.round
    price = round(price / step) * step
  }
  return manualOrderPrice(String(Math.max(cost, price) / 100))
}
