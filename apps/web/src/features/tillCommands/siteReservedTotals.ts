/**
 * 27.11.2026: після створення замовлення сайту каса віддає серверу бронь його товарів — скільки кожного товару зараз
 * заброньовано всіма замовленнями разом (`qty_reserved` каси). Сервер передає це на сайт (`products.reserved.set`)
 * перед `orders.mark_synced`. Лише читання карток.
 */
export async function siteReservedTotals(
  productIds: ReadonlyArray<string | null | undefined>,
  read: (id: string) => Promise<{ qty_reserved?: number | null } | null>,
): Promise<Array<{ program_product_id: string; qty: number }>> {
  const unique = [...new Set(productIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
  const totals: Array<{ program_product_id: string; qty: number }> = []
  for (const id of unique) {
    const card = await read(id).catch(() => null)
    if (!card) continue
    totals.push({ program_product_id: id, qty: Math.max(0, Number(card.qty_reserved) || 0) })
  }
  return totals
}
