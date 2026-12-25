import { Barcode, Trash2 } from 'lucide-react'
import { formatMoney } from '@/lib/utils'
import { visibleSku } from '@/features/products/visibleSku'
import { RowPhotoCell } from './RowPhotoCell'
import { InvoiceRowCard } from './InvoiceRowCard'
import { InvoiceCategorySelect } from './InvoiceCategorySelect'
import { invoiceMatchProblems } from './aiInvoiceMatching'
import { InvoiceMarkupInput, InvoiceMarkupSelect, InvoiceMoneyInput, InvoicePreviousPrice, InvoiceQuantityInput, InvoiceRowNotes, InvoiceRowProblem, InvoiceUnitSelect } from './InvoiceRowFields'
import type { InvoiceRowProps } from './invoiceRowApi'

const FIELD = 'border rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400'

/**
 * Рядок накладної на ПК. 24.12.2026 (огляд приходу): кількість, закупка, націнка, продаж і сума — одразу після товару,
 * штрихкод — поруч з артикулом, категорія й комірка — у кінці. Раніше кількість і ціни були за краєм екрана.
 */
export function InvoiceTableRow({ item, index, api, prices = [] }: InvoiceRowProps) {
  const best = prices[0]
  const cheaperElsewhere = best && api.supplierId && best.supplier_id !== api.supplierId && best.price < item.purchase_price
  const hasProblem = invoiceMatchProblems(item).length > 0 || api.problem.key === item.client_key
  return (
    <tr data-invoice-row={item.client_key} className={hasProblem ? 'border-b border-red-200 bg-red-50/80 ring-2 ring-red-200' : 'border-b border-gray-50 hover:bg-gray-50/50'}>
      <td className="px-2 py-2 text-center">
        <input type="checkbox" aria-label={'Вибрати ' + (item.product_name || 'рядок')} checked={api.selected(item.client_key)}
          onChange={event => api.toggle(item.client_key, event.target.checked)} className="w-4 h-4 accent-yellow-400" />
      </td>
      <td className="px-2 py-2 w-12 text-center">
        <RowPhotoCell photoUrl={item.photo_url ?? null} productId={item.product_id || 'new_' + index} onPhotoUpdated={url => api.setPhoto(item.client_key, url)} />
      </td>
      <td className="px-2 py-2 font-medium min-w-[280px]">
        <InvoiceRowNotes item={item} api={api} />
        <textarea rows={1} aria-label="Назва товару" value={item.product_name} title={item.product_name}
          onChange={event => api.update(index, 'product_name', event.target.value.replace(/[\r\n]+/g, ' '))}
          onKeyDown={event => api.keyDown(event, index, 'name')}
          placeholder="Назва товару"
          className="block w-full resize-none rounded-lg border border-transparent bg-transparent leading-snug [field-sizing:content] px-2 py-1 text-sm font-medium outline-none hover:border-gray-200 focus:border-yellow-400 focus:bg-white focus:ring-2 focus:ring-yellow-100 disabled:bg-gray-50 disabled:text-gray-400" />
        <InvoiceRowProblem item={item} api={api} />
        <div className="mt-1 flex flex-wrap items-center gap-1.5 px-2 text-xs">
          <input type="text" value={visibleSku(item.sku)} aria-label="Артикул"
            onChange={event => api.update(index, 'sku', event.target.value)}
            onBlur={event => api.bindBySku(item.client_key, event.currentTarget.value)}
            onKeyDown={event => api.keyDown(event, index, 'sku')}
            placeholder="Артикул"
            className="w-28 border border-gray-200 focus:border-yellow-400 rounded px-1.5 py-0.5 text-xs bg-transparent focus:bg-white font-mono" />
          <span className="inline-flex items-center gap-1">
            <input type="text" value={item.barcode ?? ''} aria-label="Штрихкод"
              onChange={event => api.changeBarcode(index, event.target.value)}
              onBlur={event => api.bindByBarcode(item.client_key, event.currentTarget.value)}
              onKeyDown={event => api.scanGuide ? api.scanKeyDown(event, index) : api.keyDown(event, index, 'barcode')}
              placeholder="скан / ввід" autoComplete="off"
              className={`w-[7.5rem] border rounded px-1.5 py-0.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400 ${item.barcode ? 'border-gray-200' : 'border-orange-300 bg-orange-50'}`} />
            {!item.barcode && (
              <button type="button" onClick={() => api.generateBarcode(index)} title="Згенерувати штрихкод"
                className="shrink-0 p-1 rounded border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-40">
                <Barcode size={13} />
              </button>
            )}
          </span>
          <InvoiceRowCard item={item} disabled={api.saving || !api.canEdit} onSaved={product => api.cardSaved(item.client_key, product)} />
        </div>
        {best && (
          <div className={`text-[11px] mt-0.5 px-2 font-normal ${cheaperElsewhere ? 'text-orange-600 font-semibold' : 'text-gray-400'}`}
            title={prices.slice(0, 5).map(price => `${price.supplier_name}: ${(price.price / 100).toFixed(2)} грн`).join('\n')}>
            🏷 найдешевше: {(best.price / 100).toFixed(2)} грн — {best.supplier_name}
            {cheaperElsewhere && ` (дешевше за поточну на ${((item.purchase_price - best.price) / 100).toFixed(2)} грн)`}
          </div>
        )}
      </td>
      <td className="px-1.5 py-2">
        <InvoiceQuantityInput rowKey={item.client_key} value={item.qty}
          onChange={raw => api.update(index, 'qty', raw)} onKeyDown={event => api.keyDown(event, index, 'qty')} onScan={api.scanned}
          className={FIELD + ' w-[4.5rem] border-gray-200 text-right'} />
      </td>
      <td className="px-1.5 py-2">
        <InvoiceUnitSelect item={item} onChange={unit => api.update(index, 'unit', unit)} className={FIELD + ' w-[4.5rem] border-gray-200 bg-white'} />
      </td>
      <td className="px-1.5 py-2">
        <InvoiceMoneyInput item={item} index={index} field="purchase_price" api={api} className={FIELD + ' w-24 text-right'} />
        <InvoicePreviousPrice item={item} />
      </td>
      <td className="px-1.5 py-2">
        <div className="flex items-center justify-end gap-1">
          <InvoiceMarkupInput item={item} onPrice={price => api.update(index, 'retail_price', price)} className={FIELD + ' w-14 border-gray-200 bg-white text-right'} />
          <span className="text-gray-400 text-xs font-semibold">%</span>
        </div>
      </td>
      <td className="px-1.5 py-2">
        <div className="flex items-center justify-end gap-1">
          <InvoiceMoneyInput item={item} index={index} field="retail_price" api={api} className={FIELD + ' w-24 text-right font-semibold'} />
          {api.canEdit && <InvoiceMarkupSelect index={index} api={api} label="▾"
            className="w-8 shrink-0 border border-gray-200 rounded px-1 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-yellow-400" />}
        </div>
      </td>
      <td className="whitespace-nowrap px-2 py-2 text-right font-mono">{formatMoney(item.total)}</td>
      <td className="px-1 py-2">
        {api.canEdit && (
          <button type="button" onClick={() => api.remove(index)} className="text-red-300 hover:text-red-500 p-1" title="Видалити рядок" aria-label="Видалити рядок"><Trash2 size={14} /></button>
        )}
      </td>
      <td className="px-1.5 py-2">
        <InvoiceCategorySelect item={item} categories={api.categories} onSelect={value => api.selectCategory(value, item.client_key)} title="Категорія товару"
          className={FIELD + ' w-36 border-gray-200 bg-white'} />
      </td>
      <td className="px-1.5 py-2">
        <input type="text" aria-label="Комірка" value={item.storage_bin ?? ''} placeholder="Немає"
          onChange={event => api.update(index, 'storage_bin', event.target.value)} className={FIELD + ' w-24 border-gray-200'} />
      </td>
    </tr>
  )
}

