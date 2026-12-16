import { useState } from 'react'
import { parseMoneyInput } from '@/lib/parseMoneyInput'
import { formatMoney } from '@/lib/utils'

// Banknotes are only for calculating change. Only the order payment goes to the till.
export function useOrderCashChange(scope: string | null, amount: number, dark = true, disabled = false) {
  const active = amount > 0 ? scope : null
  const [entry, setEntry] = useState({ scope: active, raw: '' })
  if (entry.scope !== active) setEntry({ scope: active, raw: '' })
  if (active === null) return { field: null, blocked: false }

  const raw = entry.scope === active ? entry.raw : ''
  const given = raw.trim() ? parseMoneyInput(raw) : amount
  const delta = given === null ? null : given - amount
  const blocked = delta === null || delta < 0
  const tone = blocked ? (dark ? 'text-red-300' : 'text-red-700')
    : delta ? (dark ? 'text-emerald-300' : 'text-emerald-700') : ''

  const field = <div className={'flex items-center justify-between gap-2 text-sm tabular-nums ' + (dark ? 'text-gray-300' : 'text-slate-600')}>
    <label className={'flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-lg border px-2 focus-within:border-amber-400 ' +
      (dark ? 'border-gray-600 bg-[#1d2129]' : 'border-slate-300 bg-white')}>
      Отримано
      <input aria-label="Отримано готівкою" inputMode="decimal" autoComplete="off" data-scanner-ignore="true"
        aria-invalid={blocked} disabled={disabled} value={raw} placeholder="—" onFocus={e => e.currentTarget.select()}
        onChange={e => setEntry({ scope: active, raw: e.target.value })}
        className={'w-0 min-w-0 flex-1 !bg-transparent text-right text-base font-semibold focus:!outline-none ' +
          (dark ? '!text-white' : '!text-slate-900')} />
      ₴
    </label>
    <output data-order-change className={'min-w-20 max-w-[45%] text-right [overflow-wrap:anywhere] ' + tone}>
      {delta === null ? 'Перевірте суму' : <>{delta < 0 ? 'Бракує' : 'Решта'}
        <b className="block text-base">{raw.trim() ? formatMoney(Math.abs(delta)) : '—'}</b></>}
    </output>
  </div>
  return { field, blocked }
}
