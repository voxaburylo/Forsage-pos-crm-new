const UNIT_LIMIT = 1_000_000_000

export function unsafeUnitPrice(kopecks: number) {
  return !Number.isFinite(kopecks) || kopecks >= UNIT_LIMIT
}
export function invoicePriceProblem(item: { purchase_price: number; retail_price: number }) {
  const purchase = unsafeUnitPrice(item.purchase_price)
  if (!purchase && !unsafeUnitPrice(item.retail_price)) return null
  const price = purchase ? item.purchase_price : item.retail_price
  const label = purchase ? 'Закупка' : 'Продаж'
  return {
    field: purchase ? 'purchase' as const : 'retail' as const,
    message: label + ' за одиницю ' + (price / 100).toLocaleString('uk-UA') + ' грн. Схоже на штрихкод. Введіть ціну в гривнях.',
  }
}

// The database already rolled back. Retry the same operation only for this specific match.
export async function withReceivingReview<T>(send: (confirmation?: string) => Promise<T>): Promise<T> {
  try { return await send() }
  catch (error) {
    const message = error instanceof Error ? error.message : ''
    const match = /RECEIVING_REPEAT:([a-f0-9]{64}):([\s\S]+)/.exec(message)
    if (!match) throw error
    if (!window.confirm(match[2])) throw new Error('Накладну не проведено. Звірте попереднє постачання. Залишки та оплата без змін.')
    try { return await send(match[1]) }
    catch (retry) {
      if (retry instanceof Error && retry.message.includes('RECEIVING_REPEAT:'))
        throw new Error('Перелік схожих накладних змінився. Перевірте ще раз перед проведенням.')
      throw retry
    }
  }
}
