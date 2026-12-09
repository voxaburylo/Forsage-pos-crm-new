import { pool } from '../db/pg.js'
import { AppError } from '../middleware/errorHandler.js'
import { code, restQty, takeCall, type OfferRow, type OmegaDeps } from './supplierApiService.js'

/**
 * Постачальник Еліт (слово власника 06.12.2026: «у мене є логін і пароль, підключай ціни й залишки, і викачуй, щоб уся
 * база була в нас офлайн на головному ПК»). Опис: «ELIT eConnector 1.75.0» (PDF від власника) + схема сервісу
 * (BuyerService?wsdl, прочитано 06.12.2026; getVersion відповідає «1.75.1-RELEASE»).
 *  - SOAP (XML), не JSON; вхід — у кожному запиті: компанія ELIT_UA + логін і пароль каталогу eCAT;
 *  - getListOfItems {CompanyName, Login, Password, RequestId, applicationId, items[{itemNo, qty}]} → StatusCode, LoginStatus,
 *    Item[] (internalNo, activeNo, description, vendor) і ItemsInfo[] (retailPrice, discountPct, vatPct, currencyCode,
 *    stock[{location, quantity}], stockByTime[{location, locationName}]);
 *  - getItem {company, login, password, activeItemNo} → один Item (номер, як його пише Еліт).
 * ПОВНОГО ПРАЙСУ В ЕЛІТА НЕМАЄ: ціни й залишки дає лише за запитаними номерами. Тому «вся база в нас» набирається
 * поступово: планувальник питає номери наших карток, далі — номери з прайсів інших постачальників (seedElitStep);
 * знайдене пишеться в supplier_offers тим самим записом, що й Омега чи Автотехнікс, і так само копіюється на головний ПК.
 * У бланку замовлення номер питаємо в Еліта одразу (liveElit). Ліміт запитів — той самий лічильник (takeCall).
 * НЕ ПЕРЕВІРЕНО НАЖИВО (немає доступу): чи шукає Еліт за номером виробника; чи retailPrice — з ПДВ; ціна в гривнях.
 * Тому з кожною відповіддю в meta.elit_sample пишемо сирі числа першого товару — щоб звірити з кабінетом eCAT.
 */
export const ELIT_ENDPOINT = 'https://econnector.elit.cz/InterCompany-1.75.0/BuyerService'
export const ELIT_COMPANY = 'ELIT_UA'
export const ELIT_APP = 'Forsage'
/** Скільки номерів в одному запиті getListOfItems (межу Еліт не описує — тримаємо помірно). */
export const ELIT_BATCH = 50
/** За прохід планувальника (раз на 5 хв): оновити вже знайдене — пачок; набрати нове — пачок. */
export const ELIT_REFRESH_BATCHES = 2
export const ELIT_SEED_BATCHES = 6
export const ELIT_REFRESH_AFTER_HOURS = 3
/** Привʼязка до карток і категорії — раз на добу. */
export const ELIT_LINK_EVERY_HOURS = 24
/** Перші стільки номерів без жодної знахідки — Еліт, найпевніше, не шукає за такими номерами: зупиняємо набір і пишемо чому. */
export const ELIT_SEED_GIVE_UP_AFTER = 500
export const LIVE_REPEAT_MS = 10 * 60_000
export const LIVE_TIMEOUT_MS = 7_000

export interface ElitCredentials { login: string; password: string; company: string }

export function elitCredentials(stored: string): ElitCredentials {
  try {
    const value = JSON.parse(stored) as Partial<ElitCredentials>
    if (typeof value.login === 'string' && typeof value.password === 'string' && value.login && value.password)
      return { login: value.login, password: value.password, company: typeof value.company === 'string' && value.company ? value.company : ELIT_COMPANY }
  } catch { /* нижче — помилка */ }
  throw new AppError('SUPPLIER_CONFIG', 'Логін і пароль Еліта не збережено — введіть їх у Налаштування → «Постачальники»', 422)
}

