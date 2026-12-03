import type { Product } from '@/types/product'
import type { LineItem } from './invoiceFormModel'

/**
 * 03.12.2026 (слово власника: «то товар є в базі під іншим артикулом, то по цьому штрихкоду інший товар — це можуть бути
 * старі помилки зі старої бази, але хотілося б вводити в приходній накладній ці зміни й зберігати відредаговану картку,
 * а не ловити постійно червоні попередження»).
 *
 * Каса відмовляє рядку, коли його артикул чи штрихкод тримає ІНША жива картка (receivingCommit.ts). Тут — які саме
 * картки, щоб у червоній плашці рядка були кнопки: відкрити таку картку, забрати в неї штрихкод, або прийняти товар у неї.
 */
export function isOtherCardProblem(message: string): boolean {
  return /належить іншому товару|належать різним карткам/i.test(message)
}

export interface RowConflictCard {
  product: Product
  /** Картка тримає артикул рядка. */
  bySku: boolean
  /** Картка тримає штрихкод рядка (основний чи додатковий). */
  byBarcode: boolean
}

const clean = (value: unknown) => String(value ?? '').trim()

/** Артикул рядка, за яким є сенс шукати картку: службові AUTO-… каса створює сама, вони нічиї. */
export function rowSkuForLookup(item: Pick<LineItem, 'sku'>): string {
  const sku = clean(item.sku)
  return sku && !/^AUTO-/i.test(sku) ? sku : ''
}

/** Знайдені за артикулом і штрихкодом картки, без тієї, до якої рядок уже привʼязано; одна картка — один запис. */
export function rowConflictCards(item: Pick<LineItem, 'product_id'>, bySku: Product | null | undefined, byBarcode: Product | null | undefined): RowConflictCard[] {
  const own = clean(item.product_id)
  const cards = new Map<string, RowConflictCard>()
  for (const [product, field] of [[bySku, 'bySku'], [byBarcode, 'byBarcode']] as const) {
    if (!product?.id || product.id === own) continue
    const card = cards.get(product.id) ?? { product, bySku: false, byBarcode: false }
    card[field] = true
    cards.set(product.id, card)
  }
  return [...cards.values()]
}

export function conflictCardLabel(product: Product): string {
  const sku = product.sku && !/^AUTO-/i.test(product.sku) ? 'арт. ' + product.sku : 'без артикула'
  return `${sku} · залишок ${Number(product.qty_on_hand) || 0} · ${((Number(product.retail_price) || 0) / 100).toFixed(2)} грн`
}

export function conflictReason(card: RowConflictCard, item: Pick<LineItem, 'sku' | 'barcode'>): string {
  // 03.12.2026, слово власника: «можна написати, що є ще такий товар з таким штрихкодом, назва товару й артикул».
  if (card.byBarcode && !card.bySku) return `Є ще такий товар з таким штрихкодом «${clean(item.barcode)}»: «${card.product.name}»`
  const parts = [card.bySku && `артикул «${clean(item.sku)}»`, card.byBarcode && `штрихкод «${clean(item.barcode)}»`].filter(Boolean)
  return `${parts.join(' і ')} ${parts.length > 1 ? 'належать' : 'належить'} картці «${card.product.name}»`
}
