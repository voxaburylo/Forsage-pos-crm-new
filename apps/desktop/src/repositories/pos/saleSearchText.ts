import { catalogLanguageTokenGroups, normalizeCatalogLanguage } from '../../lib/catalogLanguageSearch'
import { compactSearchText, orderPhoneNeedle } from '../orders/orderListSearch'
import { customerPhoneKey } from './customerValidation'

/** «#20261226-0005», «№ 20261226-0005» — той самий номер чека без позначки. Те саме на сервері: server/src/lib/saleSearchText.ts. */
export function saleSearchText(value: unknown): string {
  return String(value ?? '').trim().replace(/^[#№]\s*/u, '')
}

/**
 * Слова пошуку чека (26.12.2026, огляд «Чеків та касових операцій», п. 12–14).
 *
 * Було: телефон із пробілами, «Петренко Іван» замість «Іван Петренко» і «фильтр масляный» замість «фільтр масляний»
 * давали порожній або інший список. Тепер кожне слово шукається окремо — у номері, клієнті, авто або в одній позиції
 * чека, українською й російською однаково, артикул — і без пробілів та розділових знаків.
 * Те саме правило на сервері: server/src/lib/saleSearchText.ts (сторож — tests/sharedRuleCopies.test.ts), міняти разом.
 */
export interface SaleSearchWord {
  /** Як набрано, малими літерами. */
  text: string
  /** Те саме слово обома мовами; порожньо, якщо слово з розділовими знаками. */
  variants: string[]
  /** Артикул без пробілів і розділових знаків; лише для слів із цифрою. */
  compact: string
  /** Цифри телефону. */
  phone: string
  /** Чи шукати слово в номері чека: у запиті з кількох слів коротке число («масло 5») — це не номер. */
  inNumber: boolean
}

const MAX_WORDS = 8

function searchWord(word: string, alone: boolean): SaleSearchWord {
  const normalized = normalizeCatalogLanguage(word)
  const compact = compactSearchText(word)
  const phone = orderPhoneNeedle(word)
  return {
    text: word.toLocaleLowerCase('uk-UA'),
    variants: normalized && !normalized.includes(' ') ? catalogLanguageTokenGroups(word)[0] ?? [] : [],
    compact: /\d/.test(compact) && compact.length >= 3 ? compact : '',
    phone: alone || phone.length >= 4 ? phone : '',
    inNumber: alone || word.length >= 4,
  }
}

/** Варіанти читання запиту: чек підходить, коли знайшлися всі слова хоча б одного з них. */
export function saleSearchAlternatives(raw: unknown): SaleSearchWord[][] {
  const text = saleSearchText(raw)
  if (!text) return []
  const words = text.split(/\s+/u).map(saleSearchText).filter(Boolean).slice(0, MAX_WORDS)
  if (words.length <= 1) return [[searchWord(words[0] ?? text, true)]]
  // «067 123 45 67» — один номер, а не чотири слова; короткий запис із цифр може бути й артикулом із кількох частин.
  const phone = orderPhoneNeedle(text)
  const split = words.map(word => searchWord(word, false))
  if (!phone) return [split]
  const whole = [searchWord(text, true)]
  return phone.length >= 9 ? [whole] : [whole, split]
}

function textHasWord(text: string, word: SaleSearchWord): boolean {
  if (text.toLocaleLowerCase('uk-UA').includes(word.text)) return true
  if (word.variants.length) {
    const normalized = normalizeCatalogLanguage(text)
    if (word.variants.some(variant => normalized.includes(variant))) return true
  }
  return Boolean(word.compact) && text.split('\n').some(field => compactSearchText(field).includes(word.compact))
}

const mask = (words: SaleSearchWord[], found: (word: SaleSearchWord) => boolean) =>
  words.reduce((bits, word, index) => found(word) ? bits | (1 << index) : bits, 0)

/** Які слова запиту є в позиції чека (поля розділено переносом рядка). */
export function saleLineMask(text: string, words: SaleSearchWord[]): number {
  return mask(words, word => textHasWord(text, word))
}

/** Які слова запиту є в номері чека, клієнті та його авто. */
export function saleHeaderMask(header: { number: string; name: string; card: string; phone: string; vins: string }, words: SaleSearchWord[]): number {
  const phoneKey = customerPhoneKey(header.phone)
  return mask(words, word => (word.inNumber && header.number.toLocaleLowerCase('uk-UA').includes(word.text))
    || header.phone.includes(word.text) || Boolean(word.phone && phoneKey.includes(word.phone))
    || textHasWord(header.name, word) || header.card.toLocaleLowerCase('uk-UA').includes(word.text)
    || header.vins.toLocaleLowerCase('uk-UA').includes(word.text))
}

/** Набрано кінець номера («0003») — чеки, чий номер так закінчується, стоять першими (п. 11). */
export function saleNumberEnding(raw: unknown): string {
  const text = saleSearchText(raw)
  return /^[\dA-Za-z-]{3,}$/.test(text) && /\d$/.test(text) ? text : ''
}

const parsed = new Map<string, SaleSearchWord[][]>()
function wordsOf(query: unknown, alternative: unknown): SaleSearchWord[] {
  const key = String(query ?? '')
  let value = parsed.get(key)
  if (!value) {
    if (parsed.size > 50) parsed.clear()
    parsed.set(key, value = saleSearchAlternatives(key))
  }
  return value[Number(alternative)] ?? []
}
const str = (value: unknown) => String(value ?? '')

/** Функції для SQLite: один виклик на чек і один на позицію замість десятка порівнянь (реєструє localDatabase.ts). */
export const SALE_SEARCH_SQL_FUNCTIONS: Record<string, (...args: any[]) => number> = {
  forsage_receipt_line: (text: unknown, query: unknown, alternative: unknown) => saleLineMask(str(text), wordsOf(query, alternative)),
  forsage_receipt_header: (number: unknown, name: unknown, card: unknown, phone: unknown, vins: unknown, query: unknown, alternative: unknown) =>
    saleHeaderMask({ number: str(number), name: str(name), card: str(card), phone: str(phone), vins: str(vins) }, wordsOf(query, alternative)),
}
