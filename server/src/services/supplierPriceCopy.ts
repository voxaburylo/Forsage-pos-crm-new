import { pool } from '../db/pg.js'

/**
 * Копія прайсів постачальників для головного ПК (04.12.2026, слово власника: «номенклатура має підтягуватись без
 * інтернету із завантаженого прайса Автотехнікса» — «Так, роби»).
 *
 * Прайси (Автотехнікс, Омега, GPL) живуть у хмарі; без інтернету бланк замовлення не бачив їх узагалі. Головний ПК
 * тепер тримає в себе копію: окремий файл поруч із базою каси, не сама база. Сервер лише ВІДДАЄ рядки частинами —
 * нічого не пише й до постачальників не звертається.
 *
 * Навантаження на базу (27.11 запас дискових операцій уже вичерпувався, тому тут без нових індексів і без важких запитів):
 *  - повна копія — порціями в порядку первинного ключа (connection_id, external_id): кожна порція — один прохід
 *    індексом, без сортування; головний ПК бере їх із паузами. Потрібна раз (і раз на тиждень — звірити все);
 *  - зміни — за індексом (tenant_id, updated_at): лише рядки, де змінились ціна продажу, залишок чи назва
 *    (саме тоді сервер рухає updated_at). Чого вже немає в постачальника — приходить сюди ж із залишком 0.
 */
export const COPY_PAGE = 2000
/** Прайс, більший за це, головний ПК не копіює цілком (GPL буває 800+ тис. рядків): файл копії розрісся б на сотні МБ. */
export const COPY_MAX_PER_CONNECTION = 300_000

type Query = (text: string, values: unknown[]) => Promise<{ rows: any[] }>
const run: Query = (text, values) => pool.query(text, values)

/** Рядок копії. Короткі назви полів: порція — 2 000 рядків, зайві літери тут — сотні кілобайт на кожну. */
export interface CopyRow {
  c: string; e: string; n: string; k: string; b: string | null; t: string; bc: string | null; i: string | null
  /** Закупка й ціна продажу, копійки. Закупку головний ПК показує лише тим, кому її показує й сервер. */
  p: number; r: number
  s: Array<{ w: string; q: number }>; q: number; pid: string | null
  /** Прихований товар (лише в змінах): головний ПК прибирає його з копії. */
  h?: true
}

const COLUMNS = `o.connection_id, o.external_id, o.number, o.number_code, o.brand, COALESCE(o.custom_name, o.name) AS name,
  COALESCE(o.custom_barcode, o.barcode) AS barcode, o.image_url, o.purchase_price, COALESCE(o.custom_price, o.retail_price) AS retail_price,
  o.stock, o.total_qty, o.product_id, o.hidden`

export function copyRow(row: any): CopyRow {
  const stock = (Array.isArray(row.stock) ? row.stock : [])
    .map((rest: { w?: unknown; q?: unknown }) => ({ w: String(rest?.w ?? ''), q: Number(rest?.q) || 0 }))
    .filter((rest: { w: string; q: number }) => rest.w && rest.q > 0)
  return {
    c: String(row.connection_id), e: String(row.external_id), n: String(row.number ?? ''), k: String(row.number_code ?? ''), b: row.brand ?? null,
    t: String(row.name ?? ''), bc: row.barcode ?? null, i: row.image_url ?? null, p: Number(row.purchase_price) || 0, r: Number(row.retail_price) || 0,
    s: stock, q: Number(row.total_qty) || 0, pid: row.product_id ?? null, ...(row.hidden ? { h: true as const } : {}),
  }
}

/** Заголовок копії: підключені постачальники, їх склади (строки доставки) і час бази — від нього рахуються зміни. */
export async function priceCopyHead(tenantId: string, query: Query = run) {
  const connections = (await query(
    `SELECT id, name, supplier_id, provider, COALESCE(total_offers, 0) AS total FROM supplier_api_connections WHERE tenant_id = $1 AND enabled ORDER BY name`, [tenantId])).rows
  const warehouses = (await query(
    `SELECT connection_id, code, name, city, days_to_ship, is_active FROM supplier_warehouses WHERE tenant_id = $1`, [tenantId])).rows
  const now = (await query(`SELECT now()::text AS now`, [])).rows[0]?.now as string
  return {
    now, page: COPY_PAGE, max_per_connection: COPY_MAX_PER_CONNECTION,
    connections: connections.map(row => ({ id: String(row.id), name: String(row.name), supplier_id: row.supplier_id ?? null, provider: String(row.provider ?? ''), total: Number(row.total) || 0 })),
    warehouses: warehouses.map(row => ({ c: String(row.connection_id), w: String(row.code), n: row.name == null ? null : String(row.name), city: row.city ?? null, d: row.days_to_ship == null ? null : Number(row.days_to_ship), a: row.is_active !== false })),
  }
}

