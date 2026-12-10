import { numberCode as code, restQty, SupplierError } from './autotechnics'
import type { OfferRow } from './feedRows'

// Same eConnector contract as server/src/services/supplierElit.ts. Authentication is part of every SOAP request.
export const ELIT_ENDPOINT = 'https://econnector.elit.cz/InterCompany-1.75.0/BuyerService'
export const ELIT_COMPANY = 'ELIT_UA'
export const ELIT_APP = 'Forsage'
export const ELIT_BATCH = 50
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
export async function elitCall(body: string, fetchImpl: typeof fetch = fetch, timeoutMs = 30_000): Promise<string> {
  const envelope = '<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:b="http://buyer.elit.cz/"><soapenv:Body>'
    + body + '</soapenv:Body></soapenv:Envelope>'
  let response: Response
  try {
    response = await fetchImpl(ELIT_ENDPOINT, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '""' }, body: envelope })
  } catch { throw new SupplierError('Еліт не відповів. Спробуйте пізніше.', 502) }
  const text = await response.text().catch(() => '')
  const fault = xmlValue(text, 'faultstring')
  if (fault) {
    if (/login/i.test(fault)) throw new SupplierError('Еліт не прийняв логін або пароль', 422)
    throw new SupplierError('Еліт відхилив запит', 502)
  }
  if (!response.ok || !text.includes('Envelope')) throw new SupplierError('Еліт відповів з помилкою (код ' + response.status + ')', 502)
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
export async function elitList(credentials: { login: string; password: string }, numbers: readonly string[], fetchImpl: typeof fetch = fetch, timeoutMs = 30_000): Promise<ElitListAnswer> {
  const items = numbers.slice(0, ELIT_BATCH).map(number => '<items><itemNo>' + xmlEscape(number) + '</itemNo><qty>1</qty></items>').join('')
  const xml = await elitCall('<b:getListOfItems><arg0><CompanyName>' + xmlEscape(ELIT_COMPANY) + '</CompanyName><Login>' + xmlEscape(credentials.login)
    + '</Login><Password>' + xmlEscape(credentials.password) + '</Password><RequestId>' + Date.now() + '</RequestId><applicationId>' + ELIT_APP + '</applicationId>'
    + items + '</arg0></b:getListOfItems>', fetchImpl, timeoutMs)
  const ret = xmlBlocks(xml, 'return')[0] ?? ''
  const status = xmlValue(ret, 'StatusCode')
  const login = xmlValue(ret, 'LoginStatus')
  if (login && login !== 'AccessGranted') throw new SupplierError(LOGIN_REFUSED[login] ?? 'Еліт не підтвердив вхід', 422)
  if (status && status.startsWith('Login_')) throw new SupplierError(LOGIN_REFUSED.UserNotAllowed, 422)
  if (!ret || login !== 'AccessGranted') throw new SupplierError('Еліт не підтвердив доступ eConnector. Перевірте обліковий запис eCAT.', 422)
  return { items: xmlBlocks(ret, 'Item'), infos: xmlBlocks(ret, 'ItemsInfo'), status, login }
}
/** One exact article can require a lookup by ELIT's own internal number. Never repeat this per analogue. */
export async function elitByArticle(credentials: { login: string; password: string }, numbers: string[], fetchImpl: typeof fetch, timeout: number) {
  const deadline = Date.now() + timeout
  const answer = await elitList(credentials, numbers, fetchImpl, timeout)
  // A lone Item or ItemsInfo is not a price. Retry by the internal number once.
  const parsed = elitOffers(answer)
  if (parsed.offers.length || parsed.foreign || deadline - Date.now() < 1600) return answer
  const xml = await elitCall('<b:getItem><company>' + ELIT_COMPANY + '</company><login>' + xmlEscape(credentials.login) + '</login><password>'
    + xmlEscape(credentials.password) + '</password><activeItemNo>' + xmlEscape(numbers[0]) + '</activeItemNo></b:getItem>', fetchImpl, deadline - Date.now())
  const internal = xmlValue(xmlBlocks(xml, 'return')[0] ?? '', 'internalNo')
  if (!internal || numbers.includes(internal) || deadline - Date.now() < 600) return answer
  return elitList(credentials, [internal], fetchImpl, deadline - Date.now())
}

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
