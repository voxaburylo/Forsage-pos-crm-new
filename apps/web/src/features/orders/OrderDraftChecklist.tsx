import { useState } from 'react'
import { ChevronDown, ClipboardList, Plus } from 'lucide-react'
import type { CustomerOrder, CustomerOrderItem } from './orderApi'
import { readDraftContact } from './draftAge'
import type { OrderLine } from './OrderLineRow'

/** Keep contact details on the original note, never on the new order's car. */
export function draftVehicle(info: CustomerOrder['vehicle_info']) {
  if (!info || !readDraftContact(info)) return info
  const car = { ...info }
  Reflect.deleteProperty(car, 'draft_note')
  return Object.keys(car).length ? car : null
}

interface Props {
  draft: CustomerOrder
  lines: OrderLine[]
  checked: string[]
  onCheck: (keys: string[]) => void
  onAdd: (item: CustomerOrderItem, key: string) => void
  onSearch?: (query: string) => void
  showVin: boolean
  note?: string
}

/** Checking a request is independent of adding a priced line. Removing an added line enables its button again. */
export function OrderDraftChecklist({ draft, lines, checked, onCheck, onAdd, onSearch, showVin, note }: Props) {
  const [open, setOpen] = useState(false)
  const contact = onSearch && !draft.customer_id && !draft.customer ? readDraftContact(draft.vehicle_info) : null
  const query = contact?.phone || contact?.name
  const vin = showVin ? draft.vehicle_info?.vin : null
  const added = new Set(lines.filter(line => line.name.trim()).map(line => line.draft_item_key))
  const marked = new Set(checked)
  const rows = draft.items.map((item, index) => {
    const key = item.id || String(index)
    return { item, key, added: added.has(key), done: added.has(key) || marked.has(key) }
  })
  if (!rows.length && !query && !vin && !note) return null
  return (
    <section className="rounded-lg border border-gray-200 bg-white text-sm" data-order-draft-checklist>
      <button type="button" aria-expanded={open} aria-controls="order-draft-requests" onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-gray-800 hover:bg-gray-50 lg:min-h-9">
        <ClipboardList size={16} />
        <span className="font-medium">Чернетка{draft.order_number ? ' №' + draft.order_number : ''}</span>
        {rows.length > 0 && <span className="tabular-nums text-gray-600">{rows.filter(row => row.done).length}/{rows.length}</span>}
        {query && !open && <span className="text-gray-600">Контакт не прив’язано</span>}
        <ChevronDown size={16} className={open ? 'ml-auto shrink-0 rotate-180' : 'ml-auto shrink-0'} />
      </button>
      <div id="order-draft-requests" hidden={!open} className="max-h-[min(35dvh,18rem)] divide-y divide-gray-100 overflow-y-auto border-t border-gray-100 px-3">
        {(query || vin) && <div className="flex flex-wrap items-center gap-x-4 py-1 text-gray-700">
          {query && onSearch && <button type="button" onClick={() => onSearch(query)} title="Знайти клієнта"
            className="min-h-11 break-all text-left underline decoration-gray-300 underline-offset-4 hover:decoration-gray-600 lg:min-h-9">
            {[contact?.name, contact?.phone].filter((value, index, list) => value && list.indexOf(value) === index).join(' · ')}
          </button>}
          {vin && <span className="break-all font-mono">VIN {vin}</span>}
          {query && <span className="text-gray-600">Щоб зберегти контакт у замовленні, виберіть клієнта.</span>}
        </div>}
        {note && <p className="whitespace-pre-wrap break-words py-2 text-gray-700">{note}</p>}
        {rows.map(({ item, key, done, added }) => (
          <div key={key} className="flex items-center gap-2">
            <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 py-1 lg:min-h-9">
              <input type="checkbox" className="size-4 shrink-0 accent-gray-700" checked={done} disabled={added}
                onChange={() => onCheck(done ? checked.filter(value => value !== key) : [...checked, key])} />
              <span className={'min-w-0 break-words ' + (done ? 'text-gray-500 line-through' : 'text-gray-900')}>
                {item.name}{item.qty > 1 ? ' × ' + item.qty : ''}
              </span>
            </label>
            <button type="button" aria-label={added ? item.name + ' у замовленні' : 'Додати до замовлення: ' + item.name}
              disabled={added} onClick={() => onAdd(item, key)}
              className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 font-medium text-gray-700 enabled:hover:bg-gray-100 disabled:font-normal disabled:text-gray-500 lg:min-h-9">
              {added ? 'Додано' : <><Plus size={15} /> Додати</>}
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
