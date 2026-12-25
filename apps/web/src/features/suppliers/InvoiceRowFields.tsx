import { useRef, useState } from 'react'
import { formatMoney } from '@/lib/utils'
import { AiInvoiceLineMatch } from './AiInvoiceLineMatch'
import { InvoiceLineProblem } from './InvoiceLineProblem'
import { invoiceLineRetailProblem, invoicePurchaseJump, normalizeInvoiceUnit, parseDecimalInput, type LineItem } from './invoiceFormModel'
import type { InvoiceMoneyField, InvoiceRowApi } from './invoiceRowApi'
import { looksLikeBarcode } from './invoiceRowsAppend'

/** Клік у поле: курсор і виділення ставить обробник входу (onFocus), інакше клік знімає виділення. Другий клік — звичайний. */
export function focusOnPress(event: React.MouseEvent<HTMLInputElement>) {
  if (event.button !== 0 || document.activeElement === event.currentTarget) return
  event.preventDefault()
  event.currentTarget.focus()
}

/**
 * Кількість. Під час набору поле показує саме те, що людина ввела (його можна очистити й набрати заново); при вході все
 * виділено. 24.12.2026: без виділення набране «4» дописувалось до «1» і виходила кількість 41. Код сканера, що потрапив сюди,
 * кількістю не стає: повертається попередня кількість, а товар додається окремим рядком.
 */
export function InvoiceQuantityInput({ rowKey, value, className, onChange, onKeyDown, onScan }: {
  rowKey: string; value: number; className: string
  onChange: (raw: string) => void
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void
  onScan: (code: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const before = useRef(value)
  // Кількість змінили не з поля (скан, «+», злиття рядків) — показуємо її, а не старий набір.
  const shown = draft !== null && Math.max(0, parseDecimalInput(draft, 0)) === value ? draft : String(value)
  return (
    <input data-invoice-quantity={rowKey} type="number" step="1" min="0" aria-label="Кількість" value={shown}
      onMouseDown={focusOnPress}
      onFocus={event => { before.current = value; event.currentTarget.select() }}
      onChange={event => { setDraft(event.target.value); onChange(event.target.value) }}
      onBlur={() => setDraft(null)}
      onKeyDown={event => {
        const typed = event.currentTarget.value
        if (event.key === 'Enter' && looksLikeBarcode(typed)) {
          event.preventDefault()
          setDraft(null)
          onChange(String(before.current))
          onScan(typed.trim())
          return
        }
        onKeyDown?.(event)
      }} className={className} />
  )
}

/** Націнка рядка, %. Поки ціни продажу немає — порожня, а не «−100» (24.12.2026). */
export function markupPercent(item: Pick<LineItem, 'purchase_price' | 'retail_price'>): number | null {
  if (!(item.purchase_price > 0) || !(item.retail_price > 0)) return null
  return Math.round((item.retail_price / item.purchase_price - 1) * 100)
}

export function InvoiceMarkupInput({ item, className, onPrice }: {
  item: LineItem; className: string; onPrice: (kopecks: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const percent = markupPercent(item)
  return (
    <input type="number" min="-100" aria-label="Націнка, %" className={className} disabled={item.purchase_price <= 0}
      value={draft ?? (percent === null ? '' : String(percent))}
      onMouseDown={focusOnPress}
      onFocus={event => event.currentTarget.select()}
      onChange={event => {
        setDraft(event.target.value)
        const typed = Number(event.target.value)
        if (event.target.value.trim() && Number.isFinite(typed)) onPrice(Math.round(item.purchase_price * (1 + typed / 100)))
      }}
      onBlur={() => setDraft(null)} />
  )
}

export function InvoiceMoneyInput({ item, index, field, api, className }: {
  item: LineItem; index: number; field: InvoiceMoneyField; api: InvoiceRowApi; className: string
}) {
  const purchase = field === 'purchase_price'
  const noMarkup = !purchase && item.purchase_price > 0 && invoiceLineRetailProblem(item) !== null
  return (
    <input type="text" inputMode="decimal"
      value={api.money.value(index, field, item[field])}
      data-invoice-price={purchase ? 'purchase' : 'retail'} aria-invalid={api.money.invalid(index, field)}
      onMouseDown={focusOnPress}
      onFocus={event => api.money.begin(index, field, item[field], event.currentTarget)}
      onPaste={event => { event.preventDefault(); api.money.paste(index, field, event.clipboardData.getData('text')) }}
      onChange={event => api.money.change(index, field, event.target.value)}
      onKeyDown={event => api.keyDown(event, index, purchase ? 'purchase' : 'retail')}
      onBlur={() => api.money.finish(index, field)}
      title={noMarkup ? 'Ціна продажу не вища за закупівельну — зробіть націнку' : undefined}
      className={className + (purchase ? ' border-gray-200' : noMarkup ? ' border-amber-400 bg-amber-50 text-amber-900' : ' border-gray-200 bg-white')} />
  )
}

export function InvoicePreviousPrice({ item }: { item: LineItem }) {
  if (!item.product_base?.purchase_price || item.product_base.purchase_price === item.purchase_price || invoicePurchaseJump(item)) return null
  return <p className="mt-1 whitespace-nowrap text-right text-sm text-gray-600">Було {formatMoney(item.product_base.purchase_price)}</p>
}

const UNITS = ['шт', 'кг', 'компл', 'л', 'м']
export function InvoiceUnitSelect({ item, className, onChange }: { item: LineItem; className: string; onChange: (unit: string) => void }) {
  return (
    <select aria-label="Одиниця" value={item.ai_review ? item.unit || 'шт' : normalizeInvoiceUnit(item.unit)} onChange={event => onChange(event.target.value)} className={className}>
      {item.ai_review && item.unit && !UNITS.includes(item.unit) && <option value={item.unit}>{item.unit}</option>}
      {UNITS.map(unit => <option key={unit} value={unit}>{unit}</option>)}
    </select>
  )
}

export function InvoiceMarkupSelect({ index, api, label, className }: { index: number; api: InvoiceRowApi; label: string; className: string }) {
  return (
    <select value="" title="Націнка: за таблицею або швидкий відсоток" className={className}
      onChange={event => {
        const value = event.target.value
        event.target.value = ''
        if (value === 'grid') api.recalcByGrid(index)
        else if (value) api.quickPercent(index, parseFloat(value))
      }}>
      <option value="">{label}</option>
      <option value="grid">За таблицею</option>
      {api.quickPercents.map(percent => <option key={percent} value={percent}>{percent}%</option>)}
    </select>
  )
}

/** Над назвою: збіг, який запропонував розбір, і попередження про різку зміну закупки. */
export function InvoiceRowNotes({ item, api }: { item: LineItem; api: InvoiceRowApi }) {
  const jump = invoicePurchaseJump(item)
  return (
    <>
      <AiInvoiceLineMatch item={item} disabled={api.saving} choose={product => api.chooseAi(item.client_key, product)} setUnit={unit => api.setAiUnit(item.client_key, unit)} />
      {jump && <p role="note" className="mt-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">Закупка в картці {(jump.before / 100).toFixed(2)} грн, стане {(jump.after / 100).toFixed(2)} грн — перевірте, що це той самий товар.</p>}
    </>
  )
}

export function InvoiceRowProblem({ item, api }: { item: LineItem; api: InvoiceRowApi }) {
  if (api.problem.key !== item.client_key) return null
  return <InvoiceLineProblem name={item.product_name} item={item} message={api.problem.message}
    onResolved={api.clearProblem} onAsk={() => api.askAssistant(item)} onChoose={product => api.chooseCard(item.client_key, product)} />
}
