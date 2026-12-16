import type { CustomerOrderItem } from './orderApi'
import type { OrderLine } from './OrderLineRow'

// У старих замовленнях немає ознаки походження ціни. Збережені суми
// вважаємо погодженими, як при повторному відкритті ціни продажу.
export function savedOrderLine(item: CustomerOrderItem): OrderLine {
  return {
    id: item.id,
    name: item.name,
    sku: item.sku ?? '',
    qty: item.qty.toString(),
    sell_price: (item.sell_price / 100).toString(),
    core_deposit_amount: item.core_deposit_amount,
    sell_manual: item.sell_price > 0,
    supplier_id: item.supplier_id ?? '',
    expected_date: item.expected_date ? item.expected_date.split('T')[0] : '',
    product_id: item.product_id ?? null,
    item_type: item.item_type ?? 'product',
    item_status: item.item_status,
    buy_price: item.buy_price ? (item.buy_price / 100).toString() : '0',
    buy_manual: item.buy_price > 0,
    source_type: item.source_type ?? (item.product_id ? 'warehouse' : 'supplier'),
  }
}