export function InvoiceTableHead({ allSelected, onToggleAll }: { allSelected: boolean; onToggleAll: (checked: boolean) => void }) {
  return (
    <thead>
      <tr className="whitespace-nowrap text-xs text-gray-500 uppercase border-b border-gray-100">
        <th className="w-10 px-2 py-2 text-center">
          <input type="checkbox" aria-label="Вибрати всі товари" checked={allSelected} onChange={event => onToggleAll(event.target.checked)} className="w-4 h-4 accent-yellow-400" />
        </th>
        <th className="w-12 px-2 py-2">Фото</th>
        <th className="px-4 py-2 text-left">Товар</th>
        <th className="px-1.5 py-2 text-right">К-сть</th>
        <th className="px-1.5 py-2 text-left">Од.</th>
        <th className="px-1.5 py-2 text-right">Закупка</th>
        <th className="px-1.5 py-2 text-right">Націнка</th>
        <th className="px-1.5 py-2 text-left">Продаж</th>
        <th className="px-2 py-2 text-right">Сума</th>
        <th className="px-1 py-2" aria-label="Видалити" />
        <th className="px-1.5 py-2 text-left">Категорія</th>
        <th className="px-1.5 py-2 text-left">Комірка</th>
      </tr>
    </thead>
  )
}
