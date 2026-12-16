import { useEffect, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { desktopBridge } from '@/lib/desktopBridge'
import { formatMoney } from '@/lib/utils'
import { changedStatement, debtStatement } from './debtStatementModel'

type Details = ReturnType<typeof debtStatement>
const unavailable = 'Для звірки потрібен зв’язок з оновленою головною касою.'

async function read(id: string, balance: number) {
  const get = desktopBridge()?.pos?.customerHistory
  if (!get) throw Error(unavailable)
  const result = await get(id, 'open-debt', {}).catch(() => { throw Error(unavailable) })
  return debtStatement(result, id, balance)
}

/** Start the write in the actual tap on browsers with transient clipboard permission.
 * A denied clipboard may fall back to manual selection only after the same fresh check. */
async function writeStatement(verified: Promise<string>) {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    const blob = verified.then(text => new Blob([text], {type: 'text/plain'}))
    try {
      await Promise.all([blob, navigator.clipboard.write([new ClipboardItem({'text/plain': blob})])])
      return 'copied' as const
    } catch {
      await blob
      return 'manual' as const
    }
  }
  const text = await verified
  try {
    await navigator.clipboard.writeText(text)
    return 'copied' as const
  } catch {
    return 'manual' as const
  }
}

export function DebtStatement({ id, balance }: { id: string; balance: number }) {
  const [details, setDetails] = useState<Details>()
  const [error, setError] = useState('')
  const [copyState, setCopyState] = useState<'checking' | 'copied' | 'manual'>()
  const live = useRef(false)
  useEffect(() => {
    let active = true
    live.current = true
    read(id, balance).then(result => { if (active) setDetails(result) })
      .catch(reason => { if (active) setError(reason.message) })
    return () => { active = false; live.current = false }
  }, [id, balance])

  async function copy() {
    if (!details || copyState === 'checking') return
    setCopyState('checking')
    try {
      const verified = read(id, balance).then(fresh => {
        if (!live.current || fresh.text !== details.text) throw Error(changedStatement)
        return fresh.text
      })
      const state = await writeStatement(verified)
      if (live.current) setCopyState(state)
    } catch (reason) {
      if (live.current) setError(reason instanceof Error ? reason.message : unavailable)
    }
  }

  return <div data-debt-statement className="col-span-full my-1 rounded-lg border border-slate-200 px-3 py-2">
    {error ? <p className="text-amber-900" role="alert">{error}</p>
      : !details ? <p className="text-slate-600" role="status">Звіряємо з касою…</p>
      : <>
        <ul aria-label="Склад боргу" className="max-h-[40dvh] divide-y divide-gray-100 overflow-y-auto">
          {details.rows.map((row, index) => <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-2 py-1">
            <span className="min-w-0 [overflow-wrap:anywhere]">{row.title}
              {row.date && <span className="ml-2 whitespace-nowrap text-slate-500">{row.date}</span>}
            </span>
            <span className="ml-auto whitespace-nowrap font-medium tabular-nums">{formatMoney(row.amount)}</span>
          </li>)}
        </ul>
        <button type="button" className="inline-flex min-h-11 items-center gap-2 font-medium hover:underline md:min-h-9"
          disabled={copyState === 'checking'} onClick={() => void copy()}>
          <Copy size={15} aria-hidden/>
          {copyState === 'checking' ? 'Звіряємо…' : copyState === 'copied' ? 'Скопійовано' : 'Скопіювати звірку'}
        </button>
        {copyState === 'manual' && <textarea readOnly rows={5} className="block w-full rounded border p-2"
          aria-label="Звірка для ручного копіювання" value={details.text} onFocus={e=>e.target.select()}/>}
      </>}
  </div>
}
