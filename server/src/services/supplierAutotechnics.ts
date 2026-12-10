import { pool } from '../db/pg.js'
import { AppError } from '../middleware/errorHandler.js'
import { code, restQty, takeCall, warehouseCity, type OfferRow, type OmegaDeps } from './supplierApiService.js'

/**
 * Постачальник Автотехнікс (слово власника 03.12.2026: «додай API від Автотехнікса, логін і пароль введу в налаштуваннях»).
 * Документація: https://api.ad.ua/swagger/index.html (eCom.OpenApi.v2, прочитано 03.12.2026).
 *  - POST /api/v2/ecom/auth/login {login, pwd, company:'autotechnics'} → data.token (JWT у заголовку Authorization: Bearer …);
 *  - POST /api/v2/ecom/item/search {code} — до 100 рядків за номером: артикул TecDoc, OE-номер або номер імпортера;
 *    рядок — itemNo, itemNo2, brand, description, price (ціна клієнта = наша закупка), retail, stock[{location, quantity}];
 *  - POST /api/v2/ecom/item/list {page, items:[itemNo…]} — ті самі рядки за переліком номерів (до 100);
 *  - POST /api/v2/ecom/location/list {page} — склади, доступні клієнту (code, name2).
 * 04.12.2026 (слово власника: «хай вантажить увесь прайс, він має бути в нас у базі»): повний прайс (item/item-data,
 * 50+ МБ) раз на добу качається потоком і пишеться в базу частинами — supplierAutotechnicsPrice.ts.
 * Живий пошук лишається: номер із бланка замовлення питаємо в Автотехнікса (свіжа ціна й залишок), відповідь пишемо в
 * supplier_offers тим самим записом, що й Омегу та GPL (ціна продажу — за сіткою націнок, не нижче закупки). Не відповів —
 * бланк показує те, що є в базі з прайсу. Товари, привʼязані до наших карток, планувальник оновлює частіше (раз на 3 год).
 * Кроси (аналоги з відповіді пошуку) — supplierAutotechnicsCrosses.ts.
 */
export const AUTOTECHNICS_BASE = 'https://api.ad.ua'
export const AUTOTECHNICS_COMPANY = 'autotechnics'
/** Скільки рядків приймає item/list за раз (обмеження API — 100 рядків). */
export const AUTOTECHNICS_LIST_SIZE = 100
/** Оновлення вже знайдених товарів: пачок за прохід планувальника (раз на 5 хв) і як давно бачили, щоб оновлювати. */
export const AUTOTECHNICS_REFRESH_BATCHES = 2
export const AUTOTECHNICS_REFRESH_AFTER_HOURS = 3
/** Той самий номер не питаємо в Автотехнікса частіше, ніж раз на 10 хв (менеджер друкує, бланк перепитує). */
export const LIVE_REPEAT_MS = 10 * 60_000
/**
 * Живий пошук не має гальмувати бланк: бланк чекає сервер 10 с, тож на Автотехнікс (вхід + пошук разом) — не більше 7 с;
 * довше — показуємо те, що вже є в базі.
 */
export const LIVE_TIMEOUT_MS = 7_000

export interface AutotechnicsCredentials { login: string; password: string }
export interface AutotechnicsItem { itemNo?: unknown; itemNo2?: unknown; brand?: unknown; description?: unknown; inStock?: unknown; retail?: unknown; price?: unknown
  stock?: Array<{ location?: unknown; quantity?: unknown }> }

/** Облікові дані зберігаються в полі ключа як JSON (як у GPL); назовні — лише логін, скорочено. */
export function autotechnicsCredentials(stored: string): AutotechnicsCredentials {
  try {
    const value = JSON.parse(stored) as Partial<AutotechnicsCredentials>
    if (typeof value.login === 'string' && typeof value.password === 'string' && value.login && value.password) return { login: value.login, password: value.password }
  } catch { /* нижче — помилка */ }
  throw new AppError('SUPPLIER_CONFIG', 'Логін і пароль Автотехнікса не збережено — введіть їх у Налаштування → «Постачальники»', 422)
}

type AdAnswer<T> = { data?: T; errors?: Array<{ title?: unknown; detail?: unknown }> }

