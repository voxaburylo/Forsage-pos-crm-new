import { useState } from 'react'
import type { getSpecTemplate } from './productSpecs'

/**
 * 02.12.2026 (власник: «немає де додати опис, характеристики, крос-номери — але лише з випадаючого списку, щоб не нав'язливо»).
 * Один згорнутий блок у картці товару (і в повній картці з ревізії): «Опис» (поле «Примітки» — його ж заповнює помічник
 * «Опис і характеристики»), характеристики за шаблоном категорії й свої рядки «назва — значення», крос-номери через кому.
 * Згорнуто, доки не натиснули; у заголовку видно, що вже заповнено.
 */
type SpecTemplate = NonNullable<ReturnType<typeof getSpecTemplate>>
export interface ProductDetailsFoldProps {
  notes: string
  onNotes: (value: string) => void
  specs: Record<string, string>
  onSpecs: (next: Record<string, string>) => void
  specTemplate: SpecTemplate | null
  crossNumbers: string
  onCrossNumbers: (value: string) => void
  /** Крос-номери не прочитались: поле не показуємо, щоб не записати порожнє поверх справжніх. */
  crossesUnavailable?: boolean
  /** 09.12.2026: у картці товару номери ведуться окремим блоком унизу сторінки — тут їх не показуємо (одне місце). */
  hideCrossNumbers?: boolean
}

const input = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white'

/** Що вже заповнено — для заголовка згорнутого блоку. */
export function detailsSummary(notes: string, specs: Record<string, string>, crossNumbers: string): string {
  const parts: string[] = []
  if (notes.trim()) parts.push('опис')
  const filled = Object.values(specs).filter(value => String(value ?? '').trim()).length
  if (filled) parts.push('характеристик: ' + filled)
  const crosses = crossNumbers.split(/[,;\n]+/).map(value => value.trim()).filter(Boolean).length
  if (crosses) parts.push('кросів: ' + crosses)
  return parts.length ? parts.join(' · ') : 'не заповнено'
}

export function ProductDetailsFold({ notes, onNotes, specs, onSpecs, specTemplate, crossNumbers, onCrossNumbers, crossesUnavailable = false, hideCrossNumbers = false }: ProductDetailsFoldProps) {
  const [open, setOpen] = useState(false)
  const [newKey, setNewKey] = useState('')
  const [newValue, setNewValue] = useState('')
  const templateKeys = new Set(specTemplate?.fields.map(field => field.key) ?? [])
  const ownRows = Object.entries(specs).filter(([key]) => !templateKeys.has(key))
  const setSpec = (key: string, value: string) => onSpecs({ ...specs, [key]: value })
  const removeSpec = (key: string) => { const next = { ...specs }; delete next[key]; onSpecs(next) }
  function addOwn() {
    const key = newKey.trim().slice(0, 60)
    if (!key || !newValue.trim()) return
    onSpecs({ ...specs, [key]: newValue.trim().slice(0, 300) })
    setNewKey(''); setNewValue('')
  }

  return (
    <div className="rounded-xl border border-gray-200" data-product-details>
      <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm font-semibold text-gray-800 hover:bg-gray-50">
        <span>{open ? '▾' : '▸'} {hideCrossNumbers ? 'Опис і характеристики' : 'Опис, характеристики, крос-номери'}</span>
        <span className="text-xs font-normal text-gray-500">{detailsSummary(notes, specs, hideCrossNumbers ? '' : crossNumbers)}</span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-gray-100 p-3">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">Опис</span>
            <textarea value={notes} onChange={event => onNotes(event.target.value)} rows={4} placeholder="Що це за товар, для яких авто, особливості…"
              className={input + ' resize-y'} />
          </label>

          <div className="space-y-2">
            <p className="text-sm font-medium text-gray-700">Характеристики{specTemplate ? <span className="ml-1 font-normal text-gray-500">· {specTemplate.label}</span> : null}</p>
            {specTemplate && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {specTemplate.fields.map(field => (
                  <label key={field.key} className={'block ' + (field.type === 'area' ? 'sm:col-span-2' : '')}>
                    <span className="mb-1 block text-xs font-medium text-gray-600">
                      {field.label}{field.unit && <span className="ml-1 text-gray-400">({field.unit})</span>}
                    </span>
                    {field.type === 'area' ? (
                      <textarea value={specs[field.key] ?? ''} onChange={event => setSpec(field.key, event.target.value)} placeholder={field.placeholder} rows={3} className={input} />
                    ) : field.type === 'select' ? (
                      <select value={specs[field.key] ?? ''} onChange={event => setSpec(field.key, event.target.value)} className={input}>
                        <option value="">— Оберіть —</option>
                        {field.options?.map(option => <option key={option} value={option}>{option}</option>)}
                      </select>
                    ) : (
                      <input type={field.type === 'number' ? 'number' : 'text'} step={field.type === 'number' ? 'any' : undefined}
                        value={specs[field.key] ?? ''} onChange={event => setSpec(field.key, event.target.value)} placeholder={field.placeholder} className={input} />
                    )}
                    {field.hint && <span className="mt-1 block text-xs text-gray-400">{field.hint}</span>}
                  </label>
                ))}
              </div>
            )}
            {ownRows.map(([key, value]) => (
              <div key={key} className="flex items-center gap-2">
                <span className="w-2/5 truncate text-sm text-gray-600" title={key}>{key}</span>
                <input value={value} onChange={event => setSpec(key, event.target.value)} aria-label={key} className={input} />
                <button type="button" onClick={() => removeSpec(key)} aria-label={'Прибрати ' + key} className="rounded-lg px-2 py-1 text-sm text-red-600 hover:bg-red-50">✕</button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <input value={newKey} onChange={event => setNewKey(event.target.value)} placeholder="Назва (напр. Обʼєм)" className={input + ' sm:w-2/5'} />
              <input value={newValue} onChange={event => setNewValue(event.target.value)} placeholder="Значення (напр. 4 л)"
                onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addOwn() } }} className={input + ' flex-1'} />
              <button type="button" onClick={addOwn} disabled={!newKey.trim() || !newValue.trim()}
                className="rounded-lg bg-gray-100 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-200 disabled:opacity-50">+ Додати</button>
            </div>
          </div>

          {hideCrossNumbers ? null : crossesUnavailable ? (
            <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" data-crosses-unavailable>
              Крос-номери не завантажились — тут їх зараз не змінити. Інше в картці можна зберегти.
            </p>
          ) : <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">Аналоги / крос-номери</span>
            <textarea value={crossNumbers} onChange={event => onCrossNumbers(event.target.value)} rows={2} placeholder="Через кому: 96182220, 94788122, OC90"
              className={input + ' resize-y font-mono'} />
            <span className="mt-1 block text-xs text-gray-400">За цими кодами товар знаходиться в пошуку й на касі.</span>
          </label>}
        </div>
      )}
    </div>
  )
}
