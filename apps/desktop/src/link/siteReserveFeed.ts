/**
 * Бронь товару — на сайт (27.11.2026, завдання власника: «у вивантаженні залишків на сайт віддавати вільний залишок»;
 * сайт підтвердив дію `products.reserved.set { replace_all, items: [{ program_product_id, qty }] }`).
 *
 * Хто бронює: лише каса (замовлення зі складу, оплачене замовлення сайту; чернетка сайту без оплати — ні).
 * Каса з кожним «я на зв'язку» (раз на 30 с, при відкритому вебі — частіше) віддає серверу:
 *  - ЗМІНИ — товари, у яких бронь змінилась з минулого разу (зняту бронь — як 0), одразу;
 *  - ПОВНИЙ СПИСОК — раз на 5 хв (сайт просить раз на 3–10 хв і не частіше разу на хвилину) і після запуску програми.
 * Сервер передає це на сайт; лише коли сайт прийняв — каса запам'ятовує надіслане. Не дійшло — повторить наступного разу.
 * Лише читання бази каси.
 */
export const SITE_RESERVE_FULL_MS = 5 * 60_000

export interface SiteReserveItem { program_product_id: string; qty: number }
export interface SiteReservePush { mode: 'full' | 'changes'; items: SiteReserveItem[] }

interface ReadableDb { prepare(sql: string): { all(...args: unknown[]): unknown[] } }

/** Скільки кожного товару зараз заброньовано (активні броні замовлень). */
export function readReserveTotals(db: ReadableDb): Map<string, number> {
  const rows = db.prepare(`SELECT product_id, SUM(qty) AS qty FROM stock_reserves
     WHERE released_at IS NULL AND deleted_at IS NULL AND product_id IS NOT NULL
       AND (expires_at IS NULL OR unixepoch(expires_at) > unixepoch('now'))
     GROUP BY product_id`).all() as Array<{ product_id: string; qty: number }>
  const totals = new Map<string, number>()
  for (const row of rows) {
    const qty = Math.max(0, Number(row.qty) || 0)
    if (row.product_id && qty > 0) totals.set(String(row.product_id), qty)
  }
  return totals
}

export class SiteReserveFeed {
  private sentTotals: Map<string, number> | null = null
  private fullSentAt = 0
  private pending: { push: SiteReservePush; totals: Map<string, number> } | null = null

  constructor(private readonly read: () => Map<string, number> | null, private readonly now: () => number = Date.now) {}

  /** Що віддати з цим «я на зв'язку»; null — нічого не змінилось або базу ще не відкрито. */
  next(): SiteReservePush | null {
    let totals: Map<string, number> | null
    try { totals = this.read() } catch { totals = null }
    if (!totals) return null
    let push: SiteReservePush | null
    if (!this.sentTotals || this.now() - this.fullSentAt >= SITE_RESERVE_FULL_MS) {
      push = { mode: 'full', items: [...totals].map(([id, qty]) => ({ program_product_id: id, qty })) }
    } else {
      const items: SiteReserveItem[] = []
      for (const [id, qty] of totals) if (this.sentTotals.get(id) !== qty) items.push({ program_product_id: id, qty })
      for (const id of this.sentTotals.keys()) if (!totals.has(id)) items.push({ program_product_id: id, qty: 0 })
      push = items.length ? { mode: 'changes', items } : null
    }
    this.pending = push ? { push, totals } : null
    return push
  }

  /** Сайт прийняв те, що віддали останнім `next()`. */
  accepted(push: SiteReservePush): void {
    if (!this.pending || this.pending.push !== push) return
    this.sentTotals = this.pending.totals
    if (push.mode === 'full') this.fullSentAt = this.now()
    this.pending = null
  }
}
