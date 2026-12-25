import { Barcode, Trash2 } from 'lucide-react'
import { formatMoney } from '@/lib/utils'
import { visibleSku } from '@/features/products/visibleSku'
import { RowPhotoCell } from './RowPhotoCell'
import { InvoiceRowCard } from './InvoiceRowCard'
import { InvoiceCategorySelect } from './InvoiceCategorySelect'
import { invoiceMatchProblems } from './aiInvoiceMatching'
import { InvoiceMarkupInput, InvoiceMarkupSelect, InvoiceMoneyInput, InvoicePreviousPrice, InvoiceQuantityInput, InvoiceRowNotes, InvoiceRowProblem, InvoiceUnitSelect } from './InvoiceRowFields'
import type { InvoiceRowProps } from './invoiceRowApi'

const LABEL = 'block text-xs font-semibold text-gray-500 mb-0.5'
const FIELD = 'border rounded-lg px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400'
const STEP = 'shrink-0 w-10 h-10 rounded-lg border border-gray-200 text-gray-600 font-bold disabled:opacity-40'

/**
 * Рядок накладної на телефоні. 24.12.2026 (огляд приходу): назва — повністю, у два рядки; кількість і закупка — одразу
 * під нею (раніше між ними стояли артикул, категорія, одиниця й штрихкод, і до кількості треба було гортати).
 */
export function InvoicePhoneRow({ item, index, api }: InvoiceRowProps) {
  const hasProblem = invoiceMatchProblems(item).length > 0 || api.problem.key === item.client_key
  return (
    <div data-invoice-row={item.client_key} className={hasProblem ? 'p-3 space-y-3 bg-red-50 ring-2 ring-red-200' : 'p-3 space-y-3'}>
      <div className="flex items-start gap-2">
        <input type="checkbox" aria-label={'Вибрати ' + (item.product_name || 'рядок')} checked={api.selected(item.client_key)}
          onChange={event => api.toggle(item.client_key, event.target.checked)} className="mt-3 w-5 h-5 accent-yellow-400" />
        <RowPhotoCell photoUrl={item.photo_url ?? null} productId={item.product_id || 'new_' + index} onPhotoUpdated={url => api.setPhoto(item.client_key, url)} />
        <div className="min-w-0 flex-1">
          <InvoiceRowNotes item={item} api={api} />
          <textarea rows={2} aria-label="Назва товару" value={item.product_name} placeholder="Назва товару"
            onChange={event => api.update(index, 'product_name', event.target.value.replace(/\r?\n/g, ' '))}
            onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
            className={FIELD + ' block w-full resize-none [field-sizing:content] border-gray-200 bg-white font-medium leading-snug'} />
          <InvoiceRowProblem item={item} api={api} />
        </div>
        {api.canEdit && (
          <button type="button" onClick={() => api.remove(index)} className="shrink-0 p-2 text-red-300 hover:text-red-500" aria-label="Видалити рядок"><Trash2 size={18} /></button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <span className={LABEL}>К-сть</span>
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Менше" disabled={item.qty <= 1} onClick={() => api.update(index, 'qty', Math.max(1, item.qty - 1))} className={STEP}>−</button>
            <InvoiceQuantityInput rowKey={item.client_key} value={item.qty} onScan={api.scanned} onChange={raw => api.update(index, 'qty', raw)}
              className="w-full min-w-0 text-center border border-gray-200 rounded-lg px-1 py-2 text-base focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50" />
            <button type="button" aria-label="Більше" onClick={() => api.update(index, 'qty', item.qty + 1)} className={STEP}>+</button>
          </div>
        </div>
        <div>
          <span className={LABEL}>Закупка, грн</span>
          <InvoiceMoneyInput item={item} index={index} field="purchase_price" api={api} className={FIELD + ' w-full text-right'} />
          <InvoicePreviousPrice item={item} />
        </div>
        <div>
          <span className={LABEL}>Націнка, %</span>
          <InvoiceMarkupInput item={item} onPrice={price => api.update(index, 'retail_price', price)} className={FIELD + ' w-full border-gray-200 text-right'} />
        </div>
        <div>
          <span className={LABEL}>Продаж, грн</span>
          <InvoiceMoneyInput item={item} index={index} field="retail_price" api={api} className={FIELD + ' w-full text-right font-semibold'} />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-2.5 py-2">
        {api.canEdit ? <InvoiceMarkupSelect index={index} api={api} label="Націнка ▾"
          className="border border-gray-200 rounded-lg px-2 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-yellow-400 bg-white" /> : <span />}
        <span className="whitespace-nowrap text-sm font-semibold font-mono">Сума: {formatMoney(item.total)}</span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2">
          <span className={LABEL}>Артикул</span>
          <div className="flex items-center gap-2">
            <input type="text" aria-label="Артикул" value={visibleSku(item.sku)} placeholder="Артикул"
              onChange={event => api.update(index, 'sku', event.target.value)}
              onBlur={event => api.bindBySku(item.client_key, event.currentTarget.value)}
              className={FIELD + ' min-w-0 flex-1 border-gray-200 font-mono'} />
            <InvoiceRowCard compact item={item} disabled={api.saving || !api.canEdit} onSaved={product => api.cardSaved(item.client_key, product)} />
          </div>
        </div>
        <div className="col-span-2">
          <span className={LABEL}>Штрихкод</span>
          <div className="flex gap-1">
            <input type="text" aria-label="Штрихкод" value={item.barcode ?? ''} placeholder="Сканувати або вписати" autoComplete="off"
              onChange={event => api.changeBarcode(index, event.target.value)}
              onBlur={event => api.bindByBarcode(item.client_key, event.currentTarget.value)}
              className={FIELD + ` flex-1 min-w-0 font-mono ${item.barcode ? 'border-gray-200' : 'border-orange-300 bg-orange-50'}`} />
            {!item.barcode && (
              <button type="button" onClick={() => api.generateBarcode(index)} title="Згенерувати штрихкод" aria-label="Згенерувати штрихкод"
                className="shrink-0 px-3 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 disabled:opacity-40"><Barcode size={16} /></button>
            )}
          </div>
        </div>
        <div>
          <span className={LABEL}>Категорія</span>
          <InvoiceCategorySelect item={item} categories={api.categories} onSelect={value => api.selectCategory(value, item.client_key)} className={FIELD + ' w-full border-gray-200 bg-white'} />
        </div>
        <div>
          <span className={LABEL}>Одиниця</span>
          <InvoiceUnitSelect item={item} onChange={unit => api.update(index, 'unit', unit)} className={FIELD + ' w-full border-gray-200 bg-white'} />
        </div>
      </div>
    </div>
  )
}
