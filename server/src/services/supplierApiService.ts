import { z } from 'zod'
import { pool } from '../db/pg.js'
import { applyMarkup, roundingFromSettings, type MarkupRule } from '../lib/markup.js'
import { AppError } from '../middleware/errorHandler.js'
import { guessCategory, learnCategories } from './supplierCategories.js'
import { articleQuery, brandMatches } from './supplierArticleQuery.js'

/**
 * Постачальники з API (рішення власника 24.11.2026). Перший — Омега (public.omega.page).
 * Товари постачальника — «чернетка під замовлення»: окрема таблиця supplier_offers, у номенклатуру складу не йдуть.
 * Ключ постачальника читає лише сервер; назовні — тільки «ключ є, закінчується на …».
 * Закупка постачальника видна тим, кому дозволено (власник, адмін, менеджер), а сайту — ніколи.
 */
export const OMEGA_BASE = 'https://public.omega.page/public/api/v1.0'
export const OMEGA_PAGE_SIZE = 1000
/** Скільки сторінок прайсу забирати за один виклик планувальника (виклик живе до 5 хв; сторінка ~20 с). */
export const PAGES_PER_RUN = 8
/** Повний прохід прайсу не частіше, ніж раз на годину. */
// 25.11.2026 (власник: «нехай кроси качаються ~13 діб, у нас є час»): прайс оновлюється раз на 3 год, щоб ліміт ішов кросам.
export const FULL_PASS_EVERY_MS = 3 * 60 * 60_000
/**
 * Ліміти Омеги (з її опису API): 30 запитів на хвилину та/або 300 на годину; за перевищення обліковий запис блокують
 * автоматично. Тримаємо запас: не більше 250 на годину й 20 на хвилину — на ВСІ запити разом (прайс і фото).
 */
export const CALLS_PER_HOUR = 250
export const CALLS_PER_MINUTE = 20
/** Скільки фото питати за один виклик планувальника (12 викликів на годину → до 180 фото). */
export const PHOTOS_PER_RUN = 15
/** 26.11.2026: поки кроси Омеги не докачано — ліміт ділиться між кросами й фото (а не «фото чекають»). */
export const SHARED_CROSSES_PER_RUN = 10
export const SHARED_PHOTOS_PER_RUN = 8
/** Привʼязка товарів GPL до наших карток посеред довгого проходу прайсу — кожні стільки сторінок. */
export const GPL_LINK_EVERY_PAGES = 400
/** Скільки фото тримати в сховищі, доки власник не підніме межу: ~14 КБ на фото, 30 000 ≈ 420 МБ. */
export const PHOTO_STORAGE_CAP = 30_000
export const PHOTO_BUCKET = 'supplier-photos'

export const code = (value: unknown) => String(value ?? '').normalize('NFKC').toLocaleUpperCase('uk-UA').replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '')
const kopecks = (uah: unknown) => { const n = Number(uah); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0 }
/** «Львів 1» → «Львів»; «Київ_Правий_Південь» → «Київ». */
export const warehouseCity = (name: string) => name.split(/[\s_]+/)[0]?.replace(/\d+$/, '') || null

export interface OmegaItem { ProductId?: unknown; Card?: unknown; Number?: unknown; BrandDescription?: unknown; Description?: unknown; DescriptionUkr?: unknown
  Price?: unknown; BarCode?: unknown; ImageUrl?: unknown; Rests?: Array<{ Key?: unknown; Value?: unknown }> }
export interface OfferRow { external_id: string; number: string; number_code: string; brand: string | null; name: string; barcode: string | null; image_url: string | null
  purchase_price: number; retail_price: number; stock: Array<{ w: string; q: number }>; total_qty: number
  /** 25.11.2026: опис і категорія від постачальника (GPL дає їх у прайсі; Омега — ні). */
  description?: string | null; category_name?: string | null }

/** Залишок Омеги — рядок: «1», «>10», «10+», «4,000». Невідоме — 0. */
export function restQty(value: unknown): number {
  const match = String(value ?? '').replace(',', '.').match(/\d+(?:\.\d+)?/)
  return match ? Math.max(0, Math.floor(Number(match[0]))) : 0
}

/** Рядок прайсу Омеги → товар під замовлення. Без артикула, назви чи ціни — пропускаємо. */
export function omegaOffer(item: OmegaItem, retail: (purchase: number) => number): OfferRow | null {
  const external = String(item.ProductId ?? item.Card ?? '').trim()
  const number = String(item.Number ?? '').trim().slice(0, 120)
  const name = String(item.DescriptionUkr || item.Description || '').trim().slice(0, 400)
  const purchase = kopecks(item.Price)
  if (!external || !number || !code(number) || !name || !purchase) return null
  const stock = (item.Rests ?? []).map(rest => ({ w: String(rest.Key ?? '').trim().slice(0, 120), q: restQty(rest.Value) })).filter(rest => rest.w && rest.q > 0)
  const image = typeof item.ImageUrl === 'string' && /^https:\/\//.test(item.ImageUrl) ? item.ImageUrl.slice(0, 600) : null
  const barcode = String(item.BarCode ?? '').replace(/\s/g, '').slice(0, 64) || null
  return { external_id: external.slice(0, 80), number, number_code: code(number).slice(0, 120), brand: String(item.BrandDescription ?? '').trim().slice(0, 120) || null, name,
    barcode, image_url: image, purchase_price: purchase, retail_price: retail(purchase), stock, total_qty: stock.reduce((sum, rest) => sum + rest.q, 0) }
}

export interface OmegaDeps { fetchImpl?: typeof fetch }

export async function omegaCall<T>(path: string, key: string, body: Record<string, unknown>, deps: OmegaDeps = {}, timeoutMs = 120_000): Promise<T> {
  let response: Response
  try {
    response = await (deps.fetchImpl ?? fetch)(OMEGA_BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, Key: key }), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
  } catch { throw new AppError('SUPPLIER_UNREACHABLE', 'Омега не відповіла. Спробуйте пізніше.', 502) }
  const json = await response.json().then(value => value as T & { Success?: boolean; Errors?: Array<{ Description?: string; Error?: string }> }, () => null)
  if (!response.ok || !json) throw new AppError('SUPPLIER_REFUSED', `Омега відповіла з помилкою (код ${response.status}). Перевірте ключ.`, 502)
  if (json.Success === false) throw new AppError('SUPPLIER_REFUSED', 'Омега відмовила: ' + (json.Errors?.map(error => error.Description || error.Error).filter(Boolean).join('; ').slice(0, 200) || 'невідома причина'), 502)
  return json
}

export async function omegaAccount(key: string, deps: OmegaDeps = {}) {
  const answer = await omegaCall<{ Data?: { Access?: string; Subscription?: string } }>('/profile/account', key, {}, deps, 20_000)
  return { access: String(answer.Data?.Access ?? ''), subscription: String(answer.Data?.Subscription ?? '') }
}

export async function omegaPage(key: string, page: number, deps: OmegaDeps = {}) {
  const answer = await omegaCall<{ Result?: OmegaItem[]; Total?: number }>('/product/pricelist/paged', key, { From: page - 1, Count: OMEGA_PAGE_SIZE, AddSupplierRests: false, IsPrepay: false }, deps)
  // Never mark missing stock as zero following an empty or truncated response.
  const total = Number(answer.Total)
  const expected = Math.min(OMEGA_PAGE_SIZE, total - (page - 1) * OMEGA_PAGE_SIZE)
  if (!Number.isSafeInteger(total) || expected <= 0 || !Array.isArray(answer.Result) || answer.Result.length !== expected) {
    throw new Error('Омега: неповна сторінка прайсу')
  }
  return { items: answer.Result, total }
}

// ── Налаштування (власник) ─────────────────────────────────────────────────────────────────────

const hint = (key: string) => '…' + key.slice(-4)
/** Що показати про збережений доступ: кінець ключа (Омега) або логін (GPL) — пароль ніколи. */
function accessHint(provider: string, stored: string): string {
  if (provider !== 'gpl' && provider !== 'autotechnics' && provider !== 'elit') return hint(stored)
  try { const login = String(JSON.parse(stored)?.login ?? ''); return 'логін ' + (login.length > 4 ? login.slice(0, 3) + '…' + login.slice(-1) : '…') } catch { return '…' }
}

