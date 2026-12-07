/**
 * Автотехнікс (api.ad.ua) напряму з головного ПК — без сервера на Vercel (07.12.2026, пакет 181).
 *
 * Копія правил сервера (server/src/services/supplierAutotechnics.ts) — міняти разом:
 *  - POST /api/v2/ecom/auth/login {login, pwd, company:'autotechnics'} → data.token (JWT);
 *  - POST /api/v2/ecom/item/search {code} — до 100 рядків за номером (артикул, OE-номер, номер імпортера);
 *  - закупка — ціна клієнта (price); номер — itemNo2, а «0» означає «номера немає» (тоді номер з коду рядка).
 * Тут нічого не пишеться в базу: головний ПК лише відповідає бланку замовлення.
 */
export const AUTOTECHNICS_BASE = 'https://api.ad.ua'
export const AUTOTECHNICS_COMPANY = 'autotechnics'

export interface AutotechnicsItem { itemNo?: unknown; itemNo2?: unknown; brand?: unknown; description?: unknown; price?: unknown
  stock?: Array<{ location?: unknown; quantity?: unknown }> }
export interface DirectOffer {
  external_id: string; number: string; number_code: string; brand: string | null; name: string
  purchase_price: number; stock: Array<{ w: string; q: number }>; total_qty: number
}
export type FetchImpl = typeof fetch

/** Помилка постачальника: status 401 — вхід прострочився, 422 — хибний логін чи пароль. */
export class SupplierError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/** Ключ номера — як на сервері (code у supplierApiService.ts) і в копії прайсів. */
export const numberCode = (value: unknown) => String(value ?? '').normalize('NFKC').toLocaleUpperCase('uk-UA').replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '')

export function restQty(value: unknown): number {
  const match = String(value ?? '').replace(',', '.').match(/\d+(?:\.\d+)?/)
  return match ? Math.max(0, Math.floor(Number(match[0]))) : 0
}

const money = (value: unknown) => {
  const number = Number(String(value ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : 0
}

async function adFetch<T>(path: string, body: unknown, token: string | null, fetchImpl: FetchImpl, timeoutMs: number): Promise<{ data?: T }> {
  let response: Response
  try {
    response = await fetchImpl(AUTOTECHNICS_BASE + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })
  } catch { throw new SupplierError('Автотехнікс не відповів (немає інтернету чи він зайнятий)', 502) }
  const json = await response.json().then(value => value as { data?: T; errors?: Array<{ title?: unknown; detail?: unknown }> }, () => null)
  const reason = json?.errors?.map(error => String(error?.detail || error?.title || '')).filter(Boolean).join('; ').slice(0, 200)
  if (response.status === 401) throw new SupplierError(token ? 'Автотехнікс не прийняв вхід (термін дії минув)' : 'Автотехнікс не прийняв логін або пароль', token ? 401 : 422)
  if (response.status === 423) throw new SupplierError('Автотехнікс заблокував користувача' + (reason ? ': ' + reason : ''), 422)
  if (response.status === 429) throw new SupplierError('Автотехнікс просить зачекати (забагато запитів)', 429)
  if (!response.ok || !json) throw new SupplierError('Автотехнікс відмовив: ' + (reason || 'код ' + response.status), 502)
  return json
}

export async function autotechnicsLogin(access: { login: string; password: string }, fetchImpl: FetchImpl = fetch, timeoutMs = 20_000): Promise<string> {
  const answer = await adFetch<{ token?: unknown }>('/api/v2/ecom/auth/login', { login: access.login, pwd: access.password, company: AUTOTECHNICS_COMPANY }, null, fetchImpl, timeoutMs)
  const token = typeof answer.data?.token === 'string' ? answer.data.token : ''
  if (!token) throw new SupplierError('Автотехнікс не видав доступ', 422)
  return token
}

export async function autotechnicsSearch(token: string, query: string, fetchImpl: FetchImpl = fetch, timeoutMs = 7_000): Promise<AutotechnicsItem[]> {
  const answer = await adFetch<{ rows?: unknown }>('/api/v2/ecom/item/search', { code: query }, token, fetchImpl, timeoutMs)
  return (Array.isArray(answer.data?.rows) ? answer.data.rows : []) as AutotechnicsItem[]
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

/** Номер деталі (див. сервер autotechnicsPartNumber, 04.12.2026): «0» — номера немає, тоді з коду рядка без бренду чи коду імпортера. */
export function autotechnicsPartNumber(catalog: unknown, itemNo: unknown, brandName: unknown): string {
  const second = String(catalog ?? '').trim()
  if (/[1-9\p{L}]/u.test(numberCode(second))) return second.slice(0, 120)
  const first = String(itemNo ?? '').trim()
  const brand = String(brandName ?? '').trim()
  if (brand && first.toLocaleUpperCase('uk-UA').startsWith(brand.toLocaleUpperCase('uk-UA') + ' ') && numberCode(first.slice(brand.length))) return first.slice(brand.length).trim().slice(0, 120)
  const space = first.indexOf(' ')
  if (space >= 2 && space <= 6 && /^\p{L}+$/u.test(first.slice(0, space)) && numberCode(first.slice(space))) return first.slice(space).trim().slice(0, 120)
  return first.slice(0, 120)
}

/** Рядок Автотехнікса → товар під замовлення. Без коду, номера, назви чи ціни — пропускаємо. */
export function autotechnicsOffer(item: AutotechnicsItem): DirectOffer | null {
  const external = String(item.itemNo ?? '').trim().slice(0, 80)
  const number = autotechnicsPartNumber(item.itemNo2, item.itemNo, item.brand)
  const name = String(item.description ?? '').trim().slice(0, 400)
  const purchase = money(item.price)
  if (!external || !number || !numberCode(number) || !name || !purchase) return null
  const stock = (Array.isArray(item.stock) ? item.stock : [])
    .map(rest => ({ w: String(rest?.location ?? '').trim().slice(0, 120), q: restQty(rest?.quantity) })).filter(rest => rest.w && rest.q > 0)
  return { external_id: external, number, number_code: numberCode(number).slice(0, 120), brand: String(item.brand ?? '').trim().slice(0, 120) || null, name,
    purchase_price: purchase, stock, total_qty: stock.reduce((sum, rest) => sum + rest.q, 0) }
}

/** Строк Автотехнікса за київським часом (слово власника 04.12.2026): субота — 2 дні (на понеділок), інші дні — 1. */
export function nextWorkdayDays(now = Date.now()): number {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv', weekday: 'short' }).format(new Date(now))
  return weekday === 'Sat' ? 2 : 1
}
