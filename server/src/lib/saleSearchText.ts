import { catalogLanguageTokenGroups, normalizeCatalogLanguage } from './catalogLanguageSearch.js'

/** «#20261226-0005», «№ 20261226-0005» — той самий номер чека без позначки. Те саме на касі: repositories/pos/saleSearchText.ts. */
export function saleSearchText(value: unknown): string {
  return String(value ?? '').trim().replace(/^[#№]\s*/u, '')
}

/**
 * Слова пошуку чека (26.12.2026): телефон у будь-якому записі, ім'я в будь-якому порядку, назва українською чи російською,
 * артикул без пробілів. Правило каси — apps/desktop/src/repositories/pos/saleSearchText.ts, міняти разом.
 */
export interface SaleSearchWord {
  text: string
  variants: string[]
  compact: string
  phone: string
  inNumber: boolean
}

const MAX_WORDS = 8

/** Без пробілів і розділових знаків, малими літерами (на касі — compactSearchText). */
function compactText(value: string): string {
  let out = ''
  for (const char of value.toLocaleLowerCase('uk-UA')) {
    if (char.toLocaleUpperCase('uk-UA') !== char || (char >= '0' && char <= '9')) out += char
  }
  return out
}

/** Цифри телефону, якщо набрано схоже на телефон (на касі — orderPhoneNeedle). */
function phoneNeedle(raw: string): string {
  if (!/^[+()\d.\s-]+$/.test(raw)) return ''
  const typed = raw.replace(/\D/g, '')
  const digits = typed.length === 10 && typed.startsWith('0') ? `38${typed}` : typed
  return digits.length >= 3 ? digits : ''
}

function searchWord(word: string, alone: boolean): SaleSearchWord {
  const normalized = normalizeCatalogLanguage(word)
  const compact = compactText(word)
  const phone = phoneNeedle(word)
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
  const phone = phoneNeedle(text)
  const split = words.map(word => searchWord(word, false))
  if (!phone) return [split]
  const whole = [searchWord(text, true)]
  return phone.length >= 9 ? [whole] : [whole, split]
}

/** Набрано кінець номера («0003») — чеки, чий номер так закінчується, стоять першими. */
export function saleNumberEnding(raw: unknown): string {
  const text = saleSearchText(raw)
  return /^[\dA-Za-z-]{3,}$/.test(text) && /\d$/.test(text) ? text : ''
}
