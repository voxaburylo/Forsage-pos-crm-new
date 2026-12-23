import { useEffect, useId, useRef, useState } from 'react'
import { sameSupplierName } from './orderSupplierRank'
import { Plus } from 'lucide-react'
import { toast } from '@/components/ui/Toast'

/**
 * Вибір постачальника в рядку замовлення: набір назви з підказками й «+» для нового (винесено з OrderFormPage.tsx
 * 30.11.2026, пакет Б — файл понад 1 500 рядків; код без змін).
 */
export interface Supplier { id: string; name: string }

export function normalizeSupplierName(value: string): string {
  return value.trim().toLocaleLowerCase('uk-UA')
}

export function SupplierQuickPicker({
  suppliers,
  value,
  onChange,
  onCreate,
  placeholder = 'Постачальник',
}: {
  suppliers: Supplier[]
  value: string
  onChange: (supplierId: string) => void
  onCreate: (name: string) => Promise<Supplier | null>
  placeholder?: string
}) {
  const [text, setText] = useState('')
  const request = useRef(0)
  useEffect(() => () => { request.current++ }, [value])
  const match = (name:string) => suppliers.find(s => normalizeSupplierName(s.name) === normalizeSupplierName(name))
    ?? suppliers.find(s => sameSupplierName(s.name, name))
  const [creating, setCreating] = useState(false)
  const reactListId = useId()
  const listId = `supplier-list-${reactListId.replace(/:/g, '')}`

  useEffect(() => {
    if (!value) return
    const selected = suppliers.find((supplier) => supplier.id === value)
    if (selected) setText(selected.name)
  }, [value, suppliers])

  function applyText(nextText: string) {
    request.current++
    setText(nextText)
    const exact = match(nextText)
    onChange(exact?.id ?? '')
  }

  async function handleCreate() {
    const name = text.trim()
    if (!name) {
      toast.error('Вкажіть назву постачальника')
      return
    }
    const exact = match(name)
    if (exact) {
      onChange(exact.id)
      setText(exact.name)
      return
    }
    const current = ++request.current
    setCreating(true)
    try {
      const created = await onCreate(name)
      if (created && current === request.current) {
        onChange(created.id)
        setText(created.name)
      }
    } finally {
      setCreating(false)
    }
  }

  const unsaved = Boolean(text.trim()) && !match(text)
  return (
    <div className="flex gap-1.5">
      <input
        value={text}
        list={listId}
        onChange={(event) => applyText(event.target.value)}
        placeholder={placeholder}
        // 23.12.2026: назва без «+» мовчки губилась — Enter додає, а незбережена обведена жовтим.
        onKeyDown={(event) => { if (event.key === 'Enter' && text.trim() && !creating) { event.preventDefault(); void handleCreate() } }}
        aria-invalid={unsaved} title={unsaved ? 'Постачальника ще не додано — натисніть Enter або «+»' : undefined}
        className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 aria-[invalid=true]:border-amber-500 aria-[invalid=true]:bg-amber-50 bg-white px-2.5 py-1 text-base focus:outline-none focus:ring-1 focus:ring-gray-400 lg:min-h-9"
      />
      <datalist id={listId}>
        {suppliers.map((supplier) => <option key={supplier.id} value={supplier.name} />)}
      </datalist>
      {unsaved && <button
        type="button"
        onClick={handleCreate}
        disabled={creating}
        title="Додати постачальника"
        className="min-h-11 min-w-11 shrink-0 rounded-lg border border-gray-200 bg-white px-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60 lg:min-h-9 lg:min-w-9"
      >
        {creating ? '...' : <Plus size={16} />}
      </button>}
    </div>
  )
}
