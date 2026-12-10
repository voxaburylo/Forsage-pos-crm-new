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

/** Чи схожий виробник рядка на підказку з запиту: «MAN» і «ман» ↔ «MANN-FILTER», «CTR» ↔ «CTR». */
export function brandMatches(brand: string | null | undefined, hints: readonly string[]): boolean {
  const value = latin(key(String(brand ?? '')))
  if (!value || !hints.length) return false
  return hints.map(latin).some(hint => value.startsWith(hint) || hint.startsWith(value))
}