// ── XML ─────────────────────────────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
export function xmlText(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, name: string) => {
    if (name.startsWith('#x')) return String.fromCodePoint(parseInt(name.slice(2), 16))
    if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)))
    return ENTITIES[name] ?? ''
  })
}
export const xmlEscape = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Вміст усіх елементів <tag>…</tag> (без префікса простору імен — так Еліт пише вкладені поля). Порожні <tag/> — пропускаються.
 * Пошук точний: «stock» не збігається зі «stockByTime», «Item» — з «ItemsInfo».
 */
export function xmlBlocks(xml: string, tag: string): string[] {
  const out: string[] = []
  const open = '<' + tag
  const close = '</' + tag + '>'
  let from = 0
  for (;;) {
    const start = xml.indexOf(open, from)
    if (start < 0) break
    const after = xml[start + open.length]
    if (after !== '>' && after !== ' ' && after !== '/') { from = start + open.length; continue }
    const tagEnd = xml.indexOf('>', start)
    if (tagEnd < 0) break
    if (xml[tagEnd - 1] === '/') { from = tagEnd + 1; continue }
    const end = xml.indexOf(close, tagEnd)
    if (end < 0) break
    out.push(xml.slice(tagEnd + 1, end))
    from = end + close.length
  }
  return out
}
/** Значення поля: текст першого <tag>…</tag>, або ''. */
export const xmlValue = (xml: string, tag: string) => xmlText((xmlBlocks(xml, tag)[0] ?? '').trim())

// ── Запити ──────────────────────────────────────────────────────────────────────────────────────

export async function elitCall(body: string, deps: OmegaDeps = {}, timeoutMs = 30_000): Promise<string> {
  const envelope = '<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:b="http://buyer.elit.cz/"><soapenv:Body>'
    + body + '</soapenv:Body></soapenv:Envelope>'
  let response: Response
  try {
    response = await (deps.fetchImpl ?? fetch)(ELIT_ENDPOINT, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '""' }, body: envelope })
  } catch { throw new AppError('SUPPLIER_UNREACHABLE', 'Еліт не відповів. Спробуйте пізніше.', 502) }
  const text = await response.text().catch(() => '')
  const fault = xmlValue(text, 'faultstring')
  if (fault) {
    if (/login/i.test(fault)) throw new AppError('SUPPLIER_REFUSED', 'Еліт не прийняв логін або пароль', 422)
    throw new AppError('SUPPLIER_REFUSED', 'Еліт відмовив: ' + fault.slice(0, 200), 502)
  }
  if (!response.ok || !text.includes('Envelope')) throw new AppError('SUPPLIER_REFUSED', 'Еліт відповів з помилкою (код ' + response.status + ')', 502)
  return text
}

const LOGIN_REFUSED: Record<string, string> = {
  WrongPassword: 'Еліт не прийняв пароль',
  EmptyPassword: 'Порожній пароль Еліта',
  EmptyLogin: 'Порожній логін Еліта',
  // 06.12.2026: на вигаданий логін Еліт відповідає саме так — тож це або хибний логін, або не ввімкнений доступ eConnector.
  UserNotAllowed: 'Еліт не пустив цей логін: перевірте логін і пароль від каталогу eCAT; якщо вони правильні — попросіть Еліт увімкнути доступ eConnector (econnector@elit.cz)',
}

export interface ElitListAnswer { items: string[]; infos: string[]; status: string; login: string }

