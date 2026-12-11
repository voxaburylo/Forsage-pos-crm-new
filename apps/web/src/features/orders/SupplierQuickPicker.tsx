import { useEffect, useId, useState } from 'react'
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
  const [creating, setCreating] = useState(false)
  const reactListId = useId()
  const listId = `supplier-list-${reactListId.replace(/:/g, '')}`

  useEffect(() => {
    if (!value) return
    const selected = suppliers.find((supplier) => supplier.id === value)
    if (selected) setText(selected.name)
  }, [value, suppliers])

  function applyText(nextText: string) {
    setText(nextText)
    const exact = suppliers.find((supplier) => normalizeSupplierName(supplier.name) === normalizeSupplierName(nextText))
    onChange(exact?.id ?? '')
  }

  async function handleCreate() {
    const name = text.trim()
    if (!name) {
      toast.error('Вкажіть назву постачальника')
      return
    }
    const exact = suppliers.find((supplier) => normalizeSupplierName(supplier.name) === normalizeSupplierName(name))
    if (exact) {
      onChange(exact.id)
      setText(exact.name)
      return
    }
    setCreating(true)
    try {
      const created = await onCreate(name)
      if (created) {
        onChange(created.id)
        setText(created.name)
      }
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="flex gap-1.5">
      <input
        value={text}
        list={listId}
        onChange={(event) => applyText(event.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300"
      />
      <datalist id={listId}>
        {suppliers.map((supplier) => <option key={supplier.id} value={supplier.name} />)}
      </datalist>
      {text.trim() && !suppliers.some((supplier) => normalizeSupplierName(supplier.name) === normalizeSupplierName(text)) && <button
        type="button"
        onClick={handleCreate}
        disabled={creating}
        title="Додати постачальника"
        className="shrink-0 rounded-lg border border-gray-200 bg-white px-3 text-sm font-bold text-gray-600 hover:border-yellow-300 hover:bg-yellow-50 hover:text-yellow-700 disabled:opacity-60"
      >
        {creating ? '...' : <Plus size={16} />}
      </button>}
    </div>
  )
}
