import { useMemo } from 'react'
import { useProductSupply, type ProductSupply } from './useProductSupply'

interface OrderLike { status: string; items: ReadonlyArray<{ product_id?: string | null; name: string; sku?: string | null; item_status: string }> }

const CLOSED_ORDER = new Set(['completed', 'canceled', 'archived'])
/** Позиція ще чекає товар: лише для таких питаємо постачальників, у кого він є зараз. */
const WAITING_ITEM = new Set(['pending', 'ordered'])

/** Позиції замовлення, для яких питаємо постачальників: товар каталогу, ще не приїхав, замовлення не закрите. */
export function orderItemsToAsk(order: OrderLike | null): OrderLike['items'] {
  if (!order || CLOSED_ORDER.has(order.status)) return []
  return order.items.filter(item => item.product_id && WAITING_ITEM.has(item.item_status))
}

/**
 * Звідки товар для позицій картки замовлення (11.12.2026). «Купували» — для всіх товарів каталогу (один запит до бази
 * каси); «у постачальників зараз» — лише для позицій, які ще чекають товар: виданому й привезеному це вже не потрібно.
 */
export function useOrderItemSupply(order: OrderLike | null): Map<string, ProductSupply> {
  const all = useMemo(() => order?.items ?? [], [order])
  const waiting = useMemo(() => orderItemsToAsk(order), [order])
  const bought = useProductSupply(all, { withAvailable: false })
  const available = useProductSupply(waiting, { withBought: false })
  return useMemo(() => {
    const merged = new Map(bought)
    for (const [id, part] of available) merged.set(id, { ...merged.get(id), ...part })
    return merged
  }, [bought, available])
}