/**
 * 25.11.2026 (слово власника): «не видно, чи йде синхронізація зі складом — кружечок, що заповнюється зеленим,
 * і скільки лишилось у днях, годинах, хвилинах». Склади постачальника приходять одним прайсом, тож прогрес
 * складу — це прогрес проходу прайсу. Час — за фактичною швидкістю (а не за обіцянкою): прохід — від його початку,
 * черги кросів і опису — за кількістю оброблених за останню годину.
 */
export type LoadProgress = { fraction: number | null; eta_ms: number | null; loading: boolean; next_at: string | null; note?: string }
/** Розмір сторінки прайсу; для GPL — те саме, що GPL_PAGE_SIZE у supplierGpl.ts (перевіряє тест). */
export const PAGE_SIZE_BY_PROVIDER: Readonly<Record<string, number>> = { omega: OMEGA_PAGE_SIZE, gpl: 100, autotechnics: 5000 }

export function pricePassProgress(row: { provider: string; sync_page: number | null; sync_started_at: string | Date | null; last_full_sync_at: string | Date | null; total_offers: number | null; meta?: Record<string, unknown> | null }, now = Date.now()): LoadProgress {
  const pageSize = PAGE_SIZE_BY_PROVIDER[row.provider] ?? OMEGA_PAGE_SIZE
  const pages = row.total_offers && row.total_offers > 0 ? Math.max(1, Math.ceil(row.total_offers / pageSize)) : null
  // 04.12.2026: Автотехнікс саме качає повний прайс (до ~15 хв) — так і пишемо, а не «завантажено».
  const downloading = Date.parse(String(row.meta?.price_downloading_at ?? ''))
  if (!row.sync_started_at && Number.isFinite(downloading) && now - downloading < 15 * 60_000) return { fraction: null, eta_ms: null, loading: true, next_at: null, note: 'качається прайс' }
  if (!row.sync_started_at) {
    const last = row.last_full_sync_at ? new Date(row.last_full_sync_at).getTime() : null
    // Автотехнікс качає прайс раз на добу (supplierAutotechnicsPrice.ts, PRICE_EVERY_MS), решта — раз на 3 год.
    const every = row.provider === 'autotechnics' ? 24 * 3_600_000 : FULL_PASS_EVERY_MS
    return { fraction: last ? 1 : 0, eta_ms: null, loading: false, next_at: last ? new Date(last + every).toISOString() : null }
  }
  const done = Math.max(0, Number(row.sync_page ?? 1) - 1)
  if (!pages) return { fraction: null, eta_ms: null, loading: true, next_at: null }
  const fraction = Math.min(1, done / pages)
  const elapsed = now - new Date(row.sync_started_at).getTime()
  const eta = done > 0 && elapsed > 0 ? Math.max(0, Math.round(elapsed / done * (pages - done))) : null
  return { fraction, eta_ms: eta, loading: true, next_at: null }
}

export function queueProgress(done: number, total: number, perLastHour: number): LoadProgress {
  if (!total) return { fraction: null, eta_ms: null, loading: false, next_at: null }
  const left = Math.max(0, total - done)
  const fraction = Math.min(1, done / total)
  return { fraction, eta_ms: left === 0 ? 0 : perLastHour > 0 ? Math.round(left / perLastHour * 3_600_000) : null, loading: left > 0, next_at: null }
}

/**
 * 26.11.2026 (фото власника: «написано “завантажено”, хоча кроси ще вантажаться, фото теж»): у заголовку постачальника —
 * загальний стан УСІХ завантажень. Частка — середня по частинах, що мають частку; «вантажиться», якщо хоч щось
 * вантажиться; час — найдовший із відомих.
 */
export function overallProgress(parts: ReadonlyArray<LoadProgress | undefined>): LoadProgress {
  const known = parts.filter((part): part is LoadProgress => Boolean(part))
  const withFraction = known.filter(part => part.fraction != null)
  const loading = known.filter(part => part.loading)
  const etas = loading.map(part => part.eta_ms).filter((eta): eta is number => eta != null)
  return {
    fraction: withFraction.length ? withFraction.reduce((sum, part) => sum + (part.fraction as number), 0) / withFraction.length : null,
    eta_ms: etas.length ? Math.max(...etas) : null,
    loading: loading.length > 0,
    next_at: loading.length ? null : known.map(part => part.next_at).filter(Boolean).sort()[0] ?? null,
  }
}

/** Фото Омеги — для товарів у наявності. 26.11.2026: поки кроси вантажаться, фото йдуть разом із ними (ліміт ділиться). */
export function photoProgress(row: { photos_enabled?: boolean; photos_total?: number; photos_done?: number; photos_hour?: number }, crosses: LoadProgress): LoadProgress {
  const base = queueProgress(row.photos_done ?? 0, row.photos_total ?? 0, row.photos_hour ?? 0)
  if (!row.photos_enabled) return { ...base, loading: false, eta_ms: null, note: 'вимкнено' }
  if (base.loading && crosses.loading) return { ...base, note: 'разом із кросами, повільніше' }
  return base
}

/** Хід усіх завантажень постачальника: прайс і склади; для Омеги ще кроси, опис і фото (у GPL фото й опис — у прайсі). */
export function connectionProgress(row: any): { overall: LoadProgress; price: LoadProgress; crosses?: LoadProgress; details?: LoadProgress; photos?: LoadProgress } {
  const price = pricePassProgress(row)
  // 04.12.2026: в Автотехнікса кроси качаються фоном по всіх товарах — показуємо їх хід так само, як в Омеги.
  if (row.provider === 'autotechnics') {
    const crosses = queueProgress(row.crosses_done ?? 0, row.offers ?? 0, row.crosses_hour ?? 0)
    return { overall: overallProgress([price, crosses]), price, crosses }
  }
  if (row.provider !== 'omega') return { overall: price, price }
  const crosses = queueProgress(row.crosses_done ?? 0, row.offers ?? 0, row.crosses_hour ?? 0)
  const details = queueProgress(row.details_done ?? 0, row.offers ?? 0, row.details_hour ?? 0)
  const photos = photoProgress(row, crosses)
  return { overall: overallProgress([price, crosses, details, row.photos_enabled ? photos : undefined]), price, crosses, details, photos }
}

export async function listConnections(tenantId: string) {
  const { rows } = await pool.query(
    `SELECT c.id, c.provider, c.name, c.api_key, c.meta, c.enabled, c.supplier_id, c.sync_page, c.sync_started_at, c.last_full_sync_at, c.last_error, c.total_offers, c.updated_at,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id)::int AS offers,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND o.product_id IS NOT NULL)::int AS linked,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND o.crosses_checked_at IS NOT NULL)::int AS crosses_done,
            (SELECT count(*) FROM supplier_offer_crosses x WHERE x.connection_id = c.id)::int AS crosses_total,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND o.details_checked_at IS NOT NULL)::int AS details_done,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND o.crosses_checked_at > now() - interval '1 hour')::int AS crosses_hour,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND o.details_checked_at > now() - interval '1 hour')::int AS details_hour,
            c.photos_enabled,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND o.total_qty > 0)::int AS photos_total,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND o.total_qty > 0 AND (o.image_url IS NOT NULL OR o.photo_checked_at IS NOT NULL))::int AS photos_done,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND o.photo_checked_at > now() - interval '1 hour')::int AS photos_hour,
            -- 26.11.2026 (власник: «показати лише фото, товари, кроси, опис — що є і що дає сайту»): скільки товарів уже з фото й з описом.
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND o.image_url IS NOT NULL)::int AS photos_have,
            (SELECT count(*) FROM supplier_offers o WHERE o.connection_id = c.id AND COALESCE(o.description, '') <> '')::int AS descriptions
       FROM supplier_api_connections c WHERE c.tenant_id = $1 ORDER BY c.created_at`, [tenantId])
  const warehouses = (await pool.query('SELECT id, connection_id, code, name, city, days_to_ship, is_active FROM supplier_warehouses WHERE tenant_id = $1 ORDER BY name', [tenantId])).rows
  return rows.map((row: any) => ({
    id: row.id, provider: row.provider, name: row.name, key_hint: accessHint(String(row.provider), String(row.api_key)), enabled: row.enabled, supplier_id: row.supplier_id,
    meta: row.meta && typeof row.meta === 'object' ? row.meta : {},
    syncing: Boolean(row.sync_started_at), sync_page: row.sync_page, last_full_sync_at: row.last_full_sync_at ? new Date(row.last_full_sync_at).toISOString() : null,
    last_error: row.last_error, total_offers: row.total_offers, offers: row.offers, linked: row.linked,
    crosses_done: row.crosses_done ?? 0, crosses_total: row.crosses_total ?? 0, details_done: row.details_done ?? 0,
    photos_have: row.photos_have ?? 0, descriptions: row.descriptions ?? 0,
    progress: connectionProgress(row),
    warehouses: warehouses.filter((w: any) => w.connection_id === row.id).map((w: any) => ({ id: w.id, code: w.code, name: w.name, city: w.city, days_to_ship: w.days_to_ship, is_active: w.is_active })),
  }))
}

