import type { LocalDatabase } from '../db/localDatabase'
import { DEFAULT_TENANT_ID, type LocalProduct, type LocalProductUpsert } from '../db/localTypes'
import { readProductCatalogSnapshot } from './productCatalogSnapshot'

/**
 * 03.12.2026 (слово власника: «то товар є в базі під іншим артикулом, то по цьому штрихкоду інший товар — хотілося б
 * вводити в приходній накладній ці зміни, а не ловити постійно червоні попередження»).
 *
 * Кнопка «Забрати штрихкод у «X»» у червоному рядку накладної: штрихкод знімається з чужої картки X (основний чи
 * додатковий), а рядок накладної під час проведення ставить його своїй картці. Старий код не губиться: у примітці
 * картки X лишається запис, кому й коли його передано. Ціни, залишок, артикул і решта полів X не змінюються.
 * Картка товару в програмі додаткових штрихкодів не показує, тому це окрема дія, а не збереження картки.
 */
export interface ReleaseBarcodeInput {
  productId: string
  barcode: string
  /** Назва товару з рядка накладної, якому передається код (лише для запису в примітці). */
  toName?: string | null
  /** 03.12.2026: 'card' — код прибрали кнопкою ✕ у картці товару (а не з рядка накладної). */
  source?: 'invoice' | 'card'
}

type SaveProduct = (input: LocalProductUpsert) => LocalProduct

const clean = (value: unknown) => String(value ?? '').trim()
const codeKey = (value: unknown) => clean(value).replace(/[\s\-._/]+/g, '')

/** Чистий розрахунок: який основний і які додаткові коди лишаються в картці, коли один із них забрали. */
export function barcodesWithout(primary: string | null | undefined, extra: readonly string[], barcode: string): { barcode: string | null; additional: string[]; found: boolean } {
  const wanted = codeKey(barcode)
  const isWanted = (value: unknown) => Boolean(wanted) && codeKey(value) === wanted
  const rest = extra.map(clean).filter(Boolean).filter(code => !isWanted(code))
  const found = isWanted(primary) || rest.length !== extra.map(clean).filter(Boolean).length
  if (!isWanted(primary)) return { barcode: clean(primary) || null, additional: [...new Set(rest)], found }
  // Забрали основний: основним стає перший додатковий (етикетки з ним і далі скануються), інакше — без коду.
  const [next = null, ...others] = rest
  return { barcode: next, additional: [...new Set(others)], found }
}

export function releaseNote(previous: string | null | undefined, barcode: string, toName: string | null | undefined, when: Date, source: 'invoice' | 'card' = 'invoice'): string {
  const day = when.toLocaleDateString('uk-UA', { timeZone: 'Europe/Kyiv' })
  const line = source === 'card'
    ? `${day}: штрихкод ${clean(barcode)} прибрано з картки (кнопка ✕ у додаткових штрихкодах).`
    : `${day}: штрихкод ${clean(barcode)} передано в накладній товару «${clean(toName) || 'з накладної'}».`
  const before = clean(previous)
  return (before ? before + '\n' + line : line).slice(0, 2000)
}

export function releaseProductBarcode(db: LocalDatabase, save: SaveProduct, input: ReleaseBarcodeInput, tenant = DEFAULT_TENANT_ID, now = new Date()): LocalProduct {
  const productId = clean(input?.productId), barcode = clean(input?.barcode)
  if (!productId || !barcode || barcode.length > 64) throw new Error('Некоректний штрихкод або картка')
  const snapshot = readProductCatalogSnapshot(db, productId, tenant)
  const next = barcodesWithout(snapshot.barcode, snapshot.additional_barcodes ?? [], barcode)
  if (!next.found) throw new Error(`Штрихкод ${barcode} уже не належить картці «${snapshot.name}». Оновіть накладну й перевірте рядок ще раз.`)
  // Повний список кодів передаємо явно: лише так збереження картки справді прибирає код (а не робить його додатковим).
  // Крос-номери не передаємо: інакше збереження переписало б їх і загубило джерело й бренд (див. пакет 147).
  const { cross_numbers: _crosses, ...card } = snapshot
  return save({
    ...card,
    barcode: next.barcode,
    additional_barcodes: next.additional,
    notes: releaseNote(snapshot.notes, barcode, input.toName, now, input.source === 'card' ? 'card' : 'invoice'),
  })
}

/**
 * 03.12.2026 (випадок власника зі змазкою й щіткою K2): усі штрихкоди картки — основний і додаткові. Картка товару
 * показує додаткові списком із кнопкою ✕, щоб чужий код можна було прибрати, не відкриваючи базу.
 */
export function productBarcodes(db: LocalDatabase, productId: string, tenant = DEFAULT_TENANT_ID): { barcode: string | null; additional: string[] } {
  const id = clean(productId)
  if (!id) throw new Error('Некоректна картка')
  const snapshot = readProductCatalogSnapshot(db, id, tenant)
  return { barcode: clean(snapshot.barcode) || null, additional: [...new Set((snapshot.additional_barcodes ?? []).map(clean).filter(Boolean))] }
}
