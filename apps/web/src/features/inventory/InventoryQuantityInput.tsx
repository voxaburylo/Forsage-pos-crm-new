import { useEffect, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { InventoryDraftChoices } from './InventoryDraftChoices'

export interface InventoryQuantityDraft { value: string; baseRevision?: string }
export type InventoryQuantityDrafts = Record<string, InventoryQuantityDraft>
export interface InventoryQuantitySaved { counted_stock: number; edit_revision?: string }

export function normalizeQuantityDrafts(value: unknown): InventoryQuantityDrafts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([id, raw]) => {
    if (!raw || typeof raw !== 'object' || typeof (raw as InventoryQuantityDraft).value !== 'string') return []
    const draft = raw as InventoryQuantityDraft
    return [[id, { value: draft.value, baseRevision: typeof draft.baseRevision === 'string' ? draft.baseRevision : undefined }]]
  }))
}

/** A focused/failed edit is never replaced by the periodic inventory refresh. */
export function InventoryQuantityInput({ current, unit, draft, disabled, onDraft, onDiscard, onSave }: {
  current: InventoryQuantitySaved
  unit: string
  draft?: InventoryQuantityDraft
  disabled: boolean
  onDraft: (draft: InventoryQuantityDraft) => void
  onDiscard: () => void
  onSave: (draft: InventoryQuantityDraft) => Promise<InventoryQuantitySaved | null>
}) {
  const [view, setView] = useState(current)
  const focused = useRef(false), savingRef = useRef(false)
  const acknowledged = useRef<{ before?: string; after?: string } | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!focused.current && !draft && !savingRef.current) {
      if (acknowledged.current && acknowledged.current.before !== acknowledged.current.after
        && current.edit_revision === acknowledged.current.before) return
      acknowledged.current = null
      setView(current)
    }
  }, [current.counted_stock, current.edit_revision, draft])

  async function save(value = draft) {
    if (!value || disabled || savingRef.current) return
    savingRef.current = true; setSaving(true)
    try {
      const saved = await onSave(value)
      if (saved) {
        acknowledged.current = { before: current.edit_revision, after: saved.edit_revision }
        setView(saved)
      }
    } finally { savingRef.current = false; setSaving(false) }
  }
  const changed = Boolean(draft && current.edit_revision && draft.baseRevision !== current.edit_revision)
  function acceptDraft() {
    if (!draft || disabled || savingRef.current) return
    if (changed && !confirm(`У базі зараз ${current.counted_stock}. Ви перевірили й хочете встановити ${draft.value}?`)) return
    const reviewed = { ...draft, baseRevision: current.edit_revision }
    onDraft(reviewed); void save(reviewed)
  }
  function discard() {
    if (!draft || disabled || savingRef.current) return
    if (!confirm(`Відкинути введене ${draft.value} і залишити кількість з бази: ${current.counted_stock}?`)) return
    setView(current); onDiscard()
  }
  // The same input stays mounted (and focused) when a background refresh detects a conflict.
  return <div className={changed ? 'inv-review inv-count-conflict' : undefined}
    data-inventory-review={changed ? 'conflict' : undefined} tabIndex={changed ? -1 : undefined}>
    {changed && <p role="alert"><AlertTriangle size={18} /> Кількість змінилася</p>}
    {changed && <div>У базі<b>{current.counted_stock} {unit}</b></div>}
    {changed && <span>Ваш підрахунок · {unit}</span>}
    <input type="number" min="0" step="any" inputMode="decimal" aria-label="Фактична кількість"
      value={draft?.value ?? String(view.counted_stock)} disabled={disabled || saving}
      onFocus={event => { focused.current = true; event.currentTarget.select() }}
      onChange={event => onDraft({ value: event.target.value, baseRevision: draft ? draft.baseRevision : view.edit_revision })}
      onBlur={() => { focused.current = false; if (draft && !changed) void save(); else setView(current) }}
      onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur() } }}
      className="mt-0.5 w-20 rounded-lg border border-yellow-300 px-2 py-1 text-center font-bold outline-none focus:border-yellow-500" />
    {saving && <span className="block text-xs text-gray-500">Зберігається…</span>}
    {draft && !saving && (changed ? <>
      <button type="button" disabled={disabled} onClick={discard}>Залишити {current.counted_stock}</button>
      <button type="button" disabled={disabled || !draft.value.trim()} onClick={acceptDraft}>Зберегти {draft.value}</button>
    </> : <InventoryDraftChoices changed={false} disabled={disabled}
      stored={String(current.counted_stock)} entered={draft.value} save={acceptDraft} discard={discard} />)}
  </div>
}
