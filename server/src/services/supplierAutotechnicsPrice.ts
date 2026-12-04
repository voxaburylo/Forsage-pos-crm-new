import { gunzipSync, gzipSync } from 'node:zlib'
import { pool } from '../db/pg.js'
import { AppError } from '../middleware/errorHandler.js'
import { code, restQty, takeCall, type OfferRow, type OmegaDeps } from './supplierApiService.js'
import { AUTOTECHNICS_BASE, warehouseLookup, withAutotechnicsToken } from './supplierAutotechnics.js'

/**
 * Повний прайс Автотехнікса в нашій базі. Слово власника 04.12.2026: «Автотехнікс хай вантажить увесь прайс, він має
 * бути в нас у базі; за артикулом беремо свіжу ціну з Автотехнікса, а якщо звʼязку немає — з бази, яку ми викачали».
 *
 * Прайс — один JSON (POST /api/v2/ecom/item/item-data), за описом API понад 50 МБ і ~4 хв завантаження. Тому:
 *  1. Раз на добу сервер качає його ОДНИМ запитом і читає потоком (у памʼяті — лише поточна порція), ділить на частини
 *     по PRICE_CHUNK_ROWS рядків і кладе їх стиснутими у приватне сховище (бакет PRICE_BUCKET). Завантаження йде у фоні
 *     функції (keepAlive), щоб не тримати планувальник.
 *  2. Кожні 5 хв планувальник записує в supplier_offers PRICE_CHUNKS_PER_RUN частин тим самим записом, що й Омегу та GPL
 *     (лише змінені рядки — бережемо дискові операції бази; ціна продажу — за сіткою націнок, не нижче закупки).
 *  3. Наприкінці: чого в прайсі не було — залишок 0; привʼязка до наших карток і категорії; частини зі сховища — геть.
 * Рядок прайсу: Brand, ItemNo (номер імпортера = код рядка, як у пошуку), Name, Price (ціна клієнта = наша закупка),
 * Barcode, CatBrand, CatItemNo і по ключу на кожен склад (назва складу → кількість рядком: «», «4», «>10»).
 */
export const PRICE_BUCKET = 'forsage-supplier-prices'
export const PRICE_CHUNK_ROWS = 5000
export const PRICE_CHUNKS_PER_RUN = 1
/** Як часто качати прайс заново. */
export const PRICE_EVERY_MS = 24 * 3_600_000
/** Межа на саме завантаження: функція живе до 800 с (api/index.ts), лишаємо запас на запис частин. */
export const PRICE_DOWNLOAD_TIMEOUT_MS = 11 * 60_000
/** Завантаження вважається покинутим (функцію зупинили), якщо позначка старша за це. */
export const PRICE_LOCK_MS = 15 * 60_000

/** Поля рядка прайсу, що не є складами. */
const FIXED_KEYS = new Set(['Brand', 'ItemNo', 'Name', 'SalesOrderMultiple', 'Price', 'CustomCategoryCode', 'Barcode', 'CatBrandNo', 'CatBrand', 'CatItemNo'])

export interface PriceMeta { stamp: string; chunks: number; rows: number; bad: number; skipped_warehouses: string[]; downloaded_at: string }

/**
 * Потокове читання JSON-масиву рядків: віддає кожен обʼєкт, що лежить безпосередньо в масиві (верхньому чи вкладеному
 * в обгортку на кшталт {"data":[…]}), не тримаючи весь файл у памʼяті. Рядки в лапках і екрановані символи
 * (зокрема \" і \\) не ламають підрахунок дужок.
 */
export function createRowScanner(onRow: (row: Record<string, unknown>) => void, onBad: () => void = () => undefined) {
  const stack: string[] = []
  let inString = false, escaped = false
  let capturing = false, captureDepth = 0
  let parts: string[] = []
  const finishRow = (text: string) => {
    let value: unknown
    try { value = JSON.parse(text) } catch { onBad(); return }
    if (value && typeof value === 'object' && !Array.isArray(value)) onRow(value as Record<string, unknown>)
    else onBad()
  }
  return {
    push(text: string) {
      let start = capturing ? 0 : -1
      for (let i = 0; i < text.length; i++) {
        const ch = text[i]
        if (inString) {
          if (escaped) escaped = false
          else if (ch === '\\') escaped = true
          else if (ch === '"') inString = false
          continue
        }
        if (ch === '"') { inString = true; continue }
        if (ch === '{' || ch === '[') {
          if (!capturing && ch === '{' && stack[stack.length - 1] === '[') { capturing = true; captureDepth = stack.length; start = i; parts = [] }
          stack.push(ch)
          continue
        }
        if (ch === '}' || ch === ']') {
          stack.pop()
          if (capturing && ch === '}' && stack.length === captureDepth) {
            parts.push(text.slice(start, i + 1))
            capturing = false; start = -1
            finishRow(parts.join(''))
            parts = []
          }
        }
      }
      if (capturing && start >= 0) parts.push(text.slice(start))
    },
  }
}

