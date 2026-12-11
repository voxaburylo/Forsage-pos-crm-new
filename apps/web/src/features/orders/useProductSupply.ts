import { useEffect, useMemo, useState } from 'react'
import { desktopBridge } from '@/lib/desktopBridge'
import { productApi } from '@/features/products/productApi'
import type { Product } from '@/types/product'
import type { LineSourceOption } from './orderLineSources'
import { BOUGHT_MAX_PRODUCTS, SUPPLY_MAX_PRODUCTS, availableNow, boughtByProduct, supplyItems, supplyNumber, type BoughtRow, type SupplyItem } from './productSupply'
import { offersCopyAt, searchSupplierOffers } from './supplierOfferSearch'

/** Що відомо про товар позиції. Поля з'являються в міру відповідей; чого не вдалося прочитати — просто немає. */
export interface ProductSupply {
  /** Картка товару (лише коли просили withCard): залишок і артикул. null — картки вже немає. */
  card?: Product | null
  bought?: BoughtRow[]
  /** undefined — ще питаємо або питати нема за чим; масив — відповідь постачальників. */
  available?: LineSourceOption[]
  /** Відповідь із копії прайсів на головному ПК (немає інтернету): час звірки. */
  copyAt?: string | null
  /** Постачальники не відповіли (немає зв'язку). */
  offline?: boolean
}

interface Options {
  /** Читати картку товару: потрібно, коли в позиції немає артикула (замовлення сайту) або треба показати залишок. */
  withCard?: boolean
  /** Питати постачальників, у кого товар є зараз. */
  withAvailable?: boolean
  /** Читати з бази каси, у кого купували. */
  withBought?: boolean
}

/**
 * Звідки товар для позицій замовлення (11.12.2026). «Купували» — один запит на всі товари до бази каси;
 * «Зараз є» — по запиту на номер, не більше SUPPLY_MAX_PRODUCTS товарів. Нічого не змінює.
 */
export function useProductSupply(items: ReadonlyArray<{ product_id?: string | null; name?: string | null; sku?: string | null }>, options: Options = {}): Map<string, ProductSupply> {
  const { withCard = false, withAvailable = true, withBought = true } = options
  // Постачальників питаємо про небагато товарів; «купували» — це один запит до бази каси, тому більше.
  const wanted = useMemo(() => supplyItems(items, withAvailable || withCard ? SUPPLY_MAX_PRODUCTS : BOUGHT_MAX_PRODUCTS), [items, withAvailable, withCard])
  const signature = wanted.map(item => item.product_id + '|' + (item.sku ?? '')).join(',')
  const [state, setState] = useState<Map<string, ProductSupply>>(new Map())

  useEffect(() => {
    let alive = true
    setState(new Map())
    if (!wanted.length) return
    const patch = (id: string, part: ProductSupply) => {
      if (alive) setState(current => new Map(current).set(id, { ...current.get(id), ...part }))
    }

    const readBought = withBought ? desktopBridge()?.purchases?.productSuppliers : undefined
    if (readBought) {
      void readBought(wanted.map(item => item.product_id)).then(rows => {
        const grouped = boughtByProduct(Array.isArray(rows) ? rows : [])
        for (const item of wanted) patch(item.product_id, { bought: grouped.get(item.product_id) ?? [] })
      }).catch(() => undefined)
    }

    const askSuppliers = async (item: SupplyItem) => {
      if (!withAvailable || !supplyNumber(item.sku)) return
      try {
        const answer = await searchSupplierOffers(supplyNumber(item.sku))
        patch(item.product_id, { available: availableNow(item, answer.offers), copyAt: offersCopyAt(answer.offers) })
      } catch { patch(item.product_id, { offline: true }) }
    }

    for (const item of wanted) {
      if (!withCard) { void askSuppliers(item); continue }
      void productApi.get(item.product_id).then(response => {
        const card = response.data
        patch(item.product_id, { card })
        return askSuppliers({ ...item, name: card.name || item.name, sku: card.sku })
      }).catch(() => patch(item.product_id, { card: null }))
    }
    return () => { alive = false }
    // Підпис — це перелік товарів: перемальовування з тим самим замовленням нічого не перечитує.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, withCard, withAvailable, withBought])

  return state
}