async function adFetch<T>(path: string, body: unknown, token: string | null, deps: OmegaDeps = {}, timeoutMs = 30_000): Promise<AdAnswer<T>> {
  let response: Response
  try {
    response = await (deps.fetchImpl ?? fetch)(AUTOTECHNICS_BASE + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })
  } catch { throw new AppError('SUPPLIER_UNREACHABLE', 'Автотехнікс не відповів. Спробуйте пізніше.', 502) }
  const json = await response.json().then(value => value as AdAnswer<T>, () => null)
  const reason = json?.errors?.map(error => String(error?.detail || error?.title || '')).filter(Boolean).join('; ').slice(0, 200)
  if (response.status === 401) throw new AppError('SUPPLIER_REFUSED', token ? 'Автотехнікс не прийняв вхід (термін дії минув)' : 'Автотехнікс не прийняв логін або пароль', token ? 401 : 422)
  if (response.status === 423) throw new AppError('SUPPLIER_REFUSED', 'Автотехнікс заблокував користувача' + (reason ? ': ' + reason : ''), 422)
  if (response.status === 429) throw new AppError('SUPPLIER_LIMIT', 'Автотехнікс просить зачекати (забагато запитів)', 429)
  if (!response.ok || !json) throw new AppError('SUPPLIER_REFUSED', 'Автотехнікс відмовив: ' + (reason || 'HTTP ' + response.status), 502)
  return json
}

export async function autotechnicsLogin(credentials: AutotechnicsCredentials, deps: OmegaDeps = {}, timeoutMs = 20_000): Promise<{ token: string; customer: string | null }> {
  const answer = await adFetch<{ token?: unknown; custName?: unknown }>('/api/v2/ecom/auth/login', { login: credentials.login, pwd: credentials.password, company: AUTOTECHNICS_COMPANY }, null, deps, timeoutMs)
  const token = typeof answer.data?.token === 'string' ? answer.data.token : ''
  if (!token) throw new AppError('SUPPLIER_REFUSED', 'Автотехнікс не видав доступ', 422)
  return { token, customer: String(answer.data?.custName ?? '').trim().slice(0, 120) || null }
}

/** Скільки живе вхід: з поля exp у JWT (з запасом 5 хв); не прочиталось — 50 хв. */
export function tokenExpiresAt(token: string, now = Date.now()): number {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: unknown }
    const exp = Number(payload.exp) * 1000
    if (Number.isFinite(exp) && exp > now) return Math.max(now, exp - 5 * 60_000)
  } catch { /* нижче — типовий строк */ }
  return now + 50 * 60_000
}

/** Вхід зберігається лише в памʼяті сервера (у базу й назовні не йде). Ключ — підключення + обліковий запис. */
const tokens = new Map<string, { token: string; until: number }>()
const recent = new Map<string, number>()
export function forgetAutotechnicsState() { tokens.clear(); recent.clear() }

/** Скільки часу лишилось до межі (не менше 1 с); без межі — звичайні 20 с. */
const left = (deadline?: number) => deadline ? Math.max(1_000, deadline - Date.now()) : 20_000

async function withToken<T>(connection: { id: string; api_key: string }, deps: OmegaDeps, run: (token: string) => Promise<T>, deadline?: number): Promise<T> {
  const cacheKey = connection.id + '|' + connection.api_key
  let cached = tokens.get(cacheKey)
  if (!cached || cached.until <= Date.now()) {
    const { token } = await autotechnicsLogin(autotechnicsCredentials(connection.api_key), deps, left(deadline))
    cached = { token, until: tokenExpiresAt(token) }
    tokens.set(cacheKey, cached)
  }
  try { return await run(cached.token) } catch (error) {
    // Вхід прострочився раніше, ніж обіцяв: один раз заходимо знову (якщо ще є час).
    if (!(error instanceof AppError) || error.status !== 401) throw error
    tokens.delete(cacheKey)
    if (deadline && deadline - Date.now() < 1_000) throw new AppError('SUPPLIER_REFUSED', error.message, 502)
    const { token } = await autotechnicsLogin(autotechnicsCredentials(connection.api_key), deps, left(deadline))
    tokens.set(cacheKey, { token, until: tokenExpiresAt(token) })
    try { return await run(token) } catch (again) {
      // 401 назовні не віддаємо: веб сприйняв би його як кінець власного входу в програму.
      if (again instanceof AppError && again.status === 401) throw new AppError('SUPPLIER_REFUSED', again.message, 502)
      throw again
    }
  }
}