export const connectionSchema = z.union([
  z.object({
    provider: z.literal('omega'),
    name: z.string().trim().min(1).max(80).default('Омега'),
    api_key: z.string().trim().min(8).max(200).regex(/^[A-Za-z0-9_-]+$/).optional(),
    enabled: z.boolean().default(true),
    supplier_id: z.string().guid().nullable().optional(),
  }).strict(),
  // 25.11.2026: GPL входить логіном і паролем; зберігаються лише на сервері, назад не віддаються.
  z.object({
    provider: z.literal('gpl'),
    name: z.string().trim().min(1).max(80).default('GPL'),
    login: z.string().trim().min(2).max(120).optional(),
    password: z.string().min(4).max(200).optional(),
    enabled: z.boolean().default(true),
    supplier_id: z.string().guid().nullable().optional(),
  }).strict(),
  // 03.12.2026: Автотехнікс (api.ad.ua) — теж логін і пароль; живий пошук за номером (supplierAutotechnics.ts).
  z.object({
    provider: z.literal('autotechnics'),
    name: z.string().trim().min(1).max(80).default('Автотехнікс'),
    login: z.string().trim().min(2).max(120).optional(),
    password: z.string().min(4).max(200).optional(),
    enabled: z.boolean().default(true),
    supplier_id: z.string().guid().nullable().optional(),
  }).strict(),
  // 06.12.2026: Еліт (eConnector) — логін і пароль каталогу eCAT; ціни й залишки за номерами (supplierElit.ts).
  z.object({
    provider: z.literal('elit'),
    name: z.string().trim().min(1).max(80).default('Еліт'),
    login: z.string().trim().min(2).max(120).optional(),
    password: z.string().min(4).max(200).optional(),
    enabled: z.boolean().default(true),
    supplier_id: z.string().guid().nullable().optional(),
  }).strict(),
])

