import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui'

/** Send the operator to the first unsaved edit, including a collapsed or paged-out row. */
export function InventoryReviewLink({ count, reveal }: { count: number; reveal: () => string | undefined }) {
  function jump() {
    const id = reveal()
    if (!id) return
    requestAnimationFrame(() => {
      const row = document.getElementById(id)
      const target = row?.querySelector<HTMLElement>('[data-inventory-review]') ?? row
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block:'center' })
    })
  }
  return <Button variant="secondary" onClick={jump} icon={<AlertTriangle size={16} />}>
    Звірити правки · {count}
  </Button>
}

/** A conflict is a decision between two values, never an implicit retry on focus loss. */
export function InventoryDraftChoices({ changed, disabled, stored, entered, quantity, save, discard }: {
  changed: boolean
  disabled: boolean
  stored: string
  entered: string
  quantity?: boolean
  save: () => void
  discard: () => void
}) {
  return (
    <div data-inventory-review={changed ? 'conflict' : 'unsaved'} tabIndex={-1}
      className="inv-review mt-1 min-w-0 rounded-lg border border-amber-300 bg-amber-50 p-2 text-left text-sm text-amber-950">
      {changed ? <div role="alert" className="grid gap-1">
        <p>У базі <b>{stored}</b></p>
        <p>{quantity ? 'Ваш підрахунок' : 'Ваше значення'} <b>{entered || '—'}</b></p>
      </div> : <p role="status">Не збережено</p>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" disabled={disabled}
          className="min-h-11 flex-auto rounded-lg border border-amber-400 bg-amber-100 px-2 font-semibold hover:bg-amber-200"
          onMouseDown={e => e.preventDefault()} onClick={save}>{changed ? 'Звірив — зберегти моє' : 'Повторити'}</button>
        <button type="button" disabled={disabled}
          className="min-h-11 flex-auto rounded-lg border border-slate-300 bg-white px-2 font-medium text-slate-800 hover:bg-slate-100"
          onMouseDown={e => e.preventDefault()} onClick={discard}>Взяти з бази</button>
      </div>
    </div>
  )
}
