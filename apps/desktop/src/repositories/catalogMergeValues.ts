import { freshestCard, type FreshnessCard } from './catalogMergeFreshness'
import { addStockQuantity, stockQuantity } from './stockQuantity'

/**
 * 08.12.2026, слово власника («Більша ціна, сума» — на питання, як рахувати ціну й кількість при обʼєднанні дублів):
 * ЗАМІНЮЄ правило 03.12 («ціна й кількість — зі свіжішої картки»). На 60 справжніх групах дублів правило 03.12 у 21 групі
 * знижувало ціну (стара картка рухалась пізніше: Mobis 315 → 225), а в 24 губило залишок інших карток.
 *
 *  - ціна продажу — найбільша з карток (за однакової — головна картка, вона перша);
 *  - закупка — з картки, з якою останньою щось відбувалось на складі й де закупка вказана (поточна собівартість);
 *  - кількість — сума облікових залишків усіх карток.
 * Ціна продажу нижча за закупку — механізм обʼєднання відмовляє (як і раніше).
 */
export interface MergeValueCard extends FreshnessCard { name: string; retail_price: unknown; purchase_price: unknown; qty_on_hand: unknown }

export interface MergeValues<T> { retail_price: number; purchase_price: number; quantity: number; price_card: T; cost_card: T }

/** cards[0] — головна картка. */
export function mergeValues<T extends MergeValueCard>(cards: readonly T[]): MergeValues<T> {
  if (!cards.length) throw new Error('Немає карток для обʼєднання')
  const price_card = cards.reduce((best, card) => (Number(card.retail_price) || 0) > (Number(best.retail_price) || 0) ? card : best)
  const costed = cards.filter(card => Number(card.purchase_price) > 0)
  const cost_card = freshestCard(costed.length ? costed : cards)
  return {
    retail_price: Number(price_card.retail_price) || 0,
    purchase_price: Number(cost_card.purchase_price) || 0,
    quantity: cards.map(card => stockQuantity(Number(card.qty_on_hand))).reduce(addStockQuantity, 0),
    price_card, cost_card,
  }
}
