import { numberCode as code, restQty, autotechnicsPartNumber } from './autotechnics'
const GPL_BASE = 'https://back.online.gpl.ua'

// Desktop parsers follow the server feed contracts without importing the cloud database or web runtime.
const kopecks = (uah: unknown) => { const n = Number(uah); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0 }
export interface OmegaItem { ProductId?: unknown; Card?: unknown; Number?: unknown; BrandDescription?: unknown; Description?: unknown; DescriptionUkr?: unknown
  Price?: unknown; BarCode?: unknown; ImageUrl?: unknown; Rests?: Array<{ Key?: unknown; Value?: unknown }> }
export interface OfferRow { external_id: string; number: string; number_code: string; brand: string | null; name: string; barcode: string | null; image_url: string | null
  purchase_price: number; retail_price: number; stock: Array<{ w: string; q: number }>; total_qty: number
  /** 25.11.2026: опис і категорія від постачальника (GPL дає їх у прайсі; Омега — ні). */
  description?: string | null; category_name?: string | null }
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
export interface GplItem { cid?: unknown; category?: unknown; brand?: unknown; article?: unknown; partNumber?: unknown; name?: unknown; description?: unknown
  imagePath?: unknown; prices?: Array<{ id?: unknown; name?: unknown; price?: unknown }>; warehouses?: Array<{ id?: unknown; name?: unknown; quantity?: unknown }> }
export type GplOffer = OfferRow & { description: string | null; category_name: string | null }
const money = (value: unknown) => {
  const number = Number(String(value ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : 0
}
/** Роздрібна (рекомендована) ціна — не закупка. */
const isRetailName = (name: string) => /роздр|розн|рекоменд|ррц|rrp|retail/i.test(name)

/**
 * Закупка з кількох цін GPL: найменша з тих, що не «роздрібні/рекомендовані». Назви цін записуються в meta
 * підключення — власник бачить, яку ціну взято (у реальному прайсі назв ще не бачили).
 */
export function gplPurchase(prices: GplItem['prices']): { kopecks: number; name: string | null } {
  const list = (Array.isArray(prices) ? prices : []).map(price => ({ name: String(price?.name ?? '').trim(), kopecks: money(price?.price) })).filter(price => price.kopecks > 0)
  const candidates = list.filter(price => !isRetailName(price.name))
  const pick = (candidates.length ? candidates : list).sort((a, b) => a.kopecks - b.kopecks)[0]
  return pick ? { kopecks: pick.kopecks, name: pick.name || null } : { kopecks: 0, name: null }
}

/** Фото: повна https-адреса або шлях на сервері GPL. */
export function gplImage(value: unknown): string | null {
  const path = String(value ?? '').trim()
  if (!path) return null
  if (/^https:\/\//.test(path)) return path.slice(0, 600)
  if (/^\/?[\w./%-]+$/.test(path)) return (GPL_BASE + '/' + path.replace(/^\//, '')).slice(0, 600)
  return null
}

/** Рядок прайсу GPL → товар під замовлення. Без коду, артикула, назви чи ціни — пропускаємо. Ціну продажу ставить спільний запис. */
export function gplOffer(item: GplItem): GplOffer | null {
  const external = String(item.cid ?? '').trim().slice(0, 80)
  const number = String(item.article || item.partNumber || '').trim().slice(0, 120)
  const name = String(item.name ?? '').trim().slice(0, 400)
  const purchase = gplPurchase(item.prices).kopecks
  if (!external || !number || !code(number) || !name || !purchase) return null
  const stock = (Array.isArray(item.warehouses) ? item.warehouses : [])
    .map(w => ({ w: String(w?.name ?? '').trim().slice(0, 120), q: restQty(w?.quantity) })).filter(rest => rest.w && rest.q > 0)
  return {
    external_id: external, number, number_code: code(number).slice(0, 120), brand: String(item.brand ?? '').trim().slice(0, 120) || null, name,
    barcode: null, image_url: gplImage(item.imagePath), purchase_price: purchase, retail_price: 0, stock, total_qty: stock.reduce((sum, rest) => sum + rest.q, 0),
    description: String(item.description ?? '').trim().slice(0, 4000) || null, category_name: String(item.category ?? '').trim().slice(0, 200) || null,
  }
}
const FIXED_KEYS = new Set(['Brand', 'ItemNo', 'Name', 'SalesOrderMultiple', 'Price', 'CustomCategoryCode', 'Barcode', 'CatBrandNo', 'CatBrand', 'CatItemNo'])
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
    complete: () => !inString && !capturing && stack.length === 0,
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
/**
 * Рядок прайсу → товар під замовлення. Склади, яких немає серед доступних клієнту (location/list), відкидаємо й
 * повертаємо їхні назви, щоб було видно в журналі. Без коду рядка, номера, назви чи ціни — null.
 */
export function priceRowToOffer(row: Record<string, unknown>, warehouses: Map<string, string>, skipped?: Set<string>): OfferRow | null {
  const external = String(row.ItemNo ?? '').trim().slice(0, 80)
  const brand = String(row.Brand ?? row.CatBrand ?? '').trim().slice(0, 120)
  // 04.12.2026: CatItemNo «0» — номера немає (autotechnicsPartNumber бере його з коду рядка).
  const number = autotechnicsPartNumber(row.CatItemNo, external, brand)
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
export interface OfferCross { code: string; code_key: string; brand: string; replacement_type: string | null }

/** Відповідь Омеги → чисті рядки: без порожніх кодів і повторів, не більше 300. */
export function crossRows(data: unknown): OfferCross[] {
  const list = Array.isArray(data) ? data : []
  const seen = new Set<string>()
  const rows: OfferCross[] = []
  for (const raw of list) {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const text = String(item.Code ?? '').trim().slice(0, 120)
    const key = code(text).slice(0, 120)
    if (!key) continue
    const brand = String(item.Brand ?? '').trim().slice(0, 120)
    const id = key + '|' + brand.toLocaleUpperCase('uk-UA')
    if (seen.has(id)) continue
    seen.add(id)
    rows.push({ code: text, code_key: key, brand, replacement_type: String(item.ReplacementType ?? '').trim().slice(0, 120) || null })
    if (rows.length >= 300) break
  }
  return rows
}