/** Той самий вхід (з памʼяттю й одним повтором) — для прайсу й кросів в окремих модулях. */
export const withAutotechnicsToken = withToken

/** Назва чи код складу → код складу з location/list (у прайсі ключі — назви складів: «Київ1», «ДНП1»). */
export function warehouseLookup(rows: ReadonlyArray<{ code: string; name: string }>): Map<string, string> {
  const map = new Map<string, string>()
  for (const row of rows) {
    map.set(code(row.code), row.code)
    if (row.name) map.set(code(row.name), row.code)
  }
  return map
}

/** Склад у рядках товару — завжди код зі списку складів (бланк і сайт шукають строк саме за кодом). */
export function normalizeStock(offers: OfferRow[], lookup: Map<string, string>): OfferRow[] {
  if (!lookup.size) return offers
  return offers.map(offer => {
    const stock: Array<{ w: string; q: number }> = []
    for (const rest of offer.stock) {
      const w = lookup.get(code(rest.w)) ?? rest.w
      const same = stock.find(item => item.w === w)
      if (same) same.q += rest.q; else stock.push({ w, q: rest.q })
    }
    return { ...offer, stock }
  })
}

const loadLookup = async (connectionId: string) =>
  warehouseLookup((await pool.query('SELECT code, name FROM supplier_warehouses WHERE connection_id = $1', [connectionId])).rows)

const rowsOf = (answer: AdAnswer<{ rows?: unknown }>) => (Array.isArray(answer.data?.rows) ? answer.data.rows : []) as AutotechnicsItem[]

export async function autotechnicsSearch(token: string, query: string, deps: OmegaDeps = {}, timeoutMs = LIVE_TIMEOUT_MS) {
  return rowsOf(await adFetch<{ rows?: unknown }>('/api/v2/ecom/item/search', { code: query }, token, deps, timeoutMs))
}

export async function autotechnicsList(token: string, items: string[], deps: OmegaDeps = {}) {
  return rowsOf(await adFetch<{ rows?: unknown }>('/api/v2/ecom/item/list', { page: 1, items: items.slice(0, AUTOTECHNICS_LIST_SIZE) }, token, deps))
}

export async function autotechnicsLocations(token: string, deps: OmegaDeps = {}): Promise<Array<{ code: string; name: string }>> {
  const answer = await adFetch<{ rows?: Array<{ code?: unknown; name2?: unknown }> }>('/api/v2/ecom/location/list', { page: 1 }, token, deps, 20_000)
  return (Array.isArray(answer.data?.rows) ? answer.data.rows : [])
    .map(row => ({ code: String(row?.code ?? '').trim().slice(0, 120), name: String(row?.name2 ?? '').trim().slice(0, 120) }))
    .filter(row => row.code).map(row => ({ code: row.code, name: row.name || row.code }))
}