/** getListOfItems: Item і ItemsInfo за номерами. Відмова входу — помилка з поясненням; «товару немає» — порожньо. */
export async function elitList(credentials: ElitCredentials, numbers: readonly string[], deps: OmegaDeps = {}, timeoutMs = 30_000): Promise<ElitListAnswer> {
  const items = numbers.slice(0, ELIT_BATCH).map(number => '<items><itemNo>' + xmlEscape(number) + '</itemNo><qty>1</qty></items>').join('')
  const xml = await elitCall('<b:getListOfItems><arg0><CompanyName>' + xmlEscape(credentials.company) + '</CompanyName><Login>' + xmlEscape(credentials.login)
    + '</Login><Password>' + xmlEscape(credentials.password) + '</Password><RequestId>' + Date.now() + '</RequestId><applicationId>' + ELIT_APP + '</applicationId>'
    + items + '</arg0></b:getListOfItems>', deps, timeoutMs)
  const ret = xmlBlocks(xml, 'return')[0] ?? ''
  const status = xmlValue(ret, 'StatusCode')
  const login = xmlValue(ret, 'LoginStatus')
  if (login && login !== 'AccessGranted') throw new AppError('SUPPLIER_REFUSED', LOGIN_REFUSED[login] ?? 'Еліт не пустив: ' + login, 422)
  if (status && status.startsWith('Login_')) throw new AppError('SUPPLIER_REFUSED', LOGIN_REFUSED.UserNotAllowed, 422)
  return { items: xmlBlocks(ret, 'Item'), infos: xmlBlocks(ret, 'ItemsInfo'), status, login }
}

/** getItem: один товар за номером, як його пише Еліт. Нічого — null. */
export async function elitItem(credentials: ElitCredentials, number: string, deps: OmegaDeps = {}, timeoutMs = 20_000): Promise<string | null> {
  const xml = await elitCall('<b:getItem><company>' + xmlEscape(credentials.company) + '</company><login>' + xmlEscape(credentials.login) + '</login><password>'
    + xmlEscape(credentials.password) + '</password><activeItemNo>' + xmlEscape(number) + '</activeItemNo></b:getItem>', deps, timeoutMs)
  const ret = xmlBlocks(xml, 'return')[0]
  return ret && xmlValue(ret, 'internalNo') ? ret : null
}

/** Перевірка доступу при збереженні: порожній запит — Еліт відповідає лише станом входу. */
export async function elitCheck(credentials: ElitCredentials, deps: OmegaDeps = {}) {
  await elitList(credentials, [], deps, 20_000)
}

// ── Відповідь → товар під замовлення ────────────────────────────────────────────────────────────

