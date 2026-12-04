import { pool, runTransaction } from '../db/pg.js'
import { AppError } from '../middleware/errorHandler.js'
import { namesConflict } from './partKind.js'
import { code, takeCall, type OfferRow, type OmegaDeps } from './supplierApiService.js'
import type { OfferCross } from './supplierCrosses.js'
import { autotechnicsOffer, autotechnicsSearch, withAutotechnicsToken } from './supplierAutotechnics.js'

/**
 * Крос-номери Автотехнікса. Слово власника 04.12.2026: «у Автотехнікса теж мають бути крос-номери, і працювати в програмі,
 * як омегівські; і розділити, як в Омезі: колодки до колодок, щоб до колодок не підвʼязались кроси масляного фільтра».
 *
 * Окремого методу кросів в API Автотехнікса немає (опис eCom.OpenApi.v2, 03.12.2026). Але item/search за номером віддає
 * не лише товар із цим номером, а й аналоги (за TecDoc, OE-номером, номером імпортера). Тому:
 *  - товар із шуканим номером отримує кросами інші знайдені номери — ЛИШЕ того самого виду деталі (namesConflict, як в Омеги);
 *  - якщо шукали номер, якого серед знайдених немає (OE-номер виробника авто), — він записується знайденим товарам як OE,
 *    і наступного разу аналоги за ним знаходяться з бази, навіть коли Автотехнікс не відповідає.
 * Далі все як в Омеги: «Аналоги» в бланку (searchCrosses) і кроси для наших карток (linkedOfferCrossNumbers → головний ПК).
 */
export const AUTOTECHNICS_CROSS_TYPE = 'аналог (Автотехнікс)'
/**
 * Скільки товарів отримують кроси за прохід планувальника (раз на 5 хв; запит на кожен — із спільного ліміту takeCall:
 * ≤20/хв, ≤250/год). 04.12.2026, слово власника: «вмикаємо викачування кросів — програма йде по артикулах, але так, щоб
 * не отримати бан». 10 за прохід ≈ 120 запитів/год: ще ~24/год — оновлення цін наших карток, решта — живий пошук менеджерів.
 */
export const AUTOTECHNICS_CROSSES_PER_RUN = 10
/** Автотехнікс сказав «зачекайте» чи заблокував — кроси стоять стільки (живий пошук і прайс не зупиняються). */
export const AUTOTECHNICS_CROSSES_PAUSE_MS = 60 * 60_000

export interface AutotechnicsCrossSet { crosses: Map<string, OfferCross[]>; oe: Array<{ external_id: string; code: string; code_key: string }> }

/** Чисто: що з відповіді пошуку за номером needle стає кросами й OE-номерами. */
export function autotechnicsCrossSet(needle: string, offers: readonly OfferRow[]): AutotechnicsCrossSet {
  const key = code(needle)
  const crosses = new Map<string, OfferCross[]>()
  const oe: AutotechnicsCrossSet['oe'] = []
  if (!key) return { crosses, oe }
  const sources = offers.filter(offer => offer.number_code === key)
  for (const source of sources) {
    const seen = new Set<string>()
    const rows: OfferCross[] = []
    for (const other of offers) {
      if (other.number_code === source.number_code || !other.number_code) continue
      // Вид деталі: фільтр не стає кросом колодок, навіть якщо Автотехнікс віддав їх за одним OE-номером.
      if (namesConflict(source.name, other.name)) continue
      const brand = String(other.brand ?? '').trim().slice(0, 120)
      const id = other.number_code + '|' + brand.toLocaleUpperCase('uk-UA')
      if (seen.has(id)) continue
      seen.add(id)
      rows.push({ code: other.number.slice(0, 120), code_key: other.number_code.slice(0, 120), brand, replacement_type: AUTOTECHNICS_CROSS_TYPE })
      if (rows.length >= 300) break
    }
    crosses.set(source.external_id, rows)
  }
  // OE-номер виробника авто (серед знайдених такого номера немає): записуємо його тим, хто між собою одного виду.
  if (!sources.length && key.length >= 5 && offers.length) {
    const reference = offers[0].name
    for (const offer of offers) {
      if (namesConflict(reference, offer.name)) continue
      oe.push({ external_id: offer.external_id, code: needle.trim().slice(0, 120), code_key: key.slice(0, 120) })
    }
  }
  return { crosses, oe }
}

type Connection = { id: string; tenant_id: string; api_key: string }

