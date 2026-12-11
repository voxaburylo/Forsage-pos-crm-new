import { vehicleInfoForCopiedItems } from './orderCars'
import type { CreateOrderItemPayload, CreateOrderPayload, CustomerOrder } from './orderApi'

/**
 * Позиції й авто замовлення-обміну (10.12.2026, огляд після пакета 191).
 *
 * Було: обмін брав авто замовлення разом зі старими номерами позицій, а позиції створювались із новими номерами — і в
 * замовленні на кілька авто всі позиції обміну ставали під «Авто 1», а «Авто 2» лишалось порожнім. Тепер кожна позиція
 * обміну отримує свій номер одразу, а авто — номери саме цих позицій. Позиція на заміну (повернення на касі) стає при
 * тому авто, де в замовленні був той самий товар; не знайшли — при першому авто.
 */
export function exchangeOrderParts(sourceOrder: Pick<CustomerOrder, 'items' | 'vehicle_info'>, replacementItems?: CreateOrderItemPayload[],
  newId: () => string = () => crypto.randomUUID()): Pick<CreateOrderPayload, 'items' | 'vehicle_info'> {
  const source = (sourceOrder.items ?? []).filter(item => item.item_status !== 'canceled')
  // 11.12.2026: той самий товар під двома авто — друга заміна стає при другому авто (раніше обидві брали перший
  // збіг і йшли під одне авто). Замін більше, ніж рядків із цим товаром, — зайві стають при останньому збігу.
  const taken = new Set<string>()
  const sourceFor = (productId: string) => {
    const same = source.filter(row => row.product_id === productId)
    const match = same.find(row => !taken.has(row.id)) ?? same[same.length - 1]
    if (match) taken.add(match.id)
    return match?.id
  }
  const base: Array<{ item: CreateOrderItemPayload; from: string | undefined }> = replacementItems
    ? replacementItems.map(item => ({ item, from: item.product_id ? sourceFor(item.product_id) : undefined }))
    : source.map(item => ({
        from: item.id,
        item: {
          name: item.name,
          sku: item.sku,
          product_id: item.product_id,
          supplier_id: item.supplier_id,
          source_type: item.source_type,
          item_type: item.item_type,
          buy_price: item.buy_price,
          sell_price: item.sell_price,
          qty: item.qty,
          expected_date: item.expected_date,
        },
      }))
  const copies: Array<[string, string]> = []
  const items = base.map(({ item, from }) => {
    const id = newId()
    if (from) copies.push([from, id])
    return { ...item, id }
  })
  return { items, vehicle_info: (vehicleInfoForCopiedItems(sourceOrder.vehicle_info, copies) ?? sourceOrder.vehicle_info ?? null) as CreateOrderPayload['vehicle_info'] }
}
