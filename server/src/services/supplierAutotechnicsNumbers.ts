import { pool } from '../db/pg.js'
import { code } from './supplierApiService.js'
import { autotechnicsPartNumber } from './supplierAutotechnics.js'

/**
 * 05.12.2026 (пакет 167, власник: «усе з Автотехнікса підтягує…» — розбір бланка замовлення): у хмарі лишилось 18 597
 * товарів Автотехнікса з каталожним номером «0» (у копії прайсів на головному ПК — 25 185). Виправлення 04.12
 * (autotechnicsPartNumber) ставить справжній номер лише коли рядок переписується, а переписується він тільки при зміні
 * ціни чи залишку — тож товари, де нічого не мінялось, за номером не знаходились ні в хмарі, ні без інтернету.
 *
 * Цей крок планувальника виправляє їх сам, малими порціями (на таблиці 11 індексів — масово не можна): номер рахуємо
 * тим самим правилом із коду рядка, час зміни оновлюємо — копія прайсів на головному ПК забирає рядок наступним ходом.
 * Ціни, залишки, назви не чіпає. Коли таких рядків не лишилось — один короткий запит за індексом (tenant_id, number_code).
 */
export const ZERO_NUMBERS_PER_RUN = 300
/** Як виглядає «номера немає» після зведення до ключа: самі нулі. */
export const ZERO_NUMBER_CODES = ['0', '00', '000', '0000'] as const

export interface ZeroNumberRow { external_id: string; brand: string | null }
export interface FixedNumber { external_id: string; number: string; number_code: string }

/** Справжні номери для рядків із «0»; рядок, де й код рядка не дає номера, пропускаємо. */
export function fixedZeroNumbers(rows: readonly ZeroNumberRow[]): FixedNumber[] {
  const fixed: FixedNumber[] = []
  for (const row of rows) {
    const number = autotechnicsPartNumber('0', row.external_id, row.brand)
    const numberCode = code(number).slice(0, 120)
    if (!number || !/[1-9\p{L}]/u.test(numberCode)) continue
    fixed.push({ external_id: row.external_id, number, number_code: numberCode })
  }
  return fixed
}

export async function fixAutotechnicsZeroNumbersStep(connection: { id: string; tenant_id: string }, max = ZERO_NUMBERS_PER_RUN): Promise<number> {
  // Код рядка без жодної літери й ненульової цифри номера не дасть — такі не беремо, інакше порція крутилась би на місці.
  const { rows } = await pool.query(
    `SELECT external_id, brand FROM supplier_offers
      WHERE tenant_id = $1 AND number_code = ANY($3::text[]) AND connection_id = $2 AND external_id ~ '[1-9[:alpha:]]'
      LIMIT $4`, [connection.tenant_id, connection.id, ZERO_NUMBER_CODES, max])
  const fixed = fixedZeroNumbers(rows.map((row: { external_id: unknown; brand: unknown }) => ({ external_id: String(row.external_id), brand: row.brand == null ? null : String(row.brand) })))
  if (!fixed.length) return 0
  const result = await pool.query(
    `UPDATE supplier_offers o SET number = x.number, number_code = x.number_code, updated_at = now()
       FROM jsonb_to_recordset($2::jsonb) AS x(external_id text, number text, number_code text)
      WHERE o.connection_id = $1 AND o.external_id = x.external_id AND o.number_code = ANY($3::text[])`,
    [connection.id, JSON.stringify(fixed), ZERO_NUMBER_CODES])
  return result.rowCount ?? fixed.length
}