/** Зберегти підключення. Ключ перевіряємо в Омеги ДО запису — хибний ключ не затре робочий. */
export async function saveConnection(tenantId: string, userId: string, rawInput: z.infer<typeof connectionSchema>, deps: OmegaDeps = {}) {
  let input: { provider: 'omega' | 'gpl' | 'autotechnics' | 'elit'; name: string; enabled: boolean; supplier_id?: string | null; api_key?: string }
  let adToken: string | undefined
  if (rawInput.provider === 'elit') {
    if (Boolean(rawInput.login) !== Boolean(rawInput.password)) throw new AppError('VALIDATION_ERROR', 'Вкажіть і логін, і пароль Еліта', 422)
    let stored: string | undefined
    if (rawInput.login && rawInput.password) {
      // Логін і пароль перевіряємо в Еліта ДО запису — хибні не затруть робочі.
      const { elitCheck, ELIT_COMPANY } = await import('./supplierElit.js')
      await elitCheck({ login: rawInput.login, password: rawInput.password, company: ELIT_COMPANY }, deps)
      stored = JSON.stringify({ login: rawInput.login, password: rawInput.password, company: ELIT_COMPANY })
    }
    input = { provider: 'elit', name: rawInput.name, enabled: rawInput.enabled, supplier_id: rawInput.supplier_id, api_key: stored }
  } else if (rawInput.provider === 'autotechnics') {
    if (Boolean(rawInput.login) !== Boolean(rawInput.password)) throw new AppError('VALIDATION_ERROR', 'Вкажіть і логін, і пароль Автотехнікса', 422)
    let stored: string | undefined
    if (rawInput.login && rawInput.password) {
      // Логін і пароль перевіряємо в Автотехнікса ДО запису — хибні не затруть робочі.
      const { autotechnicsLogin } = await import('./supplierAutotechnics.js')
      adToken = (await autotechnicsLogin({ login: rawInput.login, password: rawInput.password }, deps)).token
      stored = JSON.stringify({ login: rawInput.login, password: rawInput.password })
    }
    input = { provider: 'autotechnics', name: rawInput.name, enabled: rawInput.enabled, supplier_id: rawInput.supplier_id, api_key: stored }
  } else if (rawInput.provider === 'gpl') {
    if (Boolean(rawInput.login) !== Boolean(rawInput.password)) throw new AppError('VALIDATION_ERROR', 'Вкажіть і логін, і пароль GPL', 422)
    let stored: string | undefined
    if (rawInput.login && rawInput.password) {
      // Логін і пароль перевіряємо в GPL ДО запису — хибні не затруть робочі.
      const { gplLogin } = await import('./supplierGpl.js')
      await gplLogin({ login: rawInput.login, password: rawInput.password }, deps)
      stored = JSON.stringify({ login: rawInput.login, password: rawInput.password })
    }
    input = { provider: 'gpl', name: rawInput.name, enabled: rawInput.enabled, supplier_id: rawInput.supplier_id, api_key: stored }
  } else {
    if (rawInput.api_key) {
      const account = await omegaAccount(rawInput.api_key, deps)
      if (!account.access) throw new AppError('SUPPLIER_REFUSED', 'Омега не прийняла ключ', 422)
    }
    input = rawInput
  }
  const existing = (await pool.query('SELECT id FROM supplier_api_connections WHERE tenant_id = $1 AND provider = $2', [tenantId, input.provider])).rows[0]
  if (!existing && !input.api_key) throw new AppError('VALIDATION_ERROR', 'Вкажіть ключ API', 422)
  if (existing) {
    await pool.query(`UPDATE supplier_api_connections SET name = $3, enabled = $4, supplier_id = $5, api_key = COALESCE($6, api_key), last_error = CASE WHEN $6 IS NULL THEN last_error END, updated_at = now()
                       WHERE tenant_id = $1 AND id = $2`, [tenantId, existing.id, input.name, input.enabled, input.supplier_id ?? null, input.api_key ?? null])
  } else {
    await pool.query(`INSERT INTO supplier_api_connections (tenant_id, provider, name, api_key, enabled, supplier_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenantId, input.provider, input.name, input.api_key, input.enabled, input.supplier_id ?? null, userId])
  }
  if (input.provider === 'autotechnics' && input.api_key) {
    // Склади з назвами — одразу (одна відповідь Автотехнікса); не вийшло — назви підтягнуться з першими знайденими товарами.
    const saved = (await pool.query(`SELECT id, tenant_id, api_key FROM supplier_api_connections WHERE tenant_id = $1 AND provider = 'autotechnics'`, [tenantId])).rows[0]
    if (saved) {
      const { saveAutotechnicsLocations } = await import('./supplierAutotechnics.js')
      await saveAutotechnicsLocations(saved, deps, adToken).catch(() => undefined)
    }
  }
  return listConnections(tenantId)
}

export async function removeConnection(tenantId: string, id: string) {
  await pool.query('DELETE FROM supplier_api_connections WHERE tenant_id = $1 AND id = $2', [tenantId, id])
  return listConnections(tenantId)
}

export const warehouseSchema = z.object({ days_to_ship: z.number().int().min(0).max(60).nullable(), is_active: z.boolean() }).strict()
export async function saveWarehouse(tenantId: string, id: string, input: z.infer<typeof warehouseSchema>) {
  const { rowCount } = await pool.query('UPDATE supplier_warehouses SET days_to_ship = $3, is_active = $4 WHERE tenant_id = $1 AND id = $2', [tenantId, id, input.days_to_ship, input.is_active])
  if (!rowCount) throw new AppError('NOT_FOUND', 'Склад не знайдено', 404)
  // Сайт бачить зміну строку за часом оновлення товарів цього постачальника.
  await pool.query(`UPDATE supplier_offers o SET updated_at = now() FROM supplier_warehouses w
     WHERE w.id = $2 AND w.tenant_id = $1 AND o.connection_id = w.connection_id AND o.stock @> jsonb_build_array(jsonb_build_object('w', w.code))`, [tenantId, id])
  return listConnections(tenantId)
}

// ── Завантаження прайсу ────────────────────────────────────────────────────────────────────────

export async function retailFor(tenantId: string) {
  const settings = (await pool.query('SELECT markup_rules, price_rounding_enabled, price_rounding_step, price_rounding_dir FROM shop_settings WHERE tenant_id = $1 LIMIT 1', [tenantId])).rows[0]
  const rules = (Array.isArray(settings?.markup_rules) ? settings.markup_rules : []) as MarkupRule[]
  const rounding = roundingFromSettings(settings)
  // Ніколи не нижче закупки (правило власника): без правил — +30%.
  return (purchase: number) => Math.max(purchase, applyMarkup(purchase, rules, 30, rounding))
}

/**
 * Ціна продажу — для КОЖНОГО товару КОЖНОГО постачальника (слово власника 24.11.2026: «для всіх товарів від постачальників,
 * які не в нас лежать, бо підключатиму багато різних постачальників по API»). Рахується тут, у спільному місці запису,
 * а не в розборі прайсу окремого постачальника: новий постачальник не може записати товар без ціни продажу чи з ціною
 * нижче закупки, хоч би що повернув його розбір. Товар без закупівельної ціни не записується взагалі.
 */
export function pricedOffers(offers: readonly OfferRow[], retail: (purchase: number) => number): OfferRow[] {
  return offers.filter(offer => Number.isFinite(offer.purchase_price) && offer.purchase_price > 0)
    .map(offer => ({ ...offer, retail_price: Math.max(offer.purchase_price, Math.round(retail(offer.purchase_price)) || 0) }))
}

/**
 * 27.11.2026: рядок товару постачальника переписується лише коли щось справді змінилось. Раніше кожен прохід прайсу
 * переписував усі рядки заради позначки seen_at (Омега — 80 тис. рядків кожні 3 год, на таблиці 11 індексів): це вичерпало
 * запас дискових операцій бази, і сайт, веб та каса чекали хвилинами. Позначка «бачили» тепер у supplier_offer_seen.
 */
export const OFFER_CHANGED_ONLY = `WHERE supplier_offers.number IS DISTINCT FROM EXCLUDED.number OR supplier_offers.number_code IS DISTINCT FROM EXCLUDED.number_code
        OR supplier_offers.brand IS DISTINCT FROM EXCLUDED.brand OR supplier_offers.name IS DISTINCT FROM EXCLUDED.name OR supplier_offers.barcode IS DISTINCT FROM EXCLUDED.barcode
        OR supplier_offers.purchase_price IS DISTINCT FROM EXCLUDED.purchase_price OR supplier_offers.retail_price IS DISTINCT FROM EXCLUDED.retail_price
        OR supplier_offers.stock IS DISTINCT FROM EXCLUDED.stock OR supplier_offers.total_qty IS DISTINCT FROM EXCLUDED.total_qty
        OR (supplier_offers.photo_saved_at IS NULL AND EXCLUDED.image_url IS NOT NULL AND supplier_offers.image_url IS DISTINCT FROM EXCLUDED.image_url)
        OR (EXCLUDED.description IS NOT NULL AND supplier_offers.description IS DISTINCT FROM EXCLUDED.description)
        OR (EXCLUDED.category_name IS NOT NULL AND supplier_offers.category_name IS DISTINCT FROM EXCLUDED.category_name)`

/**
 * 27.11.2026: скільки рядків за один раз міняють привʼязка до карток і авто-категорії наприкінці проходу прайсу. Було «усе,
 * що змінилось, пачками по 5000» — після великого оновлення в постачальника це десятки тисяч записів поспіль. Решта
 * доробляється наступного проходу (кожні 3 год) — це доповнення, а не термінова робота.
 */
export const AFTER_PASS_CHUNK = 1000
export const AFTER_PASS_MAX = 3000

export async function writeOffers(tenantId: string, connectionId: string, rawOffers: OfferRow[], retail: (purchase: number) => number) {
  const offers = pricedOffers(rawOffers, retail)
  if (!offers.length) return
  await pool.query(
    `INSERT INTO supplier_offers (tenant_id, connection_id, external_id, number, number_code, brand, name, barcode, image_url, purchase_price, retail_price, stock, total_qty, description, category_name, seen_at, updated_at)
     SELECT $1, $2, x.external_id, x.number, x.number_code, x.brand, x.name, x.barcode, x.image_url, x.purchase_price, x.retail_price, x.stock, x.total_qty, x.description, x.category_name, now(), now()
       FROM jsonb_to_recordset($3::jsonb) AS x(external_id text, number text, number_code text, brand text, name text, barcode text, image_url text,
            purchase_price bigint, retail_price bigint, stock jsonb, total_qty int, description text, category_name text)
     ON CONFLICT (connection_id, external_id) DO UPDATE SET
       number = EXCLUDED.number, number_code = EXCLUDED.number_code, brand = EXCLUDED.brand, name = EXCLUDED.name, barcode = EXCLUDED.barcode,
       image_url = CASE WHEN supplier_offers.photo_saved_at IS NOT NULL THEN supplier_offers.image_url ELSE COALESCE(EXCLUDED.image_url, supplier_offers.image_url) END, purchase_price = EXCLUDED.purchase_price, retail_price = EXCLUDED.retail_price,
       stock = EXCLUDED.stock, total_qty = EXCLUDED.total_qty, seen_at = now(),
       description = COALESCE(EXCLUDED.description, supplier_offers.description), category_name = COALESCE(EXCLUDED.category_name, supplier_offers.category_name),
       -- Час змінюємо лише коли змінилось те, що бачить сайт: так сайт забирає справжні зміни, а не весь прайс щогодини.
       updated_at = CASE WHEN supplier_offers.retail_price IS DISTINCT FROM EXCLUDED.retail_price OR supplier_offers.stock IS DISTINCT FROM EXCLUDED.stock
                           OR supplier_offers.name IS DISTINCT FROM EXCLUDED.name THEN now() ELSE supplier_offers.updated_at END
     ${OFFER_CHANGED_ONLY}`,
    [tenantId, connectionId, JSON.stringify(offers)],
  )
  // «Бачили в цьому проході» — у вузькій таблиці: за цим у кінці проходу видно, чого в постачальника вже немає.
  await pool.query(
    `INSERT INTO supplier_offer_seen (connection_id, external_id, seen_at) SELECT $1, x, now() FROM (SELECT DISTINCT unnest($2::text[]) AS x) ids
     ON CONFLICT (connection_id, external_id) DO UPDATE SET seen_at = now()`,
    [connectionId, offers.map(offer => offer.external_id)])
  const warehouses = [...new Set(offers.flatMap(offer => offer.stock.map(rest => rest.w)))]
  if (warehouses.length) await pool.query(
    `INSERT INTO supplier_warehouses (tenant_id, connection_id, code, name, city)
     SELECT $1, $2, w, w, ($4::text[])[i] FROM unnest($3::text[]) WITH ORDINALITY AS t(w, i) ON CONFLICT (connection_id, code) DO NOTHING`,
    [tenantId, connectionId, warehouses, warehouses.map(warehouseCity)])
}

/**
 * Чи той самий це товар: наша картка і товар постачальника. Лише однозначний збіг І той самий бренд:
 *  - артикул картки = номер постачальника, або номер (від 6 знаків) стоїть окремим словом у назві картки;
 *  - бренд постачальника — бренд картки або є в її назві. Без бренду не привʼязуємо: на пробі «28.0110» Adriauto
 *    лягав у подовжувач HANS «2801-10».
 */
export function matchOffers(ours: Array<{ id: string; sku: string; name: string; brand: string | null }>, offers: Array<{ external_id: string; number_code: string; brand: string | null }>): Map<string, string> {
  const bySku = new Map<string, string[]>(), byToken = new Map<string, string[]>()
  const cards = new Map<string, { brand: string; name: string }>()
  const add = (map: Map<string, string[]>, key: string, id: string) => { if (!key) return; const ids = map.get(key); if (ids) { if (!ids.includes(id)) ids.push(id) } else map.set(key, [id]) }
  for (const card of ours) {
    cards.set(card.id, { brand: code(card.brand), name: code(card.name) })
    add(bySku, code(card.sku), card.id)
    for (const token of String(card.name).split(/\s+/)) { const key = code(token); if (key.length >= 6 && /\d/.test(key)) add(byToken, key, card.id) }
  }
  const links = new Map<string, string>()
  for (const offer of offers) {
    const brand = code(offer.brand)
    if (brand.length < 2 || !offer.number_code) continue
    const found = new Set<string>([...(bySku.get(offer.number_code) ?? []), ...(offer.number_code.length >= 6 ? byToken.get(offer.number_code) ?? [] : [])])
    const fitting = [...found].filter(id => { const card = cards.get(id)!; return card.brand === brand || card.name.includes(brand) })
    if (fitting.length === 1) links.set(offer.external_id, fitting[0])
  }
  return links
}

/**
 * Привʼязати товари постачальника до наших карток (у памʼяті сервера: 17 тис. карток × 80 тис. товарів запитом до бази
 * не вкладались у час — 24.11.2026 перший прохід через це не завершувався). Карткою складу товар не стає.
 */
export async function linkOffers(tenantId: string, connectionId: string) {
  const ours = (await pool.query(`SELECT p.id, p.sku, p.name, b.name AS brand FROM products p LEFT JOIN brands b ON b.id = p.brand_id AND b.tenant_id = p.tenant_id
     WHERE p.tenant_id = $1 AND p.deleted_at IS NULL AND p.is_active`, [tenantId])).rows
  const offers = (await pool.query('SELECT external_id, number_code, brand, product_id FROM supplier_offers WHERE connection_id = $1', [connectionId])).rows
  const links = matchOffers(ours, offers)
  const changes = offers.filter((offer: any) => (links.get(offer.external_id) ?? null) !== (offer.product_id ?? null))
    .map((offer: any) => ({ external_id: offer.external_id as string, product_id: links.get(offer.external_id) ?? null }))
  const now = changes.slice(0, AFTER_PASS_MAX)
  for (let from = 0; from < now.length; from += AFTER_PASS_CHUNK) {
    await pool.query(`UPDATE supplier_offers o SET product_id = x.product_id FROM jsonb_to_recordset($2::jsonb) AS x(external_id text, product_id uuid)
       WHERE o.connection_id = $1 AND o.external_id = x.external_id`, [connectionId, JSON.stringify(now.slice(from, from + AFTER_PASS_CHUNK))])
  }
  return { linked: links.size, changed: now.length, postponed: changes.length - now.length }
}

/**
 * Розкласти товари постачальника по наших категоріях (рішення власника 24.11.2026). Модель вчиться на наших картках;
 * невпевнене — без категорії. Категорію, поставлену людиною ('manual') чи помічником за правилом виду ('ai', 26.11.2026), не чіпаємо.
 */
export async function categorizeOffers(tenantId: string, connectionId: string) {
  const products = (await pool.query('SELECT name, category_id FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND is_active AND category_id IS NOT NULL', [tenantId])).rows
  const model = learnCategories(products)
  const offers = (await pool.query(`SELECT external_id, name, category_id FROM supplier_offers WHERE connection_id = $1 AND COALESCE(category_source, '') NOT IN ('manual', 'ai')`, [connectionId])).rows
  const allChanges = offers.map((offer: any) => ({ external_id: offer.external_id as string, category_id: guessCategory(model, offer.name), before: offer.category_id as string | null }))
    .filter(change => change.category_id !== change.before)
  const changes = allChanges.slice(0, AFTER_PASS_MAX)
  for (let start = 0; start < changes.length; start += AFTER_PASS_CHUNK) {
    await pool.query(
      `UPDATE supplier_offers o SET category_id = x.category_id, category_source = CASE WHEN x.category_id IS NOT NULL THEN 'auto' WHEN o.category_source = 'ai_none' THEN 'ai_none' ELSE NULL END, updated_at = now()
         FROM jsonb_to_recordset($2::jsonb) AS x(external_id text, category_id uuid)
        WHERE o.connection_id = $1 AND o.external_id = x.external_id AND COALESCE(o.category_source, '') NOT IN ('manual', 'ai')`,
      [connectionId, JSON.stringify(changes.slice(start, start + AFTER_PASS_CHUNK).map(({ external_id, category_id }) => ({ external_id, category_id })))])
  }
  return { changed: changes.length, postponed: allChanges.length - changes.length, categorized: offers.length - allChanges.filter(change => !change.category_id).length }
}

/**
 * Дозвіл на один запит до постачальника. Лічильник — у базі, один на всі виклики сервера: два одночасні виклики
 * планувальника не перевищать ліміт удвох. false — на цю хвилину чи годину досить.
 */
export async function takeCall(connectionId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `UPDATE supplier_api_connections SET
        calls_hour_start = CASE WHEN calls_hour_start IS NULL OR calls_hour_start < now() - interval '1 hour' THEN now() ELSE calls_hour_start END,
        calls_hour_count = CASE WHEN calls_hour_start IS NULL OR calls_hour_start < now() - interval '1 hour' THEN 1 ELSE calls_hour_count + 1 END,
        calls_minute_start = CASE WHEN calls_minute_start IS NULL OR calls_minute_start < now() - interval '1 minute' THEN now() ELSE calls_minute_start END,
        calls_minute_count = CASE WHEN calls_minute_start IS NULL OR calls_minute_start < now() - interval '1 minute' THEN 1 ELSE calls_minute_count + 1 END
      WHERE id = $1
        AND (calls_hour_start IS NULL OR calls_hour_start < now() - interval '1 hour' OR calls_hour_count < $2)
        AND (calls_minute_start IS NULL OR calls_minute_start < now() - interval '1 minute' OR calls_minute_count < $3)
      RETURNING id`, [connectionId, CALLS_PER_HOUR, CALLS_PER_MINUTE])
  return rows.length > 0
}

/** Фото товару з Омеги: байти JPEG/PNG або null (фото немає). Один запит. */
export async function omegaImage(key: string, productId: string, deps: OmegaDeps = {}): Promise<{ bytes: Buffer; type: string } | null> {
  if (!/^-?\d{1,18}$/.test(productId)) return null
  let response: Response
  try {
    response = await (deps.fetchImpl ?? fetch)(OMEGA_BASE + '/product/image', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ProductId: Number(productId), Number: 1, Key: key }), redirect: 'error', signal: AbortSignal.timeout(30_000) })
  } catch { throw new AppError('SUPPLIER_UNREACHABLE', 'Омега не відповіла на запит фото', 502) }
  if (response.status === 429 || response.status === 403) throw new AppError('SUPPLIER_LIMIT', 'Омега обмежила запити', 502)
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!response.ok || !['image/jpeg', 'image/png'].includes(type)) return null
  const bytes = Buffer.from(await response.arrayBuffer())
  // Справжнє зображення за першими байтами й розумного розміру; інше — «фото немає».
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8, png = bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47
  if ((!jpeg && !png) || bytes.length < 500 || bytes.length > 1_000_000) return null
  return { bytes, type: jpeg ? 'image/jpeg' : 'image/png' }
}

export interface PhotoDeps extends OmegaDeps { upload?: (path: string, bytes: Buffer, type: string) => Promise<string> }

async function uploadPhoto(path: string, bytes: Buffer, type: string): Promise<string> {
  const { supabaseAdmin } = await import('../db/supabaseAdmin.js')
  const saved = await supabaseAdmin.storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType: type, upsert: true, cacheControl: '31536000' })
  if (saved.error) throw new Error('Сховище не прийняло фото: ' + saved.error.message)
  return supabaseAdmin.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl
}

/**
 * Порція фото: спершу товари, що збіглися з нашими картками, далі — з категорією, далі решта; у кожній групі — де більший
 * залишок. Товар без фото в Омеги позначаємо й не питаємо знову 30 днів. Зупиняється, щойно лічильник запитів каже «досить».
 */
export async function syncPhotosStep(connection: { id: string; tenant_id: string; api_key: string }, deps: PhotoDeps = {}, max = PHOTOS_PER_RUN) {
  const stored = Number((await pool.query('SELECT count(*)::int AS n FROM supplier_offers WHERE connection_id = $1 AND photo_saved_at IS NOT NULL', [connection.id])).rows[0]?.n) || 0
  if (stored >= PHOTO_STORAGE_CAP) return { saved: 0, none: 0, stopped: 'cap' as const }
  const { rows } = await pool.query(
    `SELECT external_id FROM supplier_offers
      WHERE connection_id = $1 AND image_url IS NULL AND total_qty > 0 AND (photo_checked_at IS NULL OR photo_checked_at < now() - interval '30 days')
      ORDER BY (product_id IS NOT NULL) DESC, (category_id IS NOT NULL) DESC, total_qty DESC, external_id LIMIT $2`, [connection.id, Math.min(max, PHOTO_STORAGE_CAP - stored)])
  let saved = 0, none = 0
  for (const row of rows) {
    if (!await takeCall(connection.id)) return { saved, none, stopped: 'limit' as const }
    const image = await omegaImage(connection.api_key, String(row.external_id), deps)
    if (!image) { none += 1; await pool.query('UPDATE supplier_offers SET photo_checked_at = now() WHERE connection_id = $1 AND external_id = $2', [connection.id, row.external_id]); continue }
    const path = connection.tenant_id + '/' + connection.id + '/' + String(row.external_id).replace(/[^0-9A-Za-z_-]/g, '_') + (image.type === 'image/png' ? '.png' : '.jpg')
    const url = await (deps.upload ?? uploadPhoto)(path, image.bytes, image.type)
    await pool.query('UPDATE supplier_offers SET image_url = $3, photo_checked_at = now(), photo_saved_at = now(), updated_at = now() WHERE connection_id = $1 AND external_id = $2', [connection.id, row.external_id, url])
    saved += 1
  }
  return { saved, none, stopped: null }
}

/** 26.11.2026: копій фото GPL за один прохід планувальника (раз на 5 хв) — лише для товарів, що збіглися з нашими картками. */
export const MIRROR_PHOTOS_PER_RUN = 20
const MIRROR_MAX_BYTES = 3 * 1024 * 1024
type MirrorDeps = { fetch?: typeof fetch; upload?: (path: string, bytes: Buffer, type: string) => Promise<string> }

/**
 * 26.11.2026, власник: «фото постачальників — у наші картки без фото». Фото GPL лежать на його хостингу без дозволу CORS:
 * головний ПК (вікно програми) їх не завантажить. Тому сервер копіює фото привʼязаних товарів у наше сховище — далі вони
 * йдуть у картки тим самим шляхом, що й фото Омеги (linkedOfferPhotos → головний ПК, лише картки без свого фото).
 * Не вдалось — позначаємо й не пробуємо 30 днів. Запитів до API GPL це не робить (лише його файлове сховище).
 */
export async function mirrorLinkedPhotosStep(connection: { id: string; tenant_id: string }, deps: MirrorDeps = {}, max = MIRROR_PHOTOS_PER_RUN) {
  const { rows } = await pool.query(
    `SELECT external_id, image_url FROM supplier_offers
      WHERE connection_id = $1 AND product_id IS NOT NULL AND image_url LIKE 'https://%' AND photo_saved_at IS NULL
        AND (photo_checked_at IS NULL OR photo_checked_at < now() - interval '30 days')
      ORDER BY total_qty DESC, external_id LIMIT $2`, [connection.id, max])
  let saved = 0, failed = 0
  for (const row of rows) {
    try {
      const response = await (deps.fetch ?? fetch)(String(row.image_url), { redirect: 'follow', signal: AbortSignal.timeout(20_000) })
      const type = (response.headers.get('content-type') ?? '').split(';')[0].trim()
      if (!response.ok || !/^image\/(jpeg|png|webp)$/.test(type)) throw new Error('не фото')
      const bytes = Buffer.from(await response.arrayBuffer())
      if (!bytes.length || bytes.length > MIRROR_MAX_BYTES) throw new Error('розмір')
      const extension = type === 'image/png' ? '.png' : type === 'image/webp' ? '.webp' : '.jpg'
      const path = connection.tenant_id + '/' + connection.id + '/' + String(row.external_id).replace(/[^0-9A-Za-z_-]/g, '_') + extension
      const url = await (deps.upload ?? uploadPhoto)(path, bytes, type)
      await pool.query('UPDATE supplier_offers SET image_url = $3, photo_checked_at = now(), photo_saved_at = now(), updated_at = now() WHERE connection_id = $1 AND external_id = $2', [connection.id, row.external_id, url])
      saved += 1
    } catch {
      failed += 1
      await pool.query('UPDATE supplier_offers SET photo_checked_at = now() WHERE connection_id = $1 AND external_id = $2', [connection.id, row.external_id])
    }
  }
  return { saved, failed }
}

/** Фото для НАШИХ карток, що збіглися з товарами постачальника: головний ПК ставить їх у картки без фото. */
export async function linkedOfferPhotos(tenantId: string, since: string | null) {
  const { rows } = await pool.query(
    `SELECT product_id, image_url, photo_saved_at FROM supplier_offers
      WHERE tenant_id = $1 AND product_id IS NOT NULL AND image_url IS NOT NULL AND photo_saved_at IS NOT NULL AND ($2::timestamptz IS NULL OR photo_saved_at > $2::timestamptz)
      ORDER BY photo_saved_at LIMIT 200`, [tenantId, since])
  return rows.map((row: any) => ({ program_product_id: row.product_id as string, full: String(row.image_url), found_at: new Date(row.photo_saved_at).toISOString() }))
}

/** Одна порція прайсу (до PAGES_PER_RUN сторінок). Наприкінці повного проходу — зниклі товари обнуляються. */
export async function syncConnectionStep(connection: { id: string; tenant_id: string; api_key: string; provider?: string; sync_page: number; sync_started_at: string | null; last_full_sync_at: string | null }, deps: OmegaDeps & { now?: number } = {}) {
  const now = deps.now ?? Date.now()
  if (!connection.sync_started_at && connection.last_full_sync_at && now - Date.parse(connection.last_full_sync_at) < FULL_PASS_EVERY_MS) return { ran: false }
  // 25.11.2026: GPL — свій прайс (логін → сторінки), той самий запис, привʼязка й завершення проходу.
  const gpl = connection.provider === 'gpl' ? await import('./supplierGpl.js') : null
  let gplToken: string | null = null
  const priceNames = new Set<string>()
  let purchaseName: string | null = null
  const passStarted = connection.sync_started_at ? new Date(connection.sync_started_at) : new Date(now)
  let page = connection.sync_started_at ? connection.sync_page : 1
  const retail = await retailFor(connection.tenant_id)
  let done = false, fetched = 0, total = 0
  try {
    for (let step = 0; step < PAGES_PER_RUN; step++) {
      // Ліміт запитів Омеги спільний для прайсу й фото: не дали дозволу — продовжимо з цієї ж сторінки наступного разу.
      if (!await takeCall(connection.id)) break
      if (gpl) {
        if (!gplToken) {
          gplToken = await gpl.gplLogin(gpl.gplCredentials(connection.api_key), deps)
          if (!await takeCall(connection.id)) break
        }
        const answer = await gpl.gplPage(gplToken, page, deps)
        total = answer.total
        for (const item of answer.items) for (const price of item.prices ?? []) if (price?.name) priceNames.add(String(price.name).slice(0, 80))
        purchaseName = answer.items.map(item => gpl.gplPurchase(item.prices).name).find(Boolean) ?? purchaseName
        const offers = answer.items.map(item => gpl.gplOffer(item)).filter((offer): offer is NonNullable<typeof offer> => Boolean(offer))
        await writeOffers(connection.tenant_id, connection.id, offers, retail)
        fetched += answer.items.length
        if (!answer.items.length || page >= answer.lastPage) { done = true; break }
        page += 1
        continue
      }
      const { items, total: reported } = await omegaPage(connection.api_key, page, deps)
      total = reported
      const offers = items.map(item => omegaOffer(item, retail)).filter((offer): offer is OfferRow => Boolean(offer))
      await writeOffers(connection.tenant_id, connection.id, offers, retail)
      fetched += items.length
      if (page * OMEGA_PAGE_SIZE >= reported) { done = true; break }
      page += 1
    }
  } catch (error) {
    await pool.query('UPDATE supplier_api_connections SET sync_page = $2, sync_started_at = $3, last_error = $4, updated_at = now() WHERE id = $1',
      [connection.id, page, passStarted.toISOString(), (error instanceof Error ? error.message : 'Помилка завантаження').slice(0, 500)])
    throw error
  }
  if (priceNames.size) await pool.query(`UPDATE supplier_api_connections SET meta = meta || jsonb_build_object('price_names', $2::jsonb, 'purchase_price_name', $3::text) WHERE id = $1`,
    [connection.id, JSON.stringify([...priceNames].slice(0, 20)), purchaseName])
  if (done) {
    // Чого в цьому проході не було — того в постачальника вже немає: залишок 0 (рядок лишається для історії й сайту).
    // «Бачили» — це або сам рядок записано в цьому проході (новий чи змінений), або позначка у supplier_offer_seen.
    await pool.query(`UPDATE supplier_offers o SET stock = '[]'::jsonb, total_qty = 0, updated_at = now() WHERE o.connection_id = $1 AND o.seen_at < $2 AND o.total_qty > 0
        AND NOT EXISTS (SELECT 1 FROM supplier_offer_seen s WHERE s.connection_id = o.connection_id AND s.external_id = o.external_id AND s.seen_at >= $2)`, [connection.id, passStarted.toISOString()])
    // Привʼязка й категорії — доповнення: їх збій не має лишати прохід прайсу незавершеним (причина — в last_error).
    let afterError: string | null = null
    try { await linkOffers(connection.tenant_id, connection.id) } catch (error) { afterError = 'Привʼязка до карток: ' + (error instanceof Error ? error.message : 'помилка') }
    try { await categorizeOffers(connection.tenant_id, connection.id) } catch (error) { afterError = (afterError ? afterError + '; ' : '') + 'Категорії: ' + (error instanceof Error ? error.message : 'помилка') }
    await pool.query(`UPDATE supplier_api_connections SET sync_page = 1, sync_started_at = NULL, last_full_sync_at = now(), last_error = $3, total_offers = COALESCE($2, total_offers), updated_at = now() WHERE id = $1`, [connection.id, total || null, afterError ? afterError.slice(0, 500) : null])
  } else {
    await pool.query('UPDATE supplier_api_connections SET sync_page = $2, sync_started_at = $3, last_error = NULL, total_offers = COALESCE($4, total_offers), updated_at = now() WHERE id = $1', [connection.id, page, passStarted.toISOString(), total || null])
  }
  return { ran: true, fetched, page, done, total }
}

/** Виклик планувальника: по одній порції для кожного увімкненого підключення. */
export async function runSupplierSync(deps: OmegaDeps = {}) {
  const { rows } = await pool.query('SELECT id, tenant_id, provider, api_key, meta, sync_page, sync_started_at, last_full_sync_at, photos_enabled FROM supplier_api_connections WHERE enabled ORDER BY updated_at LIMIT 5')
  const results = []
  for (const row of rows) {
    // 06.12.2026: в Еліта прайсу немає зовсім — оновлення знайденого й набір бази за номерами (supplierElit.ts).
    if (row.provider === 'elit') {
      try {
        const { elitSyncStep } = await import('./supplierElit.js')
        const retail = await retailFor(row.tenant_id)
        const write = (tenantId: string, connectionId: string, offers: OfferRow[]) => writeOffers(tenantId, connectionId, offers, retail)
        const after = { link: () => linkOffers(row.tenant_id, row.id), categorize: () => categorizeOffers(row.tenant_id, row.id) }
        results.push({ id: row.id, ...(await elitSyncStep(row, write, after, deps)) })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'error'
        await pool.query('UPDATE supplier_api_connections SET last_error = $2, updated_at = now() WHERE id = $1', [row.id, message.slice(0, 500)]).catch(() => undefined)
        results.push({ id: row.id, error: message })
      }
      continue
    }
    // 03.12.2026: у Автотехнікса прайсу сторінками немає (повний — 50+ МБ одним файлом).
    // 04.12.2026 (власник: «хай вантажить увесь прайс»): раз на добу прайс качається у фоні функції (keepAlive — щоб не
    // тримати планувальник), далі щоразу записується одна частина; товари наших карток оновлюються частіше; кроси — фоном.
    if (row.provider === 'autotechnics') {
      try {
        const { refreshAutotechnicsStep } = await import('./supplierAutotechnics.js')
        const price = await import('./supplierAutotechnicsPrice.js')
        const { syncAutotechnicsCrossesStep } = await import('./supplierAutotechnicsCrosses.js')
        const retail = await retailFor(row.tenant_id)
        const write = (tenantId: string, connectionId: string, offers: OfferRow[]) => writeOffers(tenantId, connectionId, offers, retail)
        const after = { link: () => linkOffers(row.tenant_id, row.id), categorize: () => categorizeOffers(row.tenant_id, row.id) }
        const result: Record<string, unknown> = { id: row.id }
        if (price.priceDownloadDue(row) && await price.claimPriceDownload(row.id)) {
          const { keepAlive } = await import('../lib/keepAlive.js')
          keepAlive(price.downloadAutotechnicsPrice(row, deps))
          result.price = 'downloading'
        } else if (row.sync_started_at) result.price = await price.processPriceStep(row, write, after, deps)
        result.refreshed = await refreshAutotechnicsStep(row, write, after, deps)
        // Збій кросів не ламає решту (прайс і оновлення вже пройшли); причина — у відповіді планувальника.
        try { result.crosses = await syncAutotechnicsCrossesStep(row, write, deps) } catch (error) { result.crosses_error = error instanceof Error ? error.message : 'error' }
        // 05.12.2026: товари з каталожним номером «0» отримують справжній номер малими порціями (supplierAutotechnicsNumbers.ts).
        try {
          const { fixAutotechnicsZeroNumbersStep } = await import('./supplierAutotechnicsNumbers.js')
          result.numbers_fixed = await fixAutotechnicsZeroNumbersStep(row)
        } catch (error) { result.numbers_error = error instanceof Error ? error.message : 'error' }
        results.push(result)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'error'
        await pool.query('UPDATE supplier_api_connections SET last_error = $2, updated_at = now() WHERE id = $1', [row.id, message.slice(0, 500)]).catch(() => undefined)
        results.push({ id: row.id, error: message })
      }
      continue
    }
    try { results.push({ id: row.id, ...(await syncConnectionStep({ ...row, sync_started_at: row.sync_started_at ? new Date(row.sync_started_at).toISOString() : null,
      last_full_sync_at: row.last_full_sync_at ? new Date(row.last_full_sync_at).toISOString() : null }, deps)) }) }
    catch (error) { results.push({ id: row.id, error: error instanceof Error ? error.message : 'error' }) }
    // Кроси, опис і фото — методи API Омеги; у GPL їх немає (аналоги для GPL беруться з кросів Омеги за артикулом).
    if (row.provider === 'gpl') {
      // 26.11.2026: прохід прайсу GPL триває кілька діб — привʼязуємо до наших карток і по дорозі (кожні ~400 сторінок),
      // а не лише в кінці; далі сервер копіює фото привʼязаних товарів у наше сховище (для карток без фото).
      const after = Number((results.at(-1) as { page?: number } | undefined)?.page) || 0
      if (after && Math.floor(after / GPL_LINK_EVERY_PAGES) > Math.floor((Number(row.sync_page) || 0) / GPL_LINK_EVERY_PAGES)) {
        try { results.push({ id: row.id, linked: await linkOffers(row.tenant_id, row.id) }) } catch (error) { results.push({ id: row.id, link_error: error instanceof Error ? error.message : 'error' }) }
      }
      try { results.push({ id: row.id, mirrored: await mirrorLinkedPhotosStep(row, deps as MirrorDeps) }) }
      catch (error) { results.push({ id: row.id, mirror_error: error instanceof Error ? error.message : 'error' }) }
      continue
    }
    if (row.provider !== 'omega') continue
    // 26.11.2026 (власник: «так, робіть усі рекомендації»): поки кроси не докачано, ліміт ділиться — кросам 10 запитів
    // за прохід, фото 8 (разом з описом 19 за хвилину, ≈230 за годину — у межах 20/хв і 250/год). Раніше фото чекали кроси ~2 тижні.
    const crossesLeft = await pool.query('SELECT 1 FROM supplier_offers WHERE connection_id = $1 AND crosses_checked_at IS NULL LIMIT 1', [row.id])
      .then(result => result.rows.length > 0, () => false)
    // 25.11.2026: кроси для наших карток — після прайсу, перед фото (кілька запитів за прохід, той самий лічильник).
    try {
      const { syncCrossesStep } = await import('./supplierCrosses.js')
      results.push({ id: row.id, crosses: await syncCrossesStep(row, deps, ...(crossesLeft && row.photos_enabled ? [SHARED_CROSSES_PER_RUN] : [])) })
    } catch (error) { results.push({ id: row.id, crosses_error: error instanceof Error ? error.message : 'error' }) }
    // 25.11.2026: опис (OE-номери, застосовність, характеристики) — пачкою, один запит за прохід.
    try {
      const { syncDetailsStep } = await import('./supplierDetails.js')
      results.push({ id: row.id, details: await syncDetailsStep(row, deps) })
    } catch (error) { results.push({ id: row.id, details_error: error instanceof Error ? error.message : 'error' }) }
    // Фото — після прайсу й лише в межах того самого лічильника запитів.
    if (row.photos_enabled) {
      try { results.push({ id: row.id, photos: await syncPhotosStep(row, deps, crossesLeft ? SHARED_PHOTOS_PER_RUN : PHOTOS_PER_RUN) }) }
      catch (error) { results.push({ id: row.id, photos_error: error instanceof Error ? error.message : 'error' }) }
    }
  }
  return results
}

/** «Оновити зараз»: наступний виклик планувальника почне повний прохід, не чекаючи години. */
export async function requestSyncNow(tenantId: string, id: string) {
  await pool.query('UPDATE supplier_api_connections SET last_full_sync_at = NULL WHERE tenant_id = $1 AND id = $2 AND sync_started_at IS NULL', [tenantId, id])
  return listConnections(tenantId)
}

// ── Пошук під замовлення ───────────────────────────────────────────────────────────────────────

/**
 * Пошук за артикулом (без знаків, точний або початок) — для бланка замовлення. Повертає склади з кількістю й строком,
 * роздрібну ціну; закупку — лише якщо withPurchase.
 */
export async function searchOffers(tenantId: string, query: string, withPurchase: boolean, deps: OmegaDeps = {}) {
  // 30.11.2026: «MANN W 79», «фільтр ман W79», «CTR CBKK-10» — номер шукаємо і без слів-виробників (supplierArticleQuery.ts).
  const { needles, brands } = articleQuery(query)
  if (!needles.length) return []
  // 03.12.2026: Автотехнікс — живий пошук: спершу питаємо його (знайдене записується в supplier_offers), далі — звичайний
  // пошук у базі. Аналоги, які Автотехнікс знайшов за OE-номером (інший номер), додаємо за їхніми кодами.
  const { autotechnicsLiveNeedles, liveAutotechnics } = await import('./supplierAutotechnics.js')
  const { liveElit } = await import('./supplierElit.js')
  const liveWrite = async (tenant: string, connectionId: string, offers: OfferRow[]) => writeOffers(tenant, connectionId, offers, await retailFor(tenant))
  // 06.12.2026: Еліт питаємо одночасно з Автотехніксом (кожен має свої 7 с); його знайдене — тим самим записом.
  const [live, elit] = await Promise.all([
    liveAutotechnics(tenantId, autotechnicsLiveNeedles(query, needles, brands), liveWrite, deps).catch(() => null),
    liveElit(tenantId, query, needles, liveWrite, deps).catch(() => null),
  ])
  let rows: any[] = []
  for (const needle of needles) {
    rows = await offersByNumber(tenantId, needle)
    if (rows.length) break
  }
  for (const found of [live, elit]) {
    const extra = found ? found.externalIds.filter(id => !rows.some(row => row.connection_id === found.connectionId && row.external_id === id)) : []
    if (!found || !extra.length || rows.length >= OFFER_LIMIT) continue
    rows = [...rows, ...(await pool.query(
      `SELECT ${OFFER_COLUMNS}
         FROM supplier_offers o JOIN supplier_api_connections c ON c.id = o.connection_id AND c.enabled
        WHERE o.tenant_id = $1 AND o.connection_id = $2 AND o.external_id = ANY($3::text[]) AND NOT o.hidden
        ORDER BY o.total_qty > 0 DESC, o.retail_price LIMIT ${OFFER_LIMIT}`, [tenantId, found.connectionId, extra])).rows].slice(0, OFFER_LIMIT)
  }
  if (brands.length) rows = [...rows.filter(row => brandMatches(row.brand, brands)), ...rows.filter(row => !brandMatches(row.brand, brands))]
  return offersWithWarehouses(tenantId, rows, withPurchase)
}

const OFFER_COLUMNS = `o.connection_id, c.name AS supplier, c.supplier_id, o.external_id, o.number, o.brand, COALESCE(o.custom_name, o.name) AS name, o.image_url, o.purchase_price, COALESCE(o.custom_price, o.retail_price) AS retail_price, o.stock, o.total_qty, o.product_id, o.updated_at, o.description, o.category_name`
const OFFER_LIMIT = 30

/**
 * Товари за ключем номера: точний збіг, далі (для ключа від 5 знаків) — ті, що з нього починаються.
 * 30.11.2026 (замір на справжніх даних): один запит «точно АБО починається з» перебирав усю таблицю — 60 мс на 130 тис.
 * товарів (а прайс GPL — 838 тис.); окремо точний збіг іде за індексом (tenant_id, number_code) за 0,1 мс, а «починається
 * з» — тим самим індексом через межі діапазону (LIKE лишається перевіркою, щоб діапазон не дав зайвого).
 */
async function offersByNumber(tenantId: string, needle: string): Promise<any[]> {
  const exact = (await pool.query(
    `SELECT ${OFFER_COLUMNS}
       FROM supplier_offers o JOIN supplier_api_connections c ON c.id = o.connection_id AND c.enabled
      WHERE o.tenant_id = $1 AND NOT o.hidden AND o.number_code = $2
      ORDER BY o.total_qty > 0 DESC, o.retail_price LIMIT ${OFFER_LIMIT}`, [tenantId, needle])).rows
  if (needle.length < 5 || exact.length >= OFFER_LIMIT) return exact
  const starts = (await pool.query(
    `SELECT ${OFFER_COLUMNS}
       FROM supplier_offers o JOIN supplier_api_connections c ON c.id = o.connection_id AND c.enabled
      WHERE o.tenant_id = $1 AND NOT o.hidden AND o.number_code > $2 AND o.number_code < $2 || chr(1114111) AND o.number_code LIKE $2 || '%'
      ORDER BY o.total_qty > 0 DESC, o.retail_price LIMIT ${OFFER_LIMIT}`, [tenantId, needle])).rows
  return [...exact, ...starts].slice(0, OFFER_LIMIT)
}

async function offersWithWarehouses(tenantId: string, rows: any[], withPurchase: boolean) {
  if (!rows.length) return []
  const warehouses = (await pool.query('SELECT connection_id, code, name, city, days_to_ship, is_active FROM supplier_warehouses WHERE tenant_id = $1', [tenantId])).rows
  const byKey = new Map(warehouses.map((w: any) => [w.connection_id + '|' + w.code, w]))
  const { namedStock } = await import('./supplierStockNames.js')
  return rows.map((row: any) => {
    // 05.12.2026: склад — назвою з довідника, однакові назви — одним рядком (supplierStockNames.ts).
    const stock = namedStock(row.stock, code => byKey.get(row.connection_id + '|' + code) as any)
    return { supplier: row.supplier, supplier_id: row.supplier_id, external_id: row.external_id, number: row.number, brand: row.brand, name: row.name, image_url: row.image_url,
      retail_price: Number(row.retail_price), ...(withPurchase ? { purchase_price: Number(row.purchase_price) } : {}),
      total_qty: Number(row.total_qty), product_id: row.product_id, stock, updated_at: new Date(row.updated_at).toISOString(),
      description: row.description ?? null, category_name: row.category_name ?? null }
  })
}
