/**
 * 24.11.2026 (слово власника): товари постачальників з API (Омега) — «чернетка під замовлення».
 * Поки менеджер набирає артикул у бланку, показуємо, у кого він є: склад, кількість, строк і ціна. «Додати» кладе рядок
 * «під замовлення» з ціною продажу за сіткою націнок і закупкою постачальника. На склад магазину це не потрапляє.
 * 30.11.2026: окремий зелений блок замінено таблицею «Де є», а вона — єдиною таблицею пошуку (OrderSearchTable.tsx); тут лишились спільні типи й правила.
 */
export interface SupplierOffer {
  supplier: string; supplier_id: string | null; external_id: string; number: string; brand: string | null; name: string; image_url: string | null
  retail_price: number; purchase_price?: number; total_qty: number; product_id: string | null
  /** 25.11.2026: опис і категорія від постачальника (GPL дає їх у прайсі). */
  description?: string | null; category_name?: string | null
  stock: Array<{ warehouse: string; city: string | null; qty: number; days_to_ship: number | null }>
  /** 04.12.2026: товар прийшов не з сервера, а з копії прайсів на головному ПК (немає інтернету); час звірки копії. */
  updated_at?: string
  copy_at?: string
  /** 07.12.2026 (пакет 181): головний ПК щойно спитав постачальника сам, без сервера — ціна й залишок свіжі. */
  live?: true
}
export interface SupplierOfferPick { offer: SupplierOffer; warehouse: SupplierOffer['stock'][number] | null }

/** Артикул чи схожий на нього запит: щонайменше 3 літери/цифри, і є хоч одна цифра. Звичайні слова не шукаємо. */
export function looksLikeArticle(query: string): boolean {
  const clean = query.replace(/[^\p{L}\p{N}]/gu, '')
  // Артикул може йти з пробілами («0 986 452 041»), а назва — це слова з літерами.
  const words = query.trim().split(/\s+/)
  return clean.length >= 3 && /\d/.test(clean) && words.filter(word => /\p{L}{3,}/u.test(word)).length <= 1
}

/** Дата «очікується» для рядка замовлення: сьогодні + днів до відправки (YYYY-MM-DD); без строку — ''. */
export function expectedDate(days: number | null | undefined, now = new Date()): string {
  if (days == null || !Number.isFinite(days)) return ''
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
