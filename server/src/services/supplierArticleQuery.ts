/**
 * Запит менеджера → можливі номери деталі (30.11.2026, слово власника: «вбиваємо артикул CTR або MANN-фільтр W79 —
 * і з бази підтягується назва»).
 *
 * Номер у базі постачальників зберігається «ключем»: великі літери й цифри без пробілів і знаків (W79, CBKK10,
 * 0986452041). Менеджер же вставляє як є: «MANN W 79», «фільтр ман W79», «CTR CBKK-10». Якщо зліпити весь запит в один
 * ключ, вийде MANNW79 — такого номера немає, і програма мовчить. Тому пробуємо по черзі:
 *  1) увесь запит одним ключем (номери з пробілами: «0 986 452 041»);
 *  2) лише слова з цифрами, зліплені разом («MANN W 79» → W79; «bosch 0 986 452 041» → 0986452041);
 *  3) два останні слова разом (літера окремо від цифр: «MANN-FILTER W 79» → W79);
 * Не відкидаємо жодної групи цифр, навіть коли частина номера окремо є в прайсі.
 * Слова без цифр — підказка про виробника («MANN», «CTR»): збіг виробника піднімає рядок нагору, але не відсіює інші.
 */
import { MAKER_CODES } from './supplierMakerCodes.js'

const key = (value: string) => value.normalize('NFKC').toLocaleUpperCase('uk-UA').replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '')

export interface ArticleQuery {
  /** Можливі ключі номера, від найімовірнішого; без повторів; кожен щонайменше 3 знаки. */
  needles: string[]
  /** Ключі слів без цифр (щонайменше 2 літери) — імовірний виробник. */
  brands: string[]
}

export function articleQuery(query: string): ArticleQuery {
  const words = String(query ?? '').trim().split(/\s+/).filter(Boolean)
  const withDigit = words.filter(word => /\d/.test(word)).map(key).filter(Boolean)
  // Літера окремо від цифр («MANN-FILTER W 79»): два останні слова разом.
  // Жоден варіант номера не може втратити частину цифр: «115 481» ≠ «115».
  const lastTwo = words.length > 2 && !words.slice(0, -2).some(word => /\d/.test(word))
    ? key(words.slice(-2).join('')) : ''
  const candidates = [key(words.join('')), withDigit.join(''), lastTwo]
  const needles = [...new Set(candidates.filter(needle => needle.length >= 3 && /\d/.test(needle)))].slice(0, 4)
  // Деякі артикули складаються лише з латиниці (ASCD-ESC, OIL SEAL). Не передаємо довільні фрази.
  if (!needles.length && /^[a-zA-Z]+(?:[-./ ][a-zA-Z]+){0,3}$/.test(query.trim()) && candidates[0].length >= 3 && candidates[0].length <= 32) {
    return { needles: [candidates[0]], brands: [] }
  }
  const brands = [...new Set(words.filter(word => !/\d/.test(word)).map(key).filter(word => word.length >= 2))]
  return { needles, brands }
}

/** Виробника часто пишуть кирилицею («ман», «бош») — для порівняння переводимо в латиницю за звучанням. */
const LATIN: Record<string, string> = { А: 'A', Б: 'B', В: 'V', Г: 'G', Ґ: 'G', Д: 'D', Е: 'E', Є: 'E', Ж: 'ZH', З: 'Z', И: 'I', І: 'I', Ї: 'I', Й: 'Y', К: 'K', Л: 'L', М: 'M',
  Н: 'N', О: 'O', П: 'P', Р: 'R', С: 'S', Т: 'T', У: 'U', Ф: 'F', Х: 'H', Ц: 'C', Ч: 'CH', Ш: 'SH', Щ: 'SCH', Ю: 'YU', Я: 'YA' }
const latin = (value: string) => [...value].map(char => LATIN[char] ?? char).join('')

/**
 * Скорочення виробника літерами з його назви, як у кодах Автотехнікса: «FG» — FAG, «ASH» — ASHIKA. Перша літера та сама,
 * решта — по порядку; лише латиницею з обох боків (інакше «ман» збігся б зі словом «масляний»). 12.12.2026 (власник: «FG 713 6103 00 — підшипники, а підтягує прокладки»: той самий номер
 * 71-36103-00 має прокладка VICTOR REINZ, і без цього правила програма брала дешевшу прокладку).
 */
const latinOnly = (value: string) => [...value].every(char => (char >= 'A' && char <= 'Z') || (char >= '0' && char <= '9'))

function abbreviates(value: string, hint: string): boolean {
  if (hint.length < 2 || hint.length >= value.length || hint[0] !== value[0] || !latinOnly(value) || !latinOnly(hint)) return false
  let at = 0
  for (const char of value) if (at < hint.length && char === hint[at]) at++
  return at === hint.length
}

/** Той самий виробник за ключем: однаковий, або довший починається з коротшого (від 4 знаків: MANN ↔ MANNFILTER). */
const sameMaker = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)))

/**
 * Чи схожий виробник рядка на підказку з запиту: «MAN» і «ман» ↔ «MANN-FILTER», «CTR» ↔ «CTR», «FG» ↔ «FAG».
 * Код Автотехнікса (MF, LK, PSH…) — лише за таблицею: «MF» — це MANN і ніщо інше, «BO» — BOSCH, а не BREMBO.
 */
export function brandMatches(brand: string | null | undefined, hints: readonly string[]): boolean {
  const raw = key(String(brand ?? ''))
  const value = latin(raw)
  if (!value || !hints.length) return false
  return hints.some(hint => Object.prototype.hasOwnProperty.call(MAKER_CODES, hint)
    ? MAKER_CODES[hint].some(code => sameMaker(raw, code))
    : value.startsWith(latin(hint)) || latin(hint).startsWith(value) || abbreviates(raw, hint))
}
