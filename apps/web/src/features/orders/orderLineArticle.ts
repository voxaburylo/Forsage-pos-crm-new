import type { Product } from '@/types/product'
import { articleQuery } from './articleQuery'
import { gluedNumber } from './orderArticleLookup'
import { codeKey } from './orderAvailabilityModel'
import { isInternalSku, lineSku } from './orderSearchRows'

/**
 * Артикул рядка замовлення для нашої картки (05.12.2026, перевірка у вікні на копії бази).
 *
 * У багатьох наших карток артикул — внутрішній код з етикетки («77268»), а номер виробника стоїть у назві
 * («…Mann W712/75»). Менеджер шукає за номером виробника; якби в рядок ставав внутрішній код, то список «Де взяти» й
 * стрілка аналогів питали б постачальників за числом, яке для них означає зовсім інший товар. Тому:
 *  - у рядок стає номер, який шукали, якщо картка несе його у назві;
 *  - за внутрішнім кодом картки постачальників не питаємо взагалі.
 */

const trimWord = (word: string) => word.replace(/^[\s"«([]+/, '').replace(/[\s"»)\],.;:]+$/, '')

/** Номер виробника з назви картки — той, який шукали. Порожньо, якщо назва його не несе (картку знайдено за кросом). */
export function makerNumberInName(name: string, query: string): string {
  const words = String(name ?? '').split(/\s+/).filter(Boolean)
  for (const needle of articleQuery(query).needles) {
    const exact = words.find(word => codeKey(word) === needle)
    if (exact) return trimWord(exact)
    // Номер, приклеєний до виробника («Corteco12011455»): у рядок — самі цифри.
    if (words.some(word => gluedNumber(codeKey(word), needle))) return needle
    // Літера окремо від цифр («W 712/75»): два сусідні слова разом.
    for (let at = 0; at + 1 < words.length; at++) {
      if (/\d/.test(words[at + 1]) && codeKey(words[at] + words[at + 1]) === needle) return trimWord(words[at] + ' ' + words[at + 1])
    }
  }
  return ''
}

/** Артикул рядка, коли в нього стає наша картка, знайдена пошуком `query`. */
export function cardLineSku(product: Pick<Product, 'sku' | 'name'>, query: string): string {
  if (!isInternalSku(product.sku)) return lineSku(product.sku)
  return makerNumberInName(product.name, query) || lineSku(product.sku)
}

/** Номер, за яким рядок питає постачальників: внутрішній код нашої картки — не номер виробника, за ним не питаємо. */
export function supplierNumberOfLine(row: { sku: string; product_id?: string | null }): string {
  const sku = String(row.sku ?? '').trim()
  return row.product_id && isInternalSku(sku) ? '' : sku
}
