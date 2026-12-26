import { useRef, useCallback, useEffect, useState } from 'react'
import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'
import { ReadFailure } from '@/components/ui/ReadFailure'
import { Button, Input } from '@/components/ui'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { Layout } from '@/components/Layout'
import { desktopBridge } from '@/lib/desktopBridge'
import { useAuthStore } from '@/stores/authStore'
import { closingHandover } from '@/features/pos/shiftCashData'
import { formatMoney } from '@/lib/utils'
import { toast } from '@/components/ui/Toast'
import { ClosedShifts } from './ClosedShifts'
import { shiftTime } from './shiftTime'

type OpenShift = { id: string; cashier_id: string; cashier_name: string | null; opened_at: string; expected_cash?: number }
/** Як у касі: різницю понад 10 грн треба пояснити. */
const VARIANCE_LIMIT = 1000

/**
 * «Чеки та касові операції → Зміни» (рішення власника 20.11.2026): хто зараз на зміні й скільки готівки має бути; забуту зміну
 * закриває власник або адміністратор. 26.12.2026 (пп. 3, 4): суму перераховують і вводять — вона більше не підставляється,
 * нестачу чи надлишок видно до закриття, а здане власнику й розмін записуються так само, як при закритті в касі.
 */
export default function OpenShiftsPage() {
  const [shifts, setShifts] = useState<OpenShift[] | null>(null)
  const [revision, setRevision] = useState(0)
  const role = useAuthStore((s) => (s.session?.user?.app_metadata?.role as string) ?? 'cashier')
  const userId = useAuthStore((s) => s.session?.user?.id ?? '')
  const canClose = role === 'owner' || role === 'admin'
  const requests = useLatestRequest(role)
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    const current = requests.begin()
    setFailed(false)
    setShifts(null)
    try {
      const rows = await desktopBridge()?.pos?.listOpenShifts?.()
      if (!Array.isArray(rows)) throw Error()
      if (current()) setShifts(rows)
    } catch {
      if (current()) setFailed(true)
    }
  }, [requests, role])
  useEffect(() => { load() }, [load])

  return (
    <Layout title="Зміни">
      <div className="max-w-4xl">
        {failed && <ReadFailure message="Не вдалося перевірити відкриті зміни. Перевірте зв’язок із головною касою." retry={load} />}
        {!failed && shifts === null && <p className="text-sm text-gray-500">Завантаження…</p>}
        {shifts?.length === 0 && <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-600">Відкритих змін немає.</p>}
        <ul className="space-y-3">
          {shifts?.map(shift => <ShiftRow key={shift.id} shift={shift} own={shift.cashier_id === userId} canClose={canClose}
            onClosed={() => { setRevision(value => value + 1); void load() }} />)}
        </ul>
        {!failed && <ClosedShifts revision={revision} />}
      </div>
    </Layout>
  )
}

function ShiftRow({ shift, own, canClose, onClosed }: { shift: OpenShift; own: boolean; canClose: boolean; onClosed: () => void }) {
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [keep, setKeep] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const name = shift.cashier_name ?? 'касир'
  const lock = useRef(false)
  const counted = parseMoneyInput(amount)
  const variance = counted === null || shift.expected_cash == null ? null : counted - shift.expected_cash
  const handover = counted === null ? null : closingHandover(counted, keep)
  const needsReason = !own || (variance !== null && Math.abs(variance) > VARIANCE_LIMIT)
  const close = async () => {
    if (lock.current) return
    if (counted === null || !handover) { toast.error(amount.trim() ? moneyFormatHint : 'Перерахуйте готівку й введіть суму'); return }
    if ('error' in handover) { toast.error(handover.error); return }
    if (needsReason && !comment.trim()) { toast.error(own ? 'Розбіжність понад 10 грн — поясніть її' : 'Напишіть, чому закриваєте зміну замість касира'); return }
    const pos = desktopBridge()?.pos
    if (!pos) { toast.error('Перевірте зв’язок із касою'); return }
    lock.current = true
    setBusy(true)
    try {
      await pos.closeShift(shift.cashier_id, counted, comment.trim() || null, shift.id, handover.keep)
      window.dispatchEvent(new Event('forsage:desktop-sync-requested'))
      toast.success(`Зміну «${name}» закрито` + (handover.handover > 0 ? ` · здано ${formatMoney(handover.handover)}` : ''))
      onClosed()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося закрити зміну')
    } finally { lock.current = false; setBusy(false) }
  }
  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-semibold text-gray-900">{name}</p>
          <p className="text-sm text-gray-600">Відкрито {shiftTime(shift.opened_at)} · готівки має бути {shift.expected_cash == null ? '—' : formatMoney(shift.expected_cash)}</p>
        </div>
        {canClose && !open && <Button variant="secondary" onClick={() => setOpen(true)}>Закрити зміну</Button>}
      </div>
      {open && (
        <form className="mt-3 space-y-3 border-t border-gray-100 pt-3" onSubmit={event => { event.preventDefault(); void close() }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input id={'counted-' + shift.id} label="Готівка фактично, ₴" disabled={busy} value={amount} onChange={event => setAmount(event.target.value)} inputMode="decimal" placeholder="Перерахуйте й введіть" autoFocus
              error={amount && counted === null ? moneyFormatHint : undefined} />
            <Input id={'keep-' + shift.id} label="Лишити на розмін, ₴" disabled={busy} value={keep} onChange={event => setKeep(event.target.value)} inputMode="decimal" placeholder="Порожньо — здати все"
              error={handover && 'error' in handover ? handover.error : undefined} />
          </div>
          {variance !== null && handover && !('error' in handover) && (
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm" role="status" data-shift-difference>
              {variance === 0 ? <span className="text-green-700">Сума сходиться</span>
                : <strong className={variance < 0 ? 'text-red-700' : 'text-blue-700'}>{variance < 0 ? 'Нестача' : 'Надлишок'} {formatMoney(Math.abs(variance))}</strong>}
              <span className="text-gray-700">Здати власнику: <strong>{formatMoney(handover.handover)}</strong></span>
            </p>
          )}
          <Input id={'reason-' + shift.id} label={own ? (needsReason ? 'Поясніть розбіжність *' : 'Примітка') : 'Чому закриваєте замість касира *'} disabled={busy} value={comment} onChange={event => setComment(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy}>Закрити</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setOpen(false)}>Скасувати</Button>
          </div>
        </form>
      )}
    </li>
  )
}
