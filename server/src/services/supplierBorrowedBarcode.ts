import { pool } from '../db/pg.js'
import { code } from './supplierApiService.js'
import { brandMatches } from './supplierArticleQuery.js'

/**
 * Штрихкод від іншого постачальника (06.12.2026, власник погодив пропозицію: «якщо деталь та сама — той самий виробник
 * і номер — показувати штрихкод від іншого постачальника»).
 *
 * GPL штрихкодів не дає зовсім, а Автотехнікс і Омега дають. Той самий товар у них записаний по-різному: у GPL перед
 * номером виробника стоїть код GPL («TVL 834440», «T915372», «T0 250 202 001»), у Автотехнікса — чистий номер
 * («834440»). Тому шукаємо в інших постачальників:
 *   - той самий ключ номера, або
 *   - ключ без 1–4 літер попереду, якщо далі лишається номер з 5+ знаків із цифрою («TVL834440» → «834440»);
 *   - номер виробника з дужок у кінці назви: у GPL поле номера часто — їхній внутрішній код, а справжній номер стоїть
 *     у назві («Опора кульова RUVILLE (915372)», «Фільтр повітряний ALPHA FILTER (AF156)»);
 *   - і обовʼязково той самий виробник (номер «123» у двох виробників — різні товари).
 * Замір на базі 06.12.2026: так знаходиться штрихкод для ~1 400 з ~15 100 товарів GPL у наявності (кожного одинадцятого).
 * Нічого не записується в базу: штрихкод підставляється при показі. Свій штрихкод постачальника і введений вручну —
 * завжди першими.
 */
/** Номер виробника з дужок у кінці назви: «… (0 250 202 001)» → «0250202001». Без цифри чи коротше 4 знаків — ні. */
export function nameNumber(name: unknown): string {
  const inside = /\(([^()]{3,40})\)\s*$/.exec(String(name ?? ''))?.[1] ?? ''
  const key = code(inside)
  return key.length >= 4 && /\d/.test(key) ? key : ''
}

export function numberKeys(numberCode: string, name?: unknown): string[] {
  const keys = [numberCode]
  const prefix = /^[A-ZА-ЯІЇЄҐ]{1,4}/.exec(numberCode)?.[0] ?? ''
  for (let cut = 1; cut <= prefix.length; cut++) {
    const rest = numberCode.slice(cut)
    if (rest.length >= 5 && /\d/.test(rest)) keys.push(rest)
  }
  keys.push(nameNumber(name))
  return [...new Set(keys.filter(Boolean))]
}

export interface BorrowRow { key: string; connection_id: string; number_code: string | null; number?: string | null; brand: string | null; name?: string | null }
export interface Borrowed { barcode: string; supplier: string }
type Query = (text: string, values: unknown[]) => Promise<{ rows: any[] }>

export async function borrowedBarcodes(tenantId: string, rows: readonly BorrowRow[], query: Query = (text, values) => pool.query(text, values)): Promise<Map<string, Borrowed>> {
  const result = new Map<string, Borrowed>()
  const wanted = rows.map(row => ({ row, keys: numberKeys(String(row.number_code || code(row.number)), row.name) })).filter(item => item.keys.length && item.row.brand)
  if (!wanted.length) return result
  const all = [...new Set(wanted.flatMap(item => item.keys))]
  const found = (await query(
    `SELECT o.connection_id::text AS connection_id, o.number_code, o.brand, COALESCE(o.custom_barcode, o.barcode) AS barcode, c.name AS supplier
       FROM supplier_offers o JOIN supplier_api_connections c ON c.id = o.connection_id
      WHERE o.tenant_id = $1 AND o.number_code = ANY($2::text[]) AND COALESCE(o.custom_barcode, o.barcode) IS NOT NULL
      LIMIT 2000`, [tenantId, all])).rows
  for (const { row, keys } of wanted) {
    // Точний номер — першим, далі коротші ключі.
    for (const key of keys) {
      const hit = found.find(other => other.number_code === key && other.connection_id !== row.connection_id && brandMatches(other.brand, [code(row.brand)]))
      if (hit) { result.set(row.key, { barcode: String(hit.barcode), supplier: String(hit.supplier) }); break }
    }
  }
  return result
}
