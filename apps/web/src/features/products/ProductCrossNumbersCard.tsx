import { useState } from 'react'
import { Trash } from 'lucide-react'
import { Badge, Button, Card } from '@/components/ui'
import type { ProductCrossNumber } from './productApi'
import { crossNumbersText, groupCrossNumbers } from './crossNumberBrands'

/** «1 номер», «3 номери», «6 номерів». */
export function crossCountLabel(count: number): string {
  const tens = count % 100, ones = count % 10
  if (ones === 1 && tens !== 11) return count + ' номер'
  if (ones >= 2 && ones <= 4 && (tens < 12 || tens > 14)) return count + ' номери'
  return count + ' номерів'
}

const TYPE_LABEL: Record<ProductCrossNumber['number_type'], string> = { oe: 'OE', supplier: 'ПОСТ', other: 'ІНШ', cross: 'КРОС' }

/**
 * 09.12.2026 (власник: «у картці товару навести порядок»): крос-номери — в одному місці, унизу картки.
 * Номери — рівними рядками за брендами (бренд — окремою колонкою); поле для нових номерів — під кнопкою «+ Додати номери».
 * Список «Пов’язані товари зі складу» прибрано: він повторював блок «Аналоги на складі» вище (той оновлюється після змін тут).
 * Номери записуються одразу, як і раніше, — окремо від «Зберегти зміни» картки.
 */
export function ProductCrossNumbersCard({ crossNumbers, canWrite, loading, error, disabled, saving, onRetry, onAdd, onRemove, onCopy }: {
  crossNumbers: ProductCrossNumber[]
  canWrite: boolean
  loading: boolean
  error: string
  /** Поки картка зберігається, номери записуються чи не прочитались — дії з номерами вимкнено. */
  disabled: boolean
  saving: boolean
  onRetry: () => void
  /** true — номери записано, поле очищаємо; false — введене лишаємо. */
  onAdd: (text: string, source: string) => Promise<boolean>
  onRemove: (crossNumber: ProductCrossNumber) => void
  onCopy: (text: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [paste, setPaste] = useState('')
  const [source, setSource] = useState('Внесено менеджером')
  const groups = groupCrossNumbers(crossNumbers)
  const branded = crossNumbers.some(item => item.brand)

  async function add() {
    if (await onAdd(paste, source)) setPaste('')
  }

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-gray-800">Крос-номери</h3>
        {!loading && !error && <Badge color="blue">{crossCountLabel(crossNumbers.length)}</Badge>}
      </div>
      {loading && <p role="status" className="mb-3 text-sm text-gray-500">Оновлюємо номери...</p>}
      {error && <div role="alert" className="mb-3 text-sm text-amber-700">
        {error} <Button type="button" size="sm" disabled={saving} onClick={onRetry}>Оновити номери</Button>
      </div>}
      <fieldset disabled={disabled} className="min-w-0">
        {crossNumbers.length > 0 ? (
          <div className="space-y-1.5" data-cross-groups>
            {groups.map(group => (
              <div key={group.brand || '—'} data-cross-row
                className={branded ? 'grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-2' : ''}>
                {branded && <span className="truncate pt-1.5 text-xs font-semibold text-gray-700" title={group.brand || 'Інші'}>{group.brand || 'Інші'}</span>}
                <div className="flex flex-wrap gap-1.5">
                  {group.items.map(crossNumber => (
                    <div key={crossNumber.id} title={`${crossNumber.source} · ${crossNumber.number_type.toUpperCase()}`}
                      className="group flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white py-1 pl-2.5 pr-1.5 shadow-sm">
                      <span className="text-[9px] font-bold uppercase text-blue-600">{TYPE_LABEL[crossNumber.number_type] ?? 'КРОС'}</span>
                      <button type="button" onClick={() => onCopy(crossNumber.number)} title="Скопіювати номер"
                        className="font-mono text-xs font-semibold text-gray-900 hover:text-blue-700">
                        {crossNumber.number}
                      </button>
                      {canWrite && <button type="button" onClick={() => onRemove(crossNumber)} title="Видалити номер"
                        className="p-0.5 text-gray-300 opacity-50 hover:text-red-500 group-hover:opacity-100">
                        <Trash size={11} aria-hidden="true" />
                      </button>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <button type="button" onClick={() => onCopy(crossNumbersText(crossNumbers))}
              className="text-xs text-blue-700 hover:underline">Скопіювати всі номери за брендами</button>
          </div>
        ) : (!loading && !error && <p className="text-sm text-gray-500">Номерів ще немає.</p>)}

        {canWrite && (open ? (
          <div className="mt-4 space-y-2 rounded-xl border border-blue-100 bg-blue-50/60 p-3" data-cross-add>
            <textarea value={paste} onChange={event => setPaste(event.target.value)} rows={3}
              aria-label="Крос-номери для додавання"
              placeholder={'Наприклад:\nHyundai: 26300-35503, 26300-35504\nKia: 26300-35530\nабо просто номери: 96182220, OC90'}
              className="w-full resize-y rounded-xl border border-gray-200 bg-white px-3 py-2.5 font-mono text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-400" />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
              <input value={source} onChange={event => setSource(event.target.value)} maxLength={200}
                aria-label="Джерело номерів" placeholder="Джерело: постачальник, каталог..."
                className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400" />
              <Button type="button" size="sm" onClick={() => void add()} disabled={saving || !paste.trim()}>
                {saving ? 'Зберігаємо...' : 'Додати номери'}
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(false)}>Сховати</Button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setOpen(true)}
            className="mt-3 rounded-lg border border-dashed border-blue-300 px-3 py-1.5 text-sm font-semibold text-blue-700 hover:bg-blue-50">
            + Додати номери
          </button>
        ))}
      </fieldset>
    </Card>
  )
}
