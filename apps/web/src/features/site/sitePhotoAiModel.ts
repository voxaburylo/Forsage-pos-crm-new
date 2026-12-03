import type { ReviewProduct } from '@/features/photoAi/photoAiApi'

/** Правила екрана «Сайт → Фото ШІ» (30.11.2026): розміри запуску, галочки галереї, підсумок перед «Зберегти все». */
export const SITE_BATCH_SIZES = [100, 500, 1000] as const
/** Сторона мініатюри в галереї, px: дрібно / середньо / крупно. */
export const GALLERY_SIZES = [96, 132, 180] as const

type Checks = Readonly<Record<string, boolean>>

/** Відмічені фото товару в порядку показу: перше стане головним. */
export function checkedIds(product: ReviewProduct, checked: Checks): string[] {
  return product.photos.filter(photo => checked[photo.id]).map(photo => photo.id)
}

/** Дотик до назви: зняти всі фото товару; якщо всі вже зняті — повернути всі. */
export function toggleProduct(product: ReviewProduct, checked: Checks): Record<string, boolean> {
  const turnOn = checkedIds(product, checked).length === 0
  const next = { ...checked }
  for (const photo of product.photos) next[photo.id] = turnOn
  return next
}

/** Скільки товарів піде в картки з фото і скільки лишиться без жодного. */
export function galleryCounts(products: readonly ReviewProduct[], checked: Checks): { withPhoto: number; none: number } {
  const withPhoto = products.filter(product => checkedIds(product, checked).length > 0).length
  return { withPhoto, none: products.length - withPhoto }
}

/**
 * 03.12.2026 (власник: «якщо я знімаю галочки, то в кінці, коли фото вже всі завантажені, всі фото заново виділяються,
 * навіть ті, які я зняв»). Зняті галочки жили лише в пам’яті екрана: коли сторінка відкривалась заново (телефон сам
 * перезавантажує вкладку, поки людина чекає пошук в іншій програмі), усе знову ставало відміченим. Тепер зняті галочки
 * пам’ятає пристрій (лише номери фото, до 3 000), доки товар не збережено.
 */
export const UNCHECKED_KEY = 'forsage.photoAi.unchecked.v1'
const UNCHECKED_MAX = 3000

type Store = Pick<Storage, 'getItem' | 'setItem'>
function deviceStore(): Store | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** Номери фото, з яких людина зняла галочку. */
export function readUnchecked(storage: Store | null = deviceStore()): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(UNCHECKED_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string').slice(-UNCHECKED_MAX) : []
  } catch { return [] }
}

/** Запам’ятати зняті галочки. Фото, яких уже немає в галереї (товар збережено), забуваються. */
export function writeUnchecked(products: readonly ReviewProduct[], checked: Checks, storage: Store | null = deviceStore()): void {
  const shown = new Set(products.flatMap(product => product.photos.map(photo => photo.id)))
  const unchecked = Object.entries(checked).filter(([id, on]) => !on && shown.has(id)).map(([id]) => id).slice(-UNCHECKED_MAX)
  try { storage?.setItem(UNCHECKED_KEY, JSON.stringify(unchecked)) } catch { /* сховище недоступне — лишається в пам’яті */ }
}

/** Галочки для нових фото з сервера: нове — відмічене, зняте людиною (тут чи до перезавантаження) — лишається знятим. */
export function mergeChecks(products: readonly ReviewProduct[], current: Checks, remembered: readonly string[]): Record<string, boolean> {
  const off = new Set(remembered)
  const next: Record<string, boolean> = { ...current }
  for (const product of products) for (const photo of product.photos) if (!(photo.id in next)) next[photo.id] = !off.has(photo.id)
  return next
}
