import { formatMoney } from '@/lib/utils'
import type { SplitRest } from './paymentNames'

const RESTS: { id: SplitRest; label: string }[] = [{ id: 'transfer', label: 'Переказ' }, { id: 'card', label: 'Термінал' }]

/**
 * Змішана оплата: готівка + решта переказом на карту або терміналом (рішення власника 26.12.2026: «змішану додай»).
 * До цього друга частина була лише терміналом, а готівку з переказом записати було нічим.
 */
export function PaymentMixedFields({ value, onChange, cash, total, rest, onRest, onEnter }: {
  value: string; onChange: (value: string) => void
  /** Готівкова частина й сума чека, копійки. */
  cash: number; total: number
  rest: SplitRest; onRest: (rest: SplitRest) => void
  onEnter: () => void
}) {
  const other = Math.max(0, total - cash)
  return (
    <div data-payment-mixed>
      <label className="mb-1 block text-xs text-gray-400">Готівка (₴)</label>
      <input inputMode="decimal" aria-label="Готівкова частина" autoFocus value={value}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onEnter() }}
        placeholder="0.00"
        className="w-full rounded-xl border border-gray-700 bg-[#2C2C2C] px-4 py-3 text-center text-2xl font-bold text-white focus:border-purple-500 focus:outline-none" />
      <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Чим решта">
        {RESTS.map((item) => (
          <button key={item.id} type="button" aria-pressed={rest === item.id} onClick={() => onRest(item.id)}
            className={'min-h-10 rounded-lg border text-sm font-semibold transition-colors ' + (rest === item.id
              ? 'border-purple-400 bg-purple-500/30 text-white' : 'border-gray-700 bg-[#2C2C2C] text-gray-300 hover:bg-gray-700')}>
            {'Решта — ' + item.label.toLowerCase()}
          </button>
        ))}
      </div>
      {cash >= total
        ? <p className="mt-2 text-center text-sm text-yellow-400">Готівка покриває весь чек. Виберіть «Готівка».</p>
        : <p className="mt-2 text-center text-sm text-gray-200" data-payment-split>
            {cash > 0
              ? <>Готівка <b className="text-green-400">{formatMoney(cash)}</b> + {rest === 'card' ? 'термінал' : 'переказ'} <b className="text-cyan-300">{formatMoney(other)}</b></>
              : 'Введіть, скільки клієнт дає готівкою'}
          </p>}
    </div>
  )
}