/** Порція повної копії одного постачальника: рядки після `after` у порядку ключа. next = null — прайс пройдено. */
export async function priceCopyPage(tenantId: string, connectionId: string, after: string, query: Query = run, wanted = COPY_PAGE): Promise<{ rows: CopyRow[]; next: string | null }> {
  const limit = Math.max(1, Math.min(wanted, COPY_PAGE))
  const rows = (await query(
    `SELECT ${COLUMNS} FROM supplier_offers o
      WHERE o.connection_id = $2 AND o.tenant_id = $1 AND o.external_id > $3 AND NOT o.hidden
      ORDER BY o.external_id LIMIT ${limit}`, [tenantId, connectionId, after])).rows
  return { rows: rows.map(copyRow), next: rows.length >= limit ? String(rows[rows.length - 1].external_id) : null }
}

/** Місце, на якому зупинилась попередня порція змін: час (як його віддала база, з мікросекундами) і ключ рядка. */
export interface ChangeCursor { u: string; c: string; e: string }

/**
 * Порція змін після `since` (час із заголовка попередньої копії). Приховані рядки приходять із позначкою h.
 * Час курсора не проходить через Date: у JavaScript він мілісекундний, а в базі — мікросекундний, і сусідні рядки губились би.
 */
export async function priceCopyChanges(tenantId: string, since: string, after: ChangeCursor | null, query: Query = run, wanted = COPY_PAGE): Promise<{ rows: CopyRow[]; next: ChangeCursor | null }> {
  const limit = Math.max(1, Math.min(wanted, COPY_PAGE))
  const rows = (await query(
    `SELECT ${COLUMNS}, o.updated_at::text AS cursor_at FROM supplier_offers o
      WHERE o.tenant_id = $1 AND o.updated_at > $2::timestamptz
        AND ($3::timestamptz IS NULL OR (o.updated_at, o.connection_id, o.external_id) > ($3::timestamptz, $4::uuid, $5::text))
      ORDER BY o.updated_at, o.connection_id, o.external_id LIMIT ${limit}`,
    [tenantId, since, after?.u ?? null, after?.c ?? null, after?.e ?? null])).rows
  const last = rows[rows.length - 1]
  return { rows: rows.map(copyRow), next: rows.length >= limit ? { u: String(last.cursor_at), c: String(last.connection_id), e: String(last.external_id) } : null }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Час, як його віддає база: «2026-12-04 10:10:20.554013+00». Лише цифри й розділювачі дати — у запит іде параметром. */
const DB_TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|[+-][0-9]{2}(?::?[0-9]{2})?)?$/

/** Розбір запиту головного ПК; null — запит некоректний. */
export function parseCopyRequest(input: Record<string, unknown>):
  | { mode: 'head' }
  | { mode: 'full'; connection: string; after: string }
  | { mode: 'changes'; since: string; after: ChangeCursor | null }
  | null {
  const text = (value: unknown) => typeof value === 'string' ? value : ''
  const mode = text(input.mode)
  if (mode === 'head') return { mode }
  if (mode === 'full') {
    const connection = text(input.connection), after = text(input.after)
    return UUID.test(connection) && after.length <= 200 ? { mode, connection, after } : null
  }
  if (mode === 'changes') {
    const since = text(input.since)
    if (!DB_TIME.test(since)) return null
    const u = text(input.u), c = text(input.c), e = text(input.e)
    if (!u && !c && !e) return { mode, since, after: null }
    return DB_TIME.test(u) && UUID.test(c) && e.length > 0 && e.length <= 200 ? { mode, since, after: { u, c, e } } : null
  }
  return null
}