const money = (value: unknown) => {
  const number = Number(String(value ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : 0
}

/**
 * Номер деталі: itemNo2, якщо є; інакше itemNo без бренду попереду («UFI 23.440.00» → «23.440.00»). itemNo — номер
 * імпортера, він же код рядка (external_id): за ним item/list оновлює ціну й залишок.
 */
export function autotechnicsNumber(item: AutotechnicsItem): string {
  return autotechnicsPartNumber(item.itemNo2, item.itemNo, item.brand)
}

/**
 * 04.12.2026 (знімок власника: аналоги «CHAMPION 0», «WIXFILTRON 0», «MAHLE 0»): у 12 036 товарів Автотехнікс віддає
 * каталожний номер «0» — це «номера немає», а не номер. Тоді номер беремо з коду рядка: без бренду попереду
 * («UFI 23.440.00» → «23.440.00») або без коду імпортера («AJ 12021100» → «12021100», «DL SS21689-12B1» → «SS21689-12B1»).
 * Спільне для пошуку (itemNo2) і добового прайсу (CatItemNo).
 */
export function autotechnicsPartNumber(catalog: unknown, itemNo: unknown, brandName: unknown): string {
  const second = String(catalog ?? '').trim()
  // Номер має містити літеру або цифру, відмінну від нуля: «0», «00», «-» — порожньо.
  if (/[1-9\p{L}]/u.test(code(second))) return second.slice(0, 120)
  const first = String(itemNo ?? '').trim()
  const brand = String(brandName ?? '').trim()
  if (brand && first.toLocaleUpperCase('uk-UA').startsWith(brand.toLocaleUpperCase('uk-UA') + ' ') && code(first.slice(brand.length))) return first.slice(brand.length).trim().slice(0, 120)
  // Код імпортера перед номером — від двох до шести літер і пробіл («AJ », «ASH », «DL »). Одна літера — частина номера («H 7»).
  const space = first.indexOf(' ')
  if (space >= 2 && space <= 6 && /^\p{L}+$/u.test(first.slice(0, space)) && code(first.slice(space))) return first.slice(space).trim().slice(0, 120)
  return first.slice(0, 120)
}

/** Рядок Автотехнікса → товар під замовлення. Закупка — ціна клієнта (price), не роздрібна; ціну продажу ставить спільний запис. */
export function autotechnicsOffer(item: AutotechnicsItem): OfferRow | null {
  const external = String(item.itemNo ?? '').trim().slice(0, 80)
  const number = autotechnicsNumber(item)
  const name = String(item.description ?? '').trim().slice(0, 400)
  const purchase = money(item.price)
  if (!external || !number || !code(number) || !name || !purchase) return null
  const stock = (Array.isArray(item.stock) ? item.stock : [])
    .map(rest => ({ w: String(rest?.location ?? '').trim().slice(0, 120), q: restQty(rest?.quantity) })).filter(rest => rest.w && rest.q > 0)
  return { external_id: external, number, number_code: code(number).slice(0, 120), brand: String(item.brand ?? '').trim().slice(0, 120) || null, name,
    barcode: null, image_url: null, purchase_price: purchase, retail_price: 0, stock, total_qty: stock.reduce((sum, rest) => sum + rest.q, 0) }
}

/**
 * Строк по складах Автотехнікса за київським часом. Слово власника 04.12.2026 (уточнення до 03.12): «з понеділка по пʼятницю
 * доставка 1 день — з пʼятниці на суботу теж приїжджає за 1 день; у суботу пишемо доставку на понеділок, тобто 2 дні».
 * Днів до відправки клієнту: пн–пт → 1, сб → 2, нд → 1 (у понеділок).
 * Число залежить від дня тижня, тому сервер ставить його в склади сам (сайт, бланк і кроси читають саме його).
 */
export function nextWorkdayDays(now = Date.now()): number {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv', weekday: 'short' }).format(new Date(now))
  return weekday === 'Sat' ? 2 : 1
}

/** Поставити строк у всі склади підключення; змінився — сайт побачить зміну за часом оновлення товарів у наявності. */
export async function applyAutotechnicsLeadDays(connectionId: string, now = Date.now()): Promise<number> {
  const days = nextWorkdayDays(now)
  const { rows } = await pool.query('UPDATE supplier_warehouses SET days_to_ship = $2 WHERE connection_id = $1 AND days_to_ship IS DISTINCT FROM $2 RETURNING id', [connectionId, days])
  if (rows.length) await pool.query('UPDATE supplier_offers SET updated_at = now() WHERE connection_id = $1 AND total_qty > 0', [connectionId])
  return days
}

type Connection = { id: string; tenant_id: string; api_key: string }
type Write = (tenantId: string, connectionId: string, offers: OfferRow[]) => Promise<void>

/** Склади Автотехнікса з назвами — одразу після збереження доступу (рядки складів сайт і бланк показують за кодом). */
export async function saveAutotechnicsLocations(connection: Connection, deps: OmegaDeps = {}, fresh?: string) {
  // Щойно отриманий при перевірці пароля вхід — у памʼять, щоб не заходити вдруге.
  if (fresh) tokens.set(connection.id + '|' + connection.api_key, { token: fresh, until: tokenExpiresAt(fresh) })
  const locations = await withToken(connection, deps, token => autotechnicsLocations(token, deps))
  if (!locations.length) return 0
  await pool.query(
    `INSERT INTO supplier_warehouses (tenant_id, connection_id, code, name, city)
     SELECT $1, $2, x.code, x.name, x.city FROM jsonb_to_recordset($3::jsonb) AS x(code text, name text, city text)
     ON CONFLICT (connection_id, code) DO UPDATE SET name = EXCLUDED.name, city = COALESCE(supplier_warehouses.city, EXCLUDED.city)`,
    [connection.tenant_id, connection.id, JSON.stringify(locations.map(row => ({ ...row, city: warehouseCity(row.name) })))])
  await applyAutotechnicsLeadDays(connection.id)
  return locations.length
}

/**
 * Живий пошук під час пошуку в бланку замовлення: номер питаємо в Автотехнікса (до двох варіантів номера), знайдене
 * пишемо в supplier_offers. Повертає коди знайдених рядків — серед них і аналоги за OE-номером (у них інший номер).
 * Будь-яка біда (немає звʼязку, ліміт, хибний пароль) не ламає пошук: бланк покаже те, що вже є в базі.
 */
/**
 * Номери для живого пошуку Автотехнікса. 10.12.2026 (власник: «ASH 44-13020 … з Техніксу не підтягнуло»): перший варіант
 * articleQuery — увесь запит разом («ASH4413020»), такого номера в постачальника немає, а живих запитів — лише два за 7 с.
 * Зі словом-виробником питаємо сам номер, як головний ПК (apps/desktop/src/supplierDirect/liveSearch.ts). Коротку приставку
 * («OX 123/1D», «OC 90») лишаємо — вона буває частиною номера.
 */
export function autotechnicsLiveNeedles(query: string, needles: readonly string[], brands: readonly string[]): string[] {
  const separateBrand = brands.length > 0 && !/^[a-z]{1,2}\s+\d/i.test(query.trim())
  return separateBrand && needles.length > 1 ? needles.slice(1) : [...needles]
}

export async function liveAutotechnics(tenantId: string, needles: readonly string[], write: Write, deps: OmegaDeps = {}): Promise<{ connectionId: string; externalIds: string[] } | null> {
  const connection = (await pool.query(`SELECT id, tenant_id, api_key FROM supplier_api_connections WHERE tenant_id = $1 AND provider = 'autotechnics' AND enabled LIMIT 1`, [tenantId])).rows[0] as Connection | undefined
  if (!connection) return null
  const externalIds: string[] = []
  const deadline = Date.now() + LIVE_TIMEOUT_MS
  try {
    for (const needle of needles.slice(0, 2)) {
      const key = connection.id + '|' + needle
      if ((recent.get(key) ?? 0) > Date.now() - LIVE_REPEAT_MS) continue
      // Другий варіант номера — лише якщо лишилось хоч 2 с.
      if (deadline - Date.now() < 2_000) break
      if (!await takeCall(connection.id)) break
      recent.set(key, Date.now())
      const items = await withToken(connection, deps, token => autotechnicsSearch(token, needle, deps, left(deadline)), deadline)
      const offers = normalizeStock(items.map(autotechnicsOffer).filter((offer): offer is OfferRow => Boolean(offer)), await loadLookup(connection.id))
      if (offers.length) {
        await write(tenantId, connection.id, offers)
        // Новий склад із цієї відповіді одразу отримує строк «наступний робочий день».
        await applyAutotechnicsLeadDays(connection.id)
        externalIds.push(...offers.map(offer => offer.external_id))
        // 04.12.2026: аналоги з цієї ж відповіді — кросами (лише той самий вид деталі); збій тут пошуку не ламає.
        try {
          const { autotechnicsCrossSet, saveAutotechnicsCrosses } = await import('./supplierAutotechnicsCrosses.js')
          await saveAutotechnicsCrosses(connection, autotechnicsCrossSet(needle, offers))
        } catch { /* кроси — доповнення */ }
        break
      }
    }
  } catch (error) {
    await pool.query('UPDATE supplier_api_connections SET last_error = $2 WHERE id = $1', [connection.id, ('Пошук: ' + (error instanceof Error ? error.message : 'помилка')).slice(0, 500)]).catch(() => undefined)
  }
  if (recent.size > 5000) for (const [key, at] of recent) if (at < Date.now() - LIVE_REPEAT_MS) recent.delete(key)
  return { connectionId: connection.id, externalIds: [...new Set(externalIds)] }
}

/**
 * Планувальник: оновити ціни й залишки товарів, привʼязаних до НАШИХ карток (найдавніше бачені першими) — їх продаємо
 * найчастіше, тож вони свіжіші за добовий прайс. Решту оновлює прайс (supplierAutotechnicsPrice.ts). Рядок, якого
 * Автотехнікс у відповіді не дав, — залишок 0 (рядок лишається). Привʼязка до карток і категорії — наприкінці проходу
 * прайсу; тут — лише якщо прайсу понад добу не було (наприклад, завантаження не вдається), і не під час проходу.
 */
export const AUTOTECHNICS_LINK_EVERY_HOURS = 24
export async function refreshAutotechnicsStep(connection: Connection & { last_full_sync_at?: string | Date | null; sync_started_at?: string | Date | null }, write: Write,
  after: { link: () => Promise<unknown>; categorize: () => Promise<unknown> }, deps: OmegaDeps & { now?: number } = {}) {
  const now = deps.now ?? Date.now()
  // Строк по складах — щоразу (раз на 5 хв): опівночі за Києвом п'ятниця стає суботою, і строк має змінитись.
  await applyAutotechnicsLeadDays(connection.id, now)
  let refreshed = 0, missing = 0
  for (let batch = 0; batch < AUTOTECHNICS_REFRESH_BATCHES; batch++) {
    const { rows } = await pool.query(
      `SELECT o.external_id FROM supplier_offers o LEFT JOIN supplier_offer_seen s ON s.connection_id = o.connection_id AND s.external_id = o.external_id
        WHERE o.connection_id = $1 AND o.product_id IS NOT NULL AND GREATEST(o.seen_at, s.seen_at) < now() - make_interval(hours => $2)
        ORDER BY GREATEST(o.seen_at, s.seen_at), o.external_id LIMIT $3`,
      [connection.id, AUTOTECHNICS_REFRESH_AFTER_HOURS, AUTOTECHNICS_LIST_SIZE])
    if (!rows.length) break
    if (!await takeCall(connection.id)) return { refreshed, missing, stopped: 'limit' as const }
    const asked = rows.map((row: any) => String(row.external_id))
    const offers = normalizeStock((await withToken(connection, deps, token => autotechnicsList(token, asked, deps))).map(autotechnicsOffer).filter((offer): offer is OfferRow => Boolean(offer)), await loadLookup(connection.id))
    await write(connection.tenant_id, connection.id, offers)
    const got = new Set(offers.map(offer => offer.external_id))
    const gone = asked.filter(id => !got.has(id))
    if (gone.length) {
      await pool.query(`UPDATE supplier_offers SET stock = '[]'::jsonb, total_qty = 0, updated_at = now() WHERE connection_id = $1 AND external_id = ANY($2::text[]) AND total_qty > 0`, [connection.id, gone])
      await pool.query(`INSERT INTO supplier_offer_seen (connection_id, external_id, seen_at) SELECT $1, x, now() FROM unnest($2::text[]) AS x
         ON CONFLICT (connection_id, external_id) DO UPDATE SET seen_at = now()`, [connection.id, gone])
    }
    refreshed += offers.length; missing += gone.length
  }
  const last = connection.last_full_sync_at ? new Date(connection.last_full_sync_at).getTime() : 0
  if (connection.sync_started_at || now - last < AUTOTECHNICS_LINK_EVERY_HOURS * 3_600_000) return { refreshed, missing, stopped: null }
  let afterError: string | null = null
  try { await after.link() } catch (error) { afterError = 'Привʼязка до карток: ' + (error instanceof Error ? error.message : 'помилка') }
  try { await after.categorize() } catch (error) { afterError = (afterError ? afterError + '; ' : '') + 'Категорії: ' + (error instanceof Error ? error.message : 'помилка') }
  await pool.query(`UPDATE supplier_api_connections SET last_full_sync_at = now(), last_error = $2,
      total_offers = (SELECT count(*) FROM supplier_offers WHERE connection_id = $1), updated_at = now() WHERE id = $1`, [connection.id, afterError ? afterError.slice(0, 500) : null])
  return { refreshed, missing, stopped: null, linked: true }
}
