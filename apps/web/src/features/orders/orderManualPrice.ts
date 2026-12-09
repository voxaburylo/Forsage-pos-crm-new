/** Ручним є також вибір конкретної націнки. Після запису ціна вже погоджена з клієнтом. */
export function manualOrderPrice(value: string) {
  return { sell_price: value, sell_auto: false, sell_manual: true }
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
