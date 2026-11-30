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
