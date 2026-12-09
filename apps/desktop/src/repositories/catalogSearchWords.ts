// Search words of the till catalogue, moved out of catalogRepository.ts on 09.12.2026 (file-size rule).
import { articleSearchTerms } from '../lib/catalogSearchQuery'

export function normalizeSearchText(value: string | null | undefined): string {
  return (value ?? '')
    .toLocaleLowerCase('uk-UA')
    .replace(/ё/g, 'е')
    .replace(/ґ/g, 'г')
    .replace(/ї/g, 'и')
    .replace(/і/g, 'и')
    .replace(/є/g, 'е')
    .replace(/[^a-zа-я0-9]+/gi, ' ')
    .trim()
}

export function productSearchNeedles(raw: string): string[] {
  const articleTerms = articleSearchTerms(raw)
  if (articleTerms.length) return [...new Set(articleTerms.map(normalizeSearchText))]
  const values = new Set<string>()
  const normalized = normalizeSearchText(raw)
  if (normalized) values.add(normalized)

  const latinToCyrillic: Array<[RegExp, string]> = [
    [/\bbooster\b/gi, 'бустер'],
    [/\bboost\b/gi, 'бустер'],
    [/\bwires?\b/gi, 'провода'],
  ]
  const cyrillicToLatin: Array<[RegExp, string]> = [
    [/бустер/gi, 'booster'],
    [/провод/gi, 'wire'],
  ]
  for (const [pattern, replacement] of [...latinToCyrillic, ...cyrillicToLatin]) {
    const variant = normalizeSearchText(raw.replace(pattern, replacement))
    if (variant) values.add(variant)
  }

  return [...values]
}

/**
 * Words of the query itself; every one must be in the card. 09.12.2026 (owner: «ista 110» → «Товарів не знайдено»,
 * the card is «Акумулятор Ista premium 110 ah l+»): the query looks like an article, so its joined form «ista110»
 * and translations («бустер» for «booster») were added to the words too, and no card could hold all of them.
 * Those variants stay separate needles; here only the words that were typed.
 */
export function productSearchTokens(raw: string): string[] {
  return [...new Set(normalizeSearchText(raw).split(' ').filter(token => token.length >= 2))]
}

/** Однолітерні слова запиту («ж», «б» із «ж/б»). Для артикулів не застосовується. */
export function productSearchShortWords(raw: string): string[] {
  if (articleSearchTerms(raw).length) return []
  return [...new Set(normalizeSearchText(raw).split(' ').filter(word => word.length === 1))]
}
