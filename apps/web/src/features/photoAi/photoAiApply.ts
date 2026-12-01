import { desktopBridge, isDesktopRuntime } from '@/lib/desktopBridge'
import { productApi } from '@/features/products/productApi'
import { applyApprovedPhotos, collectBatch, photoAiApi, type PhotoAiProduct } from './photoAiApi'

/**
 * «Фото ШІ» на ПК з базою каси. Лише каса знає, у яких карток уже є своє фото (фото каси — файли на її диску, у хмарі
 * їх не видно), тому зібрати партію «товари без фото» і поставити готові фото в картки можна тільки тут.
 */
export function hasTillCatalog(): boolean {
  const catalog = desktopBridge()?.catalog
  return isDesktopRuntime() && Boolean(catalog?.listProducts && catalog.findById && catalog.saveProduct)
}

/**
 * 01.12.2026 (власник: «у вебі відкриваю вкладку — нічого не зрозуміло, і сам пошук не працює»): у вебі кнопки запуску
 * не було — запуск був лише в програмі на ПК. Тепер і веб, коли головний ПК на зв'язку, збирає товари без фото через нього
 * (той самий місток, що в «Товарах»). Фото в картки й далі ставить лише сам головний ПК (hasTillCatalog).
 */
export function canCollectBatch(): boolean {
  const catalog = desktopBridge()?.catalog
  return Boolean(catalog?.listProducts && catalog.findById)
}

/** Ставить готові фото в картки без фото. null — це не ПК з базою каси. */
export async function runApplyApproved(): Promise<{ applied: number; skipped: number; failed: number } | null> {
  const catalog = desktopBridge()?.catalog
  if (!hasTillCatalog() || !catalog?.findById) return null
  return applyApprovedPhotos({
    list: () => photoAiApi.unapplied(),
    findCard: id => catalog.findById!(id),
    setCardPhoto: (id, url) => productApi.update(id, { photo_url: url } as never, { silent: true }),
    report: (applied, skipped) => photoAiApi.applied(applied, skipped),
  })
}

/** Партія для масового пошуку: товари каси без фото, спершу ті, що є на складі. */
export function collectTillBatch(want: number, categoryId?: string): Promise<PhotoAiProduct[]> {
  if (!canCollectBatch()) return Promise.resolve([])
  return collectBatch(want, {
    listPage: page => productApi.list({ page, per_page: 200, sort_field: 'qty_on_hand', sort_dir: 'desc', ...(categoryId ? { category_id: categoryId } : {}) })
      .then(result => ({ data: result.data, total_pages: result.pagination.total_pages })),
    eligible: ids => photoAiApi.eligible(ids),
  })
}