/** Зберегти: кроси товару — замінити повністю й позначити «кроси перевірено»; OE — додати. */
export async function saveAutotechnicsCrosses(connection: Pick<Connection, 'id' | 'tenant_id'>, set: AutotechnicsCrossSet, checked: readonly string[] = []) {
  const ids = [...new Set([...set.crosses.keys(), ...checked])]
  if (!ids.length && !set.oe.length) return
  await runTransaction(async client => {
    for (const externalId of ids) {
      const rows = set.crosses.get(externalId) ?? []
      await client.query('DELETE FROM supplier_offer_crosses WHERE connection_id = $1 AND external_id = $2', [connection.id, externalId])
      if (rows.length) await client.query(
        `INSERT INTO supplier_offer_crosses (tenant_id, connection_id, external_id, code, code_key, brand, replacement_type)
         SELECT $1, $2, $3, x.code, x.code_key, x.brand, x.replacement_type FROM jsonb_to_recordset($4::jsonb) AS x(code text, code_key text, brand text, replacement_type text)
         ON CONFLICT DO NOTHING`, [connection.tenant_id, connection.id, externalId, JSON.stringify(rows)])
      await client.query('UPDATE supplier_offers SET crosses_checked_at = now() WHERE connection_id = $1 AND external_id = $2', [connection.id, externalId])
    }
    if (set.oe.length) await client.query(
      `INSERT INTO supplier_offer_oe (tenant_id, connection_id, external_id, code, code_key, car_model)
       SELECT $1, $2, x.external_id, x.code, x.code_key, '' FROM jsonb_to_recordset($3::jsonb) AS x(external_id text, code text, code_key text)
        WHERE EXISTS (SELECT 1 FROM supplier_offers o WHERE o.connection_id = $2 AND o.external_id = x.external_id)
       ON CONFLICT DO NOTHING`, [connection.tenant_id, connection.id, JSON.stringify(set.oe)])
  })
}

type Write = (tenantId: string, connectionId: string, offers: OfferRow[]) => Promise<void>

/**
 * Кроси одного товару: питаємо Автотехнікс його номером, знайдене записуємо (ціни й залишки аналогів теж свіжі), кроси
 * зберігаємо. false — ліміт запитів вичерпано (спробуємо пізніше).
 */
export async function fetchAutotechnicsCrosses(connection: Connection, externalId: string, write: Write, deps: OmegaDeps = {}): Promise<boolean> {
  const offer = (await pool.query('SELECT number FROM supplier_offers WHERE connection_id = $1 AND external_id = $2', [connection.id, externalId])).rows[0]
  if (!offer) return true
  if (!await takeCall(connection.id)) return false
  const items = await withAutotechnicsToken(connection, deps, token => autotechnicsSearch(token, String(offer.number), deps, 20_000))
  const offers = items.map(autotechnicsOffer).filter((row): row is OfferRow => Boolean(row))
  if (offers.length) await write(connection.tenant_id, connection.id, offers)
  await saveAutotechnicsCrosses(connection, autotechnicsCrossSet(String(offer.number), offers), [externalId])
  return true
}

/**
 * Фоном — кроси ВСІХ товарів Автотехнікса, по черзі: спершу привʼязані до НАШИХ карток, далі ті, що є в наявності
 * (більше штук — раніше), далі решта. Один пошук дає кроси всім товарам із цим номером (різних брендів) — вони теж
 * позначаються перевіреними. Автотехнікс просить зачекати (429) чи блокує (423) — пауза на годину, запис у last_error.
 */
export async function syncAutotechnicsCrossesStep(connection: Connection & { meta?: Record<string, unknown> | null }, write: Write, deps: OmegaDeps & { now?: number } = {}, max = AUTOTECHNICS_CROSSES_PER_RUN) {
  const now = deps.now ?? Date.now()
  const paused = Date.parse(String(connection.meta?.crosses_paused_until ?? ''))
  if (Number.isFinite(paused) && paused > now) return { fetched: 0, stopped: 'paused' as const }
  const { rows } = await pool.query(
    `SELECT external_id FROM supplier_offers WHERE connection_id = $1 AND crosses_checked_at IS NULL
      ORDER BY (product_id IS NOT NULL) DESC, (total_qty > 0) DESC, total_qty DESC, external_id LIMIT $2`, [connection.id, max])
  let fetched = 0
  for (const row of rows) {
    try {
      if (!await fetchAutotechnicsCrosses(connection, String(row.external_id), write, deps)) return { fetched, stopped: 'limit' as const }
    } catch (error) {
      const refused = error instanceof AppError && (error.code === 'SUPPLIER_LIMIT' || /заблокував/.test(error.message))
      if (!refused) throw error
      await pool.query(`UPDATE supplier_api_connections SET last_error = $2, updated_at = now(),
          meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('crosses_paused_until', $3::text) WHERE id = $1`,
        [connection.id, ('Кроси на паузі на годину: ' + error.message).slice(0, 500), new Date(now + AUTOTECHNICS_CROSSES_PAUSE_MS).toISOString()])
      return { fetched, stopped: 'paused' as const }
    }
    fetched += 1
  }
  return { fetched, stopped: null }
}
