import { pool } from '../db/pg.js'
import { code } from './supplierApiService.js'
import { namesConflict } from './partKind.js'
import { factoryBarcode } from './supplierBarcode.js'

/**
 * 04.12.2026, слово власника: «артикули також підставляти від постачальників усіх. Якщо цей штрихкод належить номеру
 * SACHS — артикул у нас саксівський; внутрішні коди нам не потрібні, ми ними не користуємося».
 *
 * Для НАШИХ карток, привʼязаних до товарів постачальників (привʼязка однозначна: номер виробника — артикул картки чи
 * окреме слово в її назві, і той самий бренд — matchOffers), сервер віддає артикул виробника й заводський штрихкод.
 * Головний ПК сам вирішує, що з цього записати в картку (supplierCardCodeImport.ts у вебі): лише замість ВНУТРІШНЬОГО
 * артикулу чи штрихкоду або в порожнє поле.
 *
 * Нічого не вгадуємо:
 *  - різні номери в різних постачальників для однієї картки — артикул не пропонуємо;
 *  - різні заводські коди — код не пропонуємо;
 *  - вид деталі товару постачальника не той, що в картці (фільтр ↔ колодки), — цей товар не рахуємо.
 */
export interface OfferCodes { number: string; number_code: string; brand: string | null; barcode: string | null; name: string; provider: string }
export interface CardCodes { program_product_id: string; number: string | null; brand: string | null; barcode: string | null }

export const CARD_CODES_PAGE = 200
// Автотехнікс віддає номер із каталогу виробника (CatItemNo), Омега — свій запис номера; GPL — без штрихкодів.
const PROVIDER_ORDER = ['autotechnics', 'omega', 'gpl']

const upper = (value: string) => value.normalize('NFKC').toLocaleUpperCase('uk-UA')

/** Що з товарів постачальника годиться для однієї картки. */
export function cardCodesFrom(productId: string, cardName: string, offers: readonly OfferCodes[]): CardCodes {
  const fitting = offers.filter(offer => !namesConflict(offer.name, cardName))
  const codes = new Set(fitting.map(offer => offer.number_code || code(offer.number)).filter(Boolean))
  let number: string | null = null, brand: string | null = null
  if (codes.size === 1) {
    // Запис номера: той, що стоїть у назві картки буквально («OX 386 D» чи «OX386D»), інакше — за постачальником.
    const name = upper(cardName)
    const ranked = [...fitting].filter(offer => offer.number.trim())
      .sort((a, b) => Number(name.includes(upper(b.number.trim()))) - Number(name.includes(upper(a.number.trim())))
        || rank(a.provider) - rank(b.provider))
    number = ranked[0]?.number.trim() ?? null
    brand = ranked[0]?.brand ?? null
  }
  const barcodes = new Set(fitting.map(offer => factoryBarcode(offer.barcode)).filter((value): value is string => Boolean(value)))
  return { program_product_id: productId, number, brand, barcode: barcodes.size === 1 ? [...barcodes][0] : null }
}
const rank = (provider: string) => { const index = PROVIDER_ORDER.indexOf(provider); return index < 0 ? PROVIDER_ORDER.length : index }

/**
 * Порція карток у порядку їхнього коду — after: код останньої картки попередньої порції. Індекс (tenant_id, product_id).
 * Головний ПК проходить увесь список раз на добу; рішення «чи міняти» ухвалює він, тож повторний прохід нічого не ламає.
 */
export async function linkedOfferCardCodes(tenantId: string, after: string | null, limit = CARD_CODES_PAGE): Promise<{ cards: CardCodes[]; next_after: string | null }> {
  const { rows } = await pool.query(
    `WITH cards AS (
       SELECT DISTINCT o.product_id FROM supplier_offers o
        WHERE o.tenant_id = $1 AND o.product_id IS NOT NULL AND ($2::uuid IS NULL OR o.product_id > $2::uuid)
        ORDER BY o.product_id LIMIT $3)
     SELECT k.product_id, p.name AS card_name, p.id IS NOT NULL AS alive,
            (SELECT json_agg(json_build_object('number', o.number, 'number_code', o.number_code, 'brand', o.brand,
                     'barcode', COALESCE(o.custom_barcode, o.barcode), 'name', COALESCE(o.custom_name, o.name), 'provider', c.provider))
               FROM supplier_offers o JOIN supplier_api_connections c ON c.id = o.connection_id
              WHERE o.tenant_id = $1 AND o.product_id = k.product_id) AS offers
       FROM cards k LEFT JOIN products p ON p.id = k.product_id AND p.tenant_id = $1 AND p.deleted_at IS NULL
      ORDER BY k.product_id`, [tenantId, after, limit])
  // Курсор — остання картка порції, навіть видалена: інакше коротша порція виглядала б кінцем списку.
  const nextAfter = rows.length >= limit ? String(rows[rows.length - 1].product_id) : null
  const cards = rows.filter((row: any) => row.alive).map((row: any) => cardCodesFrom(String(row.product_id), String(row.card_name ?? ''),
    (Array.isArray(row.offers) ? row.offers : []).map((offer: any) => ({
      number: String(offer.number ?? ''), number_code: String(offer.number_code ?? ''), brand: offer.brand ?? null,
      barcode: offer.barcode ?? null, name: String(offer.name ?? ''), provider: String(offer.provider ?? ''),
    }))))
  return { cards, next_after: nextAfter }
}