const num = (value: string) => {
  const n = Number(String(value ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}
const UAH = new Set(['', 'UAH', 'ГРН', '980'])

/**
 * Закупка: базова ціна мінус знижка клієнта, плюс ПДВ, якщо Еліт його вказав. ПДВ додаємо свідомо: якщо ціна вже з ПДВ,
 * закупка вийде вищою — ціна продажу теж (не продамо в мінус); навпаки було б небезпечно. Звірити з eCAT — meta.elit_sample.
 */
export function elitPurchase(info: string): number {
  const base = num(xmlValue(info, 'retailPrice'))
  const discount = num(xmlValue(info, 'discountPct'))
  const vat = num(xmlValue(info, 'vatPct'))
  if (base <= 0) return 0
  const net = discount > 0 && discount < 100 ? base * (1 - discount / 100) : base
  const gross = vat > 0 && vat < 50 ? net * (1 + vat / 100) : net
  return Math.round(gross * 100)
}

/** Номер деталі: номер Еліта без виробника попереду («NGK 2756» → «2756»). */
export function elitNumber(activeNo: string, vendor: string): string {
  const active = activeNo.trim()
  const brand = vendor.trim()
  if (brand && active.toLocaleUpperCase('uk-UA').startsWith(brand.toLocaleUpperCase('uk-UA') + ' ') && code(active.slice(brand.length))) return active.slice(brand.length).trim().slice(0, 120)
  return active.slice(0, 120)
}

export interface ElitParsed { offers: OfferRow[]; warehouses: Array<{ code: string; name: string }>; foreign: string | null; sample: Record<string, unknown> | null }

/** Item + ItemsInfo (за internalNo) → товари. Ціни не в гривнях не пишемо — повертаємо валюту, щоб сказати власнику. */
export function elitOffers(answer: Pick<ElitListAnswer, 'items' | 'infos'>): ElitParsed {
  const infos = new Map(answer.infos.map(info => [xmlValue(info, 'internalNo'), info]))
  const offers: OfferRow[] = []
  const warehouses = new Map<string, string>()
  let foreign: string | null = null
  let sample: Record<string, unknown> | null = null
  for (const item of answer.items) {
    const internal = xmlValue(item, 'internalNo').slice(0, 80)
    const info = infos.get(internal)
    if (!internal || !info) continue
    const currency = xmlValue(info, 'currencyCode').toUpperCase()
    if (!UAH.has(currency)) { foreign = currency; continue }
    const vendor = xmlValue(item, 'vendor')
    const number = elitNumber(xmlValue(item, 'activeNo') || internal, vendor)
    const name = (xmlValue(item, 'description') || xmlValue(info, 'description')).slice(0, 400)
    const purchase = elitPurchase(info)
    if (!number || !code(number) || !name || !purchase) continue
    for (const row of xmlBlocks(info, 'stockByTime')) {
      const location = xmlValue(row, 'location')
      if (location) warehouses.set(location, xmlValue(row, 'locationName') || warehouses.get(location) || location)
    }
    const stock: Array<{ w: string; q: number }> = []
    for (const row of xmlBlocks(info, 'stock')) {
      const w = xmlValue(row, 'location').slice(0, 120)
      const q = restQty(xmlValue(row, 'quantity'))
      if (!w || q <= 0) continue
      if (!warehouses.has(w)) warehouses.set(w, w)
      const same = stock.find(rest => rest.w === w)
      if (same) same.q += q; else stock.push({ w, q })
    }
    offers.push({ external_id: internal, number, number_code: code(number).slice(0, 120), brand: vendor.slice(0, 120) || null, name, barcode: null, image_url: null,
      purchase_price: purchase, retail_price: 0, stock, total_qty: stock.reduce((sum, rest) => sum + rest.q, 0) })
    sample ??= { internalNo: internal, activeNo: xmlValue(item, 'activeNo'), retailPrice: xmlValue(info, 'retailPrice'), discountPct: xmlValue(info, 'discountPct'),
      vatPct: xmlValue(info, 'vatPct'), MD: xmlValue(info, 'MD'), MP: xmlValue(info, 'MP'), currencyCode: currency || null, purchase_kop: purchase }
  }
  return { offers, warehouses: [...warehouses].map(([codeValue, name]) => ({ code: codeValue.slice(0, 120), name: name.slice(0, 120) })), foreign, sample }
}

// ── Запис ───────────────────────────────────────────────────────────────────────────────────────

type Connection = { id: string; tenant_id: string; api_key: string; meta?: Record<string, unknown> | null; last_full_sync_at?: string | Date | null }
type Write = (tenantId: string, connectionId: string, offers: OfferRow[]) => Promise<void>

/** Записати знайдене: склади (нові — з назвою), товари, зразок цін; валюта не гривня — причина в last_error. */
async function save(connection: Connection, parsed: ElitParsed, write: Write) {
  if (parsed.warehouses.length) {
    await pool.query(
      `INSERT INTO supplier_warehouses (tenant_id, connection_id, code, name, city)
       SELECT $1, $2, x.code, x.name, NULL FROM jsonb_to_recordset($3::jsonb) AS x(code text, name text)
       ON CONFLICT (connection_id, code) DO UPDATE SET name = CASE WHEN supplier_warehouses.name = supplier_warehouses.code THEN EXCLUDED.name ELSE supplier_warehouses.name END`,
      [connection.tenant_id, connection.id, JSON.stringify(parsed.warehouses)])
  }
  if (parsed.offers.length) await write(connection.tenant_id, connection.id, parsed.offers)
  if (parsed.sample) await pool.query(`UPDATE supplier_api_connections SET meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('elit_sample', $2::jsonb) WHERE id = $1`,
    [connection.id, JSON.stringify({ ...parsed.sample, at: new Date().toISOString() })])
  if (parsed.foreign) await pool.query('UPDATE supplier_api_connections SET last_error = $2 WHERE id = $1',
    [connection.id, 'Еліт дає ціни у валюті ' + parsed.foreign + ' — такі товари не записано (потрібен курс від власника)'])
}

// ── Живий пошук із бланка замовлення ────────────────────────────────────────────────────────────

const recent = new Map<string, number>()
export function forgetElitState() { recent.clear() }

/**
 * Номер із бланка: питаємо Еліт як є (з пробілами, як набрав менеджер) і без знаків; нічого — getItem за номером Еліта.
 * Будь-яка біда не ламає пошук: бланк покаже те, що вже є в базі.
 */
export async function liveElit(tenantId: string, query: string, needles: readonly string[], write: Write, deps: OmegaDeps = {}): Promise<{ connectionId: string; externalIds: string[] } | null> {
  const raw = query.trim().toLocaleUpperCase('uk-UA').slice(0, 80)
  const asked = [...new Set([raw, ...needles.slice(0, 2)].filter(Boolean))]
  return requestElit(tenantId, raw, asked, write, deps, LIVE_TIMEOUT_MS)
}

// Лише підтверджені кроси. Час і кількість запитів обмежені незалежно від довжини списку.
export async function liveElitCrosses(tenantId: string, numbers: readonly string[], write: Write, deps: OmegaDeps = {}) {
  const codes = [...new Set(numbers.map(code).filter(n => n.length >= 3 && n.length <= 80))]
  const deadline = Date.now() + 2400
  for (let i = 0; i < Math.min(codes.length, 2 * ELIT_BATCH); i += ELIT_BATCH) {
    const remaining = deadline - Date.now()
    if (remaining < 500) break
    const result = await requestElit(tenantId, '', codes.slice(i, i + ELIT_BATCH), write, deps, remaining)
    if (!result) break
  }
}

async function requestElit(tenantId: string, raw: string, asked: string[], write: Write, deps: OmegaDeps, timeout: number) {
  const connection = (await pool.query(`SELECT id, tenant_id, api_key, meta FROM supplier_api_connections WHERE tenant_id = $1 AND provider = 'elit' AND enabled LIMIT 1`, [tenantId])).rows[0] as Connection | undefined
  if (!connection) return null
  const key = connection.id + (raw ? '|search|' : '|cross|') + JSON.stringify([...asked].sort())
  if ((recent.get(key) ?? 0) > Date.now() - LIVE_REPEAT_MS) return { connectionId: connection.id, externalIds: [] }
  recent.set(key, Date.now())
  if (recent.size > 5000) for (const [old, at] of recent) if (at < Date.now() - LIVE_REPEAT_MS) recent.delete(old)
  const deadline = Date.now() + timeout
  const left = () => Math.max(1, deadline - Date.now())
  try {
    const credentials = elitCredentials(connection.api_key)
    if (!await takeCall(connection.id)) {
      recent.delete(key)
      return raw ? { connectionId: connection.id, externalIds: [] } : null
    }
    let parsed = elitOffers(await elitList(credentials, asked, deps, left()))
    if (!parsed.offers.length && raw && deadline - Date.now() > 2_000 && await takeCall(connection.id)) {
      const item = await elitItem(credentials, raw, deps, left())
      if (item && deadline - Date.now() > 1_500 && await takeCall(connection.id)) parsed = elitOffers(await elitList(credentials, [xmlValue(item, 'internalNo')], deps, left()))
    }
    if (!raw) parsed.offers = parsed.offers.filter(row => asked.includes(row.number_code))
    await save(connection, parsed, write)
    return { connectionId: connection.id, externalIds: parsed.offers.map(offer => offer.external_id) }
  } catch (error) {
    recent.set(key, Date.now() - LIVE_REPEAT_MS + 60_000)
    await pool.query('UPDATE supplier_api_connections SET last_error = $2 WHERE id = $1', [connection.id, ('Пошук: ' + (error instanceof Error ? error.message : 'помилка')).slice(0, 500)]).catch(() => undefined)
    return raw ? { connectionId: connection.id, externalIds: [] } : null
  }
}

// ── Планувальник: оновлення знайденого й набір бази ─────────────────────────────────────────────

/** Оновити ціни й залишки вже знайдених товарів (найдавніше бачені першими). Чого Еліт не дав — залишок 0. */
async function refreshStep(connection: Connection, credentials: ElitCredentials, write: Write, deps: OmegaDeps) {
  let refreshed = 0, missing = 0
  for (let batch = 0; batch < ELIT_REFRESH_BATCHES; batch++) {
    const { rows } = await pool.query(
      `SELECT o.external_id FROM supplier_offers o LEFT JOIN supplier_offer_seen s ON s.connection_id = o.connection_id AND s.external_id = o.external_id
        WHERE o.connection_id = $1 AND GREATEST(o.seen_at, s.seen_at) < now() - make_interval(hours => $2)
        ORDER BY o.product_id IS NULL, GREATEST(o.seen_at, s.seen_at), o.external_id LIMIT $3`,
      [connection.id, ELIT_REFRESH_AFTER_HOURS, ELIT_BATCH])
    if (!rows.length) break
    if (!await takeCall(connection.id)) return { refreshed, missing, stopped: 'limit' as const }
    const asked = rows.map((row: any) => String(row.external_id))
    const parsed = elitOffers(await elitList(credentials, asked, deps))
    await save(connection, parsed, write)
    const got = new Set(parsed.offers.map(offer => offer.external_id))
    const gone = asked.filter(id => !got.has(id))
    if (gone.length) {
      await pool.query(`UPDATE supplier_offers SET stock = '[]'::jsonb, total_qty = 0, updated_at = now() WHERE connection_id = $1 AND external_id = ANY($2::text[]) AND total_qty > 0`, [connection.id, gone])
      await pool.query(`INSERT INTO supplier_offer_seen (connection_id, external_id, seen_at) SELECT $1, x, now() FROM unnest($2::text[]) AS x
         ON CONFLICT (connection_id, external_id) DO UPDATE SET seen_at = now()`, [connection.id, gone])
    }
    refreshed += parsed.offers.length; missing += gone.length
  }
  return { refreshed, missing, stopped: null }
}

export interface ElitSeed { phase: string; after: string; asked: number; found: number; done?: boolean; done_at?: string; note?: string }
/** Пройшли всі номери — наступне коло не раніше, ніж за добу (нові картки й товари інших постачальників). */
export const ELIT_SEED_AGAIN_HOURS = 24

/**
 * Звідки брати номери для набору бази: спершу наші картки (артикул), далі прайси інших постачальників — Автотехнікс,
 * Омега, GPL — по одному номеру на ключ (number_code), за індексом (tenant_id, number_code). Курсор — у meta.elit_seed.
 */
export async function nextSeedNumbers(tenantId: string, connectionId: string, seed: ElitSeed, limit = ELIT_BATCH): Promise<{ numbers: string[]; seed: ElitSeed }> {
  const order = ['cards', ...(await pool.query(
    `SELECT id FROM supplier_api_connections WHERE tenant_id = $1 AND id <> $2 ORDER BY CASE provider WHEN 'autotechnics' THEN 0 WHEN 'omega' THEN 1 ELSE 2 END, created_at`,
    [tenantId, connectionId])).rows.map((row: any) => String(row.id))]
  let index = Math.max(0, order.indexOf(seed.phase))
  let after = order.indexOf(seed.phase) < 0 ? '' : seed.after
  while (index < order.length) {
    const phase = order[index]
    const rows = phase === 'cards'
      ? (await pool.query(`SELECT p.sku AS number, p.sku AS cursor FROM products p WHERE p.tenant_id = $1 AND p.deleted_at IS NULL AND p.is_active AND COALESCE(p.sku, '') <> '' AND p.sku > $2
           ORDER BY p.sku LIMIT $3`, [tenantId, after, limit])).rows
      : (await pool.query(`SELECT min(o.number) AS number, o.number_code AS cursor FROM supplier_offers o WHERE o.tenant_id = $1 AND o.connection_id = $2 AND o.number_code > $3
           GROUP BY o.number_code ORDER BY o.number_code LIMIT $4`, [tenantId, phase, after, limit])).rows
    if (rows.length) {
      const numbers = [...new Set(rows.map((row: any) => String(row.number ?? '').trim()).filter(Boolean))]
      return { numbers, seed: { ...seed, phase, after: String(rows[rows.length - 1].cursor) } }
    }
    index += 1
    after = ''
  }
  return { numbers: [], seed: { ...seed, phase: 'cards', after: '', done: true } }
}

/** Набір бази: кілька пачок номерів за прохід. Якщо перші 500 номерів не дали жодного товару — зупинка з поясненням. */
async function seedStep(connection: Connection, credentials: ElitCredentials, write: Write, deps: OmegaDeps) {
  let seed: ElitSeed = { phase: 'cards', after: '', asked: 0, found: 0, ...((connection.meta?.elit_seed as ElitSeed | undefined) ?? {}) }
  if (seed.note) return { seed, stopped: 'note' as const }
  if (seed.done && Date.now() - Date.parse(seed.done_at ?? '') < ELIT_SEED_AGAIN_HOURS * 3_600_000) return { seed, stopped: 'done' as const }
  let stopped: string | null = null
  for (let batch = 0; batch < ELIT_SEED_BATCHES; batch++) {
    const next = await nextSeedNumbers(connection.tenant_id, connection.id, { ...seed, done: false })
    if (!next.numbers.length) { seed = { ...next.seed, done_at: new Date().toISOString() }; break }
    if (!await takeCall(connection.id)) { stopped = 'limit'; break }
    const parsed = elitOffers(await elitList(credentials, next.numbers, deps))
    await save(connection, parsed, write)
    seed = { ...next.seed, asked: seed.asked + next.numbers.length, found: seed.found + parsed.offers.length, done: false }
    if (!seed.found && seed.asked >= ELIT_SEED_GIVE_UP_AFTER) {
      seed.note = 'Еліт не знайшов жодного товару за ' + seed.asked + ' номерами виробника — набір бази зупинено, потрібна перевірка формату номерів'
      break
    }
  }
  await pool.query(`UPDATE supplier_api_connections SET meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('elit_seed', $2::jsonb) WHERE id = $1`, [connection.id, JSON.stringify(seed)])
  return { seed, stopped }
}

/** Один прохід планувальника для Еліта. Привʼязка до карток і категорії — раз на добу. */
export async function elitSyncStep(connection: Connection, write: Write, after: { link: () => Promise<unknown>; categorize: () => Promise<unknown> }, deps: OmegaDeps & { now?: number } = {}) {
  const credentials = elitCredentials(connection.api_key)
  const refreshed = await refreshStep(connection, credentials, write, deps)
  const seeded = refreshed.stopped ? null : await seedStep(connection, credentials, write, deps)
  const now = deps.now ?? Date.now()
  const last = connection.last_full_sync_at ? new Date(connection.last_full_sync_at).getTime() : 0
  if (now - last < ELIT_LINK_EVERY_HOURS * 3_600_000) {
    await pool.query(`UPDATE supplier_api_connections SET total_offers = (SELECT count(*) FROM supplier_offers WHERE connection_id = $1), updated_at = now(),
        last_error = CASE WHEN last_error LIKE 'Еліт дає ціни у валюті%' THEN last_error END WHERE id = $1`, [connection.id])
    return { refreshed, seeded, linked: false }
  }
  let afterError: string | null = null
  try { await after.link() } catch (error) { afterError = 'Привʼязка до карток: ' + (error instanceof Error ? error.message : 'помилка') }
  try { await after.categorize() } catch (error) { afterError = (afterError ? afterError + '; ' : '') + 'Категорії: ' + (error instanceof Error ? error.message : 'помилка') }
  await pool.query(`UPDATE supplier_api_connections SET last_full_sync_at = now(), last_error = $2,
      total_offers = (SELECT count(*) FROM supplier_offers WHERE connection_id = $1), updated_at = now() WHERE id = $1`, [connection.id, afterError ? afterError.slice(0, 500) : null])
  return { refreshed, seeded, linked: true }
}
