/**
 * 29.11.2026, власник (скрин «Сайт → Каталог»): «у товарах має бути зрозуміло, що за постачальник і на якому складі
 * який залишок». Рядок товару постачальника: склади з кількістю (більші першими) і строк; рядок нашого товару: наш
 * склад і від кого був останній прихід. На телефоні — рядком під назвою, на ПК — окремою колонкою.
 */
export type StockLine = { warehouse: string; qty: number; days: number | null }
export interface StockRow {
  kind: 'ours' | 'supplier'; qty: number; supplier: string | null
  stock?: StockLine[]; days?: number | null; last_supplier?: string | null; last_received?: string | null
}

const qtyText = (qty: number) => Number.isInteger(qty) ? String(qty) : qty.toFixed(2)
/** Скільки складів показати в рядку; решта — «+N скл.» (усі — у картці товару). */
export const STOCK_IN_ROW = 3

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  // «20.11.26»: коротко, щоб на телефоні рядок «прихід Постачальник 20.11.26» вміщався.
  return `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getFullYear()).slice(-2)}`
}

/** «Київ 1 — 12 · Львів 1 — 2 · +2 скл. · від 3 дн.»; без залишку — «немає на складах». */
export function supplierStockText(row: StockRow, limit = STOCK_IN_ROW): string {
  const lines = row.stock ?? []
  if (!lines.length) return row.qty > 0 ? `${row.supplier ?? 'Постачальник'}: ${qtyText(row.qty)} шт` : 'немає на складах постачальника'
  const shown = lines.slice(0, limit).map(line => `${line.warehouse} — ${qtyText(line.qty)}`)
  if (lines.length > limit) shown.push(`+${lines.length - limit} скл.`)
  if (row.days != null) shown.push(`від ${row.days} дн.`)
  return shown.join(' · ')
}

/** «Наш склад: 4 · прихід Vitol 20.11.2026». */
export function ourStockText(row: StockRow): string {
  const parts = [`Наш склад: ${qtyText(row.qty)}`]
  if (row.last_supplier) parts.push(`прихід ${row.last_supplier}${row.last_received ? ' ' + shortDate(row.last_received) : ''}`)
  else if (row.last_received) parts.push(`прихід ${shortDate(row.last_received)}`)
  return parts.join(' · ')
}

export const stockText = (row: StockRow) => row.kind === 'ours' ? ourStockText(row) : supplierStockText(row)

/** Комірка «Склади» — на ПК окрема колонка, на телефоні рядок під назвою (класи задає місце виклику). */
export function StockCell({ row, className = '', wrap = false }: { row: StockRow; className?: string; wrap?: boolean }) {
  const text = stockText(row)
  const full = row.kind === 'supplier' && (row.stock?.length ?? 0) > STOCK_IN_ROW ? supplierStockText(row, Number.MAX_SAFE_INTEGER) : text
  const empty = row.qty <= 0
  // На телефоні рядок вузький: до двох рядків замість обрізаного «Київ 1 — 80 · Львів 2 —…» (знімок 29.11.2026).
  return <span className={`${wrap ? 'line-clamp-2' : 'truncate'} text-xs ${empty ? 'text-gray-400' : 'text-gray-600'} ${className}`} title={full} data-catalog-stock>{text}</span>
}