const money = (value: unknown) => {
  const number = Number(String(value ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : 0
}

/**
 * Рядок прайсу → товар під замовлення. Склади, яких немає серед доступних клієнту (location/list), відкидаємо й
 * повертаємо їхні назви, щоб було видно в журналі. Без коду рядка, номера, назви чи ціни — null.
 */
export function priceRowToOffer(row: Record<string, unknown>, warehouses: Map<string, string>, skipped?: Set<string>): OfferRow | null {
  const external = String(row.ItemNo ?? '').trim().slice(0, 80)
  const brand = String(row.Brand ?? row.CatBrand ?? '').trim().slice(0, 120)
  let number = String(row.CatItemNo ?? '').trim()
  if (!code(number)) {
    number = external
    if (brand && number.toLocaleUpperCase('uk-UA').startsWith(brand.toLocaleUpperCase('uk-UA') + ' ') && code(number.slice(brand.length))) number = number.slice(brand.length).trim()
  }
  number = number.slice(0, 120)
  const name = String(row.Name ?? '').trim().slice(0, 400)
  const purchase = money(row.Price)
  if (!external || !code(number) || !name || !purchase) return null
  const stock: Array<{ w: string; q: number }> = []
  for (const [key, value] of Object.entries(row)) {
    if (FIXED_KEYS.has(key)) continue
    const q = restQty(value)
    if (q <= 0) continue
    const known = warehouses.get(code(key))
    if (!known && warehouses.size) { skipped?.add(key.slice(0, 60)); continue }
    const w = (known ?? key).trim().slice(0, 120)
    const same = stock.find(rest => rest.w === w)
    if (same) same.q += q; else stock.push({ w, q })
  }
  const barcode = String(row.Barcode ?? '').replace(/\D/g, '')
  return { external_id: external, number, number_code: code(number).slice(0, 120), brand: brand || null, name,
    barcode: barcode.length >= 8 && barcode.length <= 14 ? barcode : null, image_url: null, purchase_price: purchase, retail_price: 0,
    stock, total_qty: stock.reduce((sum, rest) => sum + rest.q, 0) }
}

/** Сховище частин прайсу. За замовчуванням — приватний бакет Supabase; у тестах — памʼять. */
export interface PriceStore {
  put(path: string, bytes: Buffer): Promise<void>
  get(path: string): Promise<Buffer>
  remove(paths: string[]): Promise<void>
}

let bucketReady = false
async function supabaseStore(): Promise<PriceStore> {
  const { db } = await import('../db/supabase.js')
  if (!bucketReady) {
    const found = await db.storage.getBucket(PRICE_BUCKET)
    if (found.error) await db.storage.createBucket(PRICE_BUCKET, { public: false, fileSizeLimit: 20 * 1024 * 1024 })
    bucketReady = true
  }
  return {
    async put(path, bytes) {
      const { error } = await db.storage.from(PRICE_BUCKET).upload(path, bytes, { contentType: 'application/gzip', upsert: true })
      if (error) throw new AppError('SUPPLIER_STORAGE', 'Не вдалося зберегти частину прайсу: ' + error.message, 502)
    },
    async get(path) {
      const { data, error } = await db.storage.from(PRICE_BUCKET).download(path)
      if (error || !data) throw new AppError('SUPPLIER_STORAGE', 'Частини прайсу немає у сховищі: ' + path, 502)
      return Buffer.from(await data.arrayBuffer())
    },
    async remove(paths) {
      for (let from = 0; from < paths.length; from += 100) await db.storage.from(PRICE_BUCKET).remove(paths.slice(from, from + 100))
    },
  }
}

export type PriceDeps = OmegaDeps & { store?: PriceStore; now?: number }

export const chunkPath = (connectionId: string, stamp: string, n: number) => `autotechnics/${connectionId}/${stamp}/${String(n).padStart(4, '0')}.json.gz`
const chunkPaths = (connectionId: string, meta: Pick<PriceMeta, 'stamp' | 'chunks'>) => Array.from({ length: meta.chunks }, (_, i) => chunkPath(connectionId, meta.stamp, i + 1))

type Connection = { id: string; tenant_id: string; api_key: string; meta?: Record<string, unknown> | null; sync_started_at?: string | Date | null; sync_page?: number | null }

export const priceMetaOf = (connection: Pick<Connection, 'meta'>): PriceMeta | null => {
  const value = connection.meta?.price as PriceMeta | undefined
  return value && typeof value.stamp === 'string' && Number(value.chunks) >= 0 ? value : null
}

/** Чи час качати прайс: прохід не йде, а останнє завантаження старше за добу (або його не було). */
export function priceDownloadDue(connection: Pick<Connection, 'meta' | 'sync_started_at'>, now = Date.now()): boolean {
  if (connection.sync_started_at) return false
  const last = Date.parse(String(connection.meta?.price_downloaded_at ?? ''))
  return !Number.isFinite(last) || now - last >= PRICE_EVERY_MS
}

/** Позначка «качаю» в базі: два виклики планувальника не почнуть качати вдвох. true — можна качати. */
export async function claimPriceDownload(connectionId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `UPDATE supplier_api_connections SET meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('price_downloading_at', now())
      WHERE id = $1 AND sync_started_at IS NULL
        AND (meta->>'price_downloading_at' IS NULL OR (meta->>'price_downloading_at')::timestamptz < now() - make_interval(secs => $2))
      RETURNING id`, [connectionId, PRICE_LOCK_MS / 1000])
  return rows.length > 0
}

/**
 * Завантажити прайс і розкласти частинами у сховище. Після успіху починається прохід запису (sync_started_at, sync_page = 1).
 * Помилка — у last_error; наступна спроба — коли знята позначка (одразу) або за PRICE_LOCK_MS.
 */
export async function downloadAutotechnicsPrice(connection: Connection, deps: PriceDeps = {}): Promise<PriceMeta> {
  let opened: PriceStore | undefined = deps.store
  const store = async () => (opened ??= await supabaseStore())
  const started = Date.now()
  const stamp = new Date(deps.now ?? Date.now()).toISOString().replace(/[^0-9]/g, '').slice(0, 14)
  let chunks = 0
  try {
    if (!await takeCall(connection.id)) throw new AppError('SUPPLIER_LIMIT', 'Ліміт запитів до Автотехнікса на цю годину вичерпано', 429)
    const warehouses = warehouseLookup((await pool.query('SELECT code, name FROM supplier_warehouses WHERE connection_id = $1', [connection.id])).rows)
    const skipped = new Set<string>()
    let chunk: OfferRow[] = [], rows = 0, bad = 0
    const pending: OfferRow[][] = []
    const scanner = createRowScanner(row => {
      const offer = priceRowToOffer(row, warehouses, skipped)
      if (!offer) { bad += 1; return }
      chunk.push(offer); rows += 1
      if (chunk.length >= PRICE_CHUNK_ROWS) { pending.push(chunk); chunk = [] }
    }, () => { bad += 1 })
    const flush = async () => {
      while (pending.length) {
        chunks += 1
        await (await store()).put(chunkPath(connection.id, stamp, chunks), gzipSync(Buffer.from(JSON.stringify(pending.shift()), 'utf8')))
      }
    }
    await withAutotechnicsToken(connection, deps, async token => {
      let response: Response
      try {
        response = await (deps.fetchImpl ?? fetch)(AUTOTECHNICS_BASE + '/api/v2/ecom/item/item-data', { method: 'POST', redirect: 'error',
          signal: AbortSignal.timeout(PRICE_DOWNLOAD_TIMEOUT_MS), headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: '{}' })
      } catch { throw new AppError('SUPPLIER_UNREACHABLE', 'Автотехнікс не віддав прайс (немає звʼязку)', 502) }
      if (response.status === 401) throw new AppError('SUPPLIER_REFUSED', 'Автотехнікс не прийняв вхід (термін дії минув)', 401)
      if (response.status === 429) throw new AppError('SUPPLIER_LIMIT', 'Автотехнікс просить зачекати (забагато запитів)', 429)
      if (!response.ok || !response.body) throw new AppError('SUPPLIER_REFUSED', 'Автотехнікс не віддав прайс: HTTP ' + response.status, 502)
      const decoder = new TextDecoder('utf-8')
      try {
        for await (const piece of response.body as unknown as AsyncIterable<Uint8Array>) {
          scanner.push(decoder.decode(piece, { stream: true }))
          await flush()
        }
      } catch (error) {
        if (error instanceof AppError) throw error
        throw new AppError('SUPPLIER_UNREACHABLE', 'Завантаження прайсу Автотехнікса обірвалось', 502)
      }
      scanner.push(decoder.decode())
    })
    if (chunk.length) pending.push(chunk)
    await flush()
    if (!rows) throw new AppError('SUPPLIER_REFUSED', 'Прайс Автотехнікса порожній або в незнайомому вигляді', 502)
    const meta: PriceMeta = { stamp, chunks, rows, bad, skipped_warehouses: [...skipped].slice(0, 30), downloaded_at: new Date().toISOString() }
    const previous = priceMetaOf(connection)
    await pool.query(
      `UPDATE supplier_api_connections SET sync_page = 1, sync_started_at = now(), total_offers = $3, last_error = NULL, updated_at = now(),
              meta = (COALESCE(meta, '{}'::jsonb) - 'price_downloading_at') || jsonb_build_object('price', $2::jsonb, 'price_downloaded_at', now(), 'price_download_ms', $4::int)
        WHERE id = $1`, [connection.id, JSON.stringify(meta), rows, Date.now() - started])
    if (previous && previous.stamp !== stamp) await store().then(s => s.remove(chunkPaths(connection.id, previous))).catch(() => undefined)
    return meta
  } catch (error) {
    // Позначку знімаємо, а час завантаження ставимо: невдала спроба повториться через годину, а не щохвилини.
    await pool.query(
      `UPDATE supplier_api_connections SET last_error = $2, updated_at = now(),
              meta = (COALESCE(meta, '{}'::jsonb) - 'price_downloading_at') || jsonb_build_object('price_downloaded_at', now() - make_interval(secs => $3))
        WHERE id = $1`, [connection.id, ('Прайс: ' + (error instanceof Error ? error.message : 'помилка')).slice(0, 500), (PRICE_EVERY_MS - 3_600_000) / 1000]).catch(() => undefined)
    // Частини недокачаного прайсу у сховищі не лишаємо.
    if (chunks) await store().then(s => s.remove(chunkPaths(connection.id, { stamp, chunks }))).catch(() => undefined)
    throw error
  }
}

type Write = (tenantId: string, connectionId: string, offers: OfferRow[]) => Promise<void>

/**
 * Порція проходу: записати наступні частини прайсу. Остання — і прохід завершується: чого не було в прайсі, залишок 0;
 * привʼязка до наших карток і категорії; частини зі сховища видаляються.
 */
export async function processPriceStep(connection: Connection, write: Write, after: { link: () => Promise<unknown>; categorize: () => Promise<unknown> }, deps: PriceDeps = {}) {
  const meta = priceMetaOf(connection)
  if (!connection.sync_started_at || !meta) return { ran: false as const }
  let opened: PriceStore | undefined = deps.store
  const store = async () => (opened ??= await supabaseStore())
  let page = Math.max(1, Number(connection.sync_page) || 1), written = 0
  for (let step = 0; step < PRICE_CHUNKS_PER_RUN && page <= meta.chunks; step++) {
    let offers: OfferRow[]
    try {
      offers = JSON.parse(gunzipSync(await (await store()).get(chunkPath(connection.id, meta.stamp, page))).toString('utf8')) as OfferRow[]
      if (!Array.isArray(offers)) throw new AppError('SUPPLIER_STORAGE', 'Частина прайсу зіпсована', 502)
    } catch (error) {
      // Частина зникла чи зіпсована — прохід скасовуємо: наступне завантаження почне заново (за годину).
      // Збій запису в базу (нижче) прохід НЕ скасовує: та сама частина запишеться наступного разу.
      await pool.query(
        `UPDATE supplier_api_connections SET sync_page = 1, sync_started_at = NULL, last_error = $2, updated_at = now(),
                meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('price_downloaded_at', now() - make_interval(secs => $3))
          WHERE id = $1`, [connection.id, ('Прайс: ' + (error instanceof Error ? error.message : 'помилка')).slice(0, 500), (PRICE_EVERY_MS - 3_600_000) / 1000])
      throw error
    }
    await write(connection.tenant_id, connection.id, offers)
    written += offers.length
    page += 1
    await pool.query('UPDATE supplier_api_connections SET sync_page = $2, updated_at = now() WHERE id = $1', [connection.id, page])
  }
  if (page <= meta.chunks) return { ran: true as const, written, page, done: false }
  const passStarted = new Date(connection.sync_started_at)
  await pool.query(`UPDATE supplier_offers o SET stock = '[]'::jsonb, total_qty = 0, updated_at = now() WHERE o.connection_id = $1 AND o.seen_at < $2 AND o.total_qty > 0
      AND NOT EXISTS (SELECT 1 FROM supplier_offer_seen s WHERE s.connection_id = o.connection_id AND s.external_id = o.external_id AND s.seen_at >= $2)`, [connection.id, passStarted.toISOString()])
  let afterError: string | null = null
  try { await after.link() } catch (error) { afterError = 'Привʼязка до карток: ' + (error instanceof Error ? error.message : 'помилка') }
  try { await after.categorize() } catch (error) { afterError = (afterError ? afterError + '; ' : '') + 'Категорії: ' + (error instanceof Error ? error.message : 'помилка') }
  await pool.query(`UPDATE supplier_api_connections SET sync_page = 1, sync_started_at = NULL, last_full_sync_at = now(), last_error = $2,
      total_offers = (SELECT count(*) FROM supplier_offers WHERE connection_id = $1), updated_at = now() WHERE id = $1`, [connection.id, afterError ? afterError.slice(0, 500) : null])
  await store().then(s => s.remove(chunkPaths(connection.id, meta))).catch(() => undefined)
  return { ran: true as const, written, page, done: true }
}
