import { useState } from 'react'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui'
import type { AiPendingAction } from './aiApi'
import { payloadForRows, rowArrayKey } from './aiRowSelection'

/**
 * 10.12.2026, власник: «щоб давав відповідь не купою тексту, а бланком, і внизу підтвердити — і все».
 * Масова пропозиція помічника в самому чаті: усі рядки одразу (без вікна «усі рядки»), у кожного галочка;
 * знята галочка — рядок не записується. Внизу велика «Підтвердити (N)» і «Відхилити».
 * На телефоні — картки з галочкою, на ПК — таблиця. Дублі мають свій бланк (AiMergeProposal.tsx).
 */
export function AiBulkForm({ action, busy, disabled, onConfirm, onReject }: {
  action: AiPendingAction
  busy: boolean
  disabled: boolean
  onConfirm: (payload: Record<string, any>, count: number) => void
  onReject: () => void
}) {
  const rows = action.items ?? []
  const cols = action.columns ?? []
  const pickable = rowArrayKey(action) !== null
  const [unchecked, setUnchecked] = useState<ReadonlySet<number>>(() => new Set())
  const chosen = pickable ? rows.length - unchecked.size : (action.count ?? rows.length)
  const toggle = (index: number) => setUnchecked(previous => {
    const next = new Set(previous)
    if (next.has(index)) next.delete(index); else next.add(index)
    return next
  })
  const allOn = unchecked.size === 0
  const toggleAll = () => setUnchecked(allOn ? new Set(rows.map((_, index) => index)) : new Set())
  const off = (index: number) => pickable && unchecked.has(index)

  return (
    <div className="space-y-2" data-ai-bulk-form>
      {pickable && rows.length > 1 && (
        <div className="flex items-center justify-between gap-2 text-xs text-gray-500">
          <label className="flex cursor-pointer items-center gap-2 font-medium text-gray-700">
            <input type="checkbox" checked={allOn} onChange={toggleAll} disabled={busy} className="h-4 w-4 accent-blue-600" data-ai-bulk-all />
            Усі
          </label>
          <span data-ai-bulk-chosen>Обрано {chosen} з {rows.length}</span>
        </div>
      )}

      <div className="max-h-[55vh] overflow-auto rounded-lg border border-gray-100 bg-white">
        {/* Телефон: картки. */}
        <ol className="divide-y divide-gray-100 sm:hidden">
          {rows.map((row, index) => (
            <li key={index} className={`flex gap-2.5 px-2.5 py-2 text-xs ${off(index) ? 'opacity-40' : ''}`}>
              {pickable
                ? <input type="checkbox" checked={!unchecked.has(index)} onChange={() => toggle(index)} disabled={busy} aria-label={`Рядок ${index + 1}`} className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600" />
                : <span className="w-5 shrink-0 text-gray-300">{index + 1}</span>}
              <dl className="min-w-0 flex-1 space-y-1">
                {cols.map(col => (
                  <div key={col}>
                    <dt className="text-[11px] text-gray-400">{col}</dt>
                    <dd className={`break-words ${col === 'Стане' ? 'font-semibold text-gray-900' : 'text-gray-800'}`}>{row[col] ?? '—'}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ol>
        {/* ПК: таблиця. */}
        <table className="hidden w-full text-xs sm:table">
          <thead className="sticky top-0 bg-gray-50 text-gray-400">
            <tr>
              <th className="w-8 px-2 py-1.5 text-left font-semibold">{pickable ? '' : '#'}</th>
              {cols.map(col => <th key={col} className="whitespace-nowrap px-2 py-1.5 text-left font-semibold">{col}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {rows.map((row, index) => (
              <tr key={index} className={off(index) ? 'opacity-40' : ''} onClick={pickable && !busy ? () => toggle(index) : undefined} style={pickable ? { cursor: 'pointer' } : undefined}>
                <td className="px-2 py-1.5 align-top">
                  {pickable
                    ? <input type="checkbox" checked={!unchecked.has(index)} onChange={() => toggle(index)} onClick={event => event.stopPropagation()} disabled={busy} aria-label={`Рядок ${index + 1}`} className="h-4 w-4 accent-blue-600" />
                    : <span className="text-gray-300">{index + 1}</span>}
                </td>
                {cols.map(col => (
                  <td key={col} className={`px-2 py-1.5 align-top ${col === 'Стане' ? 'font-semibold text-gray-900' : 'text-gray-800'}`}>{row[col] ?? '—'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1" data-ai-action-buttons="bulk">
        <Button type="button" onClick={() => onConfirm(payloadForRows(action, unchecked), chosen)} loading={busy}
          disabled={(disabled && !busy) || chosen === 0} className="min-w-[180px] flex-1 sm:flex-none" data-ai-action-primary>
          <Check size={16} className="mr-1" /> Підтвердити ({chosen})
        </Button>
        <Button type="button" variant="secondary" onClick={onReject} disabled={disabled || busy}>Відхилити</Button>
      </div>
    </div>
  )
}
