import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { useDialogEscape } from '@/hooks/useDialogEscape'
import { closeBlockReason, closingHandover, initialCountedCash, lastCloseCashKey, parseClosingSnapshot, parseCountedCash, suggestedKeep } from './shiftCashData'
import { shiftApi } from './shiftApi'
import type { ShiftReport } from '@/types/shift'
import type { ExpectedCash } from './shiftApi'
import { formatMoney } from '@/lib/utils'
import { toast } from '@/components/ui/Toast'
import { useAuthStore } from '@/stores/authStore'
import { desktopBridge } from '@/lib/desktopBridge'
import { businessDateKey } from '@/lib/businessDate'
import { staffApi } from '@/features/staff/staffApi'
import { UnpaidSalaryNote } from '@/features/staff/UnpaidSalaryNote'
import type { TireServiceReportRow } from '@/features/staff/staffApi'

interface Props {
  open: boolean
  shiftId: string
  offline?: boolean
  pendingOfflineSales?: number
  onClose: () => void
  onClosed: () => void
}

const VARIANCE_THRESHOLD = 1000  // 10 грн в копійках

export function ShiftCloseModal({
  open, shiftId, offline = false, pendingOfflineSales = 0, onClose, onClosed,
}: Props) {
  const session = useAuthStore((s) => s.session)
  const role = (session?.user?.app_metadata?.role as string) ?? 'cashier'
  const isOwnerOrAdmin = role === 'owner' || role === 'admin'
  const cashierId = session?.user?.id ?? ''
  const desktop = desktopBridge()
  const isDesktop = Boolean(desktop)

  const [report, setReport]             = useState<ShiftReport | null>(null)
  const [cashBreakdown, setCashBreakdown] = useState<ExpectedCash | null>(null)
  const [cashInput, setCashInput]       = useState('')
  const [comment, setComment]           = useState('')
  // Скільки лишити в шухляді на розмін; решта записується як «здано власнику».
  const [keepInput, setKeepInput]       = useState('')
  const [loading, setLoading]           = useState(false)
  const [closing, setClosing]           = useState(false)
  const closeInFlight = useRef(false)
  useDialogEscape(open, () => { if (!closeInFlight.current) onClose() }, { disabled: closing })
  const [loadedShiftId, setLoadedShiftId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [tireWorkers, setTireWorkers]   = useState<TireServiceReportRow[]>([])
  const [tireReportState, setTireReportState] = useState<'loading' | 'ready' | 'error'>('loading')

  useLayoutEffect(() => {
    if (!open) return
    let cancelled = false
    setLoadedShiftId(null)
    setLoadError(false)
    setReport(null)
    setCashBreakdown(null)
    setCashInput('')
    setComment('')
    const desktopRuntime = desktopBridge()
    if (desktopRuntime && cashierId) {
      setLoading(true)
      desktopRuntime.pos.shiftReport(cashierId)
        .then((value) => {
          if (cancelled) return
          const localReport = parseClosingSnapshot(value, shiftId, cashierId)
          setReport(localReport)
          setCashBreakdown(localReport.cash_breakdown)
          setCashInput(initialCountedCash(localReport.cash_breakdown.expected_amount))
          try { setKeepInput(suggestedKeep(localStorage.getItem(lastCloseCashKey(cashierId)), localReport.cash_breakdown.expected_amount)) } catch { setKeepInput('') }
          setLoadedShiftId(shiftId)
        })
        .catch(() => { if (!cancelled) { setLoadError(true); toast.error('Помилка завантаження локальних даних зміни') } })
        .finally(() => { if (!cancelled) setLoading(false) })
      return () => { cancelled = true }
    }
    if (offline) {
      setLoading(false)
      return
    }
    setLoading(true)
    shiftApi.report(shiftId)
      .then((reportRes) => {
        if (cancelled) return
        const snapshot = parseClosingSnapshot(reportRes.data, shiftId, cashierId)
        setReport(snapshot)
        setCashBreakdown(snapshot.cash_breakdown)
        setCashInput(initialCountedCash(snapshot.cash_breakdown.expected_amount))
        setLoadedShiftId(shiftId)
      })
      .catch(() => { if (!cancelled) { setLoadError(true); toast.error('Помилка завантаження даних зміни') } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open, shiftId, offline, cashierId])

  useEffect(() => {
    if (!open || !isOwnerOrAdmin) {
      setTireWorkers([])
      return
    }
    let cancelled = false
    setTireWorkers([])
    setTireReportState('loading')
    staffApi.tireServiceReport(businessDateKey(new Date()))
      .then(({ data }) => { if (!cancelled) { setTireWorkers(data ?? []); setTireReportState('ready') } })
      .catch(() => { if (!cancelled) setTireReportState('error') })
    return () => { cancelled = true }
  }, [open, isOwnerOrAdmin])

  const tireWorkersDue = tireWorkers.reduce((sum, worker) => sum + Number(worker.payable_due ?? 0), 0)
  if (!open) return null

  const countedCash = parseCountedCash(cashInput)
  const cashReceived = countedCash ?? 0
  const validCash = countedCash !== null && Number.isSafeInteger(cashReceived - (cashBreakdown?.expected_amount ?? 0))
  const canClose = !loading && !loadError && loadedShiftId === shiftId && report !== null && cashBreakdown !== null && validCash
  const expectedCash = cashBreakdown?.expected_amount ?? 0
  const blockReason = closeBlockReason({ loading, loadError, ready: loadedShiftId === shiftId && report !== null && cashBreakdown !== null,
    cashText: cashInput, pendingOfflineSales, offlineWeb: offline && !isDesktop })
  const variance     = validCash ? cashReceived - expectedCash : null
  const needsComment = isOwnerOrAdmin && variance !== null && Math.abs(variance) > VARIANCE_THRESHOLD
  const cashierAmountMismatch = !isOwnerOrAdmin && variance !== null && variance !== 0
  const handover = validCash ? closingHandover(cashReceived, keepInput) : null

  async function handleClose() {
    if (closeInFlight.current || closing || !canClose) return
    if (offline && !isDesktop) {
      toast.error('Закриття зміни потребує інтернету')
      return
    }
    if (pendingOfflineSales > 0) {
      toast.error(`Спочатку синхронізуйте офлайн-чеки: ${pendingOfflineSales}`)
      return
    }
    if (cashierAmountMismatch) {
      toast.error('Сума не сходиться. Очікується ' + formatMoney(expectedCash) + ', введено ' + formatMoney(cashReceived) + '. Перерахуйте готівку й звірте внесення та видачі. Якщо різниця лишилась — зверніться до власника.')
      return
    }
    if (needsComment && !comment.trim()) {
      toast.error('Розбіжність > 10 грн — поясніть у коментарі')
      return
    }
    if (handover && 'error' in handover) { toast.error(handover.error); return }
    const keep = handover && !('error' in handover) ? handover.keep : cashReceived
    closeInFlight.current = true
    setClosing(true)
    try {
      if (desktop && cashierId) {
        await desktop.pos.closeShift(cashierId, cashReceived, comment.trim() || null, shiftId, keep)
        window.dispatchEvent(new Event('forsage:desktop-sync-requested'))
      } else {
        // 24.11.2026 (план T9): зміну закриває лише каса; без неї — зрозуміла відмова (запис на сервер прибрано).
        await shiftApi.close(shiftId, cashReceived, comment || undefined)
      }
      // На початок наступної зміни підставиться лише розмін, що лишився в шухляді, а не вся виручка (24.11.2026).
      try { localStorage.setItem(lastCloseCashKey(cashierId), (keep / 100).toFixed(2)) } catch { /* ignore */ }
      toast.success(
        tireWorkersDue > 0
          ? 'Зміну закрито. Шиномонтажникам до виплати: ' + formatMoney(tireWorkersDue)
          : 'Зміну закрито',
      )

      onClosed()
      // Облікова зміна вже закрита; очікування ПРРО не залишає форму доступною для повтору.
      if (desktop?.fiscal) {
        try {
          const fiscalConfig = await desktop.fiscal.getConfig()
          if (fiscalConfig.enabled) {
            await desktop.fiscal.closeShift()
            toast.success('Z-звіт ПРРО зареєстровано')
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          // Якщо фіскальна зміна й не відкривалась (не було фіскальних чеків) — це не помилка.
          if (!/не відкрит|not open/i.test(message)) {
            toast.warning('Зміну закрито, але Z-звіт ПРРО не пройшов: ' + message + '. Закрийте зміну в Кашалоті вручну.')
          }
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Помилка закриття зміни')
    } finally {
      closeInFlight.current = false
      setClosing(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/70" onClick={() => { if (!closeInFlight.current) onClose() }} />
      <div role="dialog" aria-modal="true" aria-label="Закрити зміну" className="relative max-h-[92vh] overflow-y-auto bg-[#1A1A1A] rounded-2xl border border-gray-700 w-full max-w-md mx-4 p-6 space-y-5">
        <h2 className="text-white text-lg font-bold">Закрити зміну</h2>
        {loadError && <p role="alert" className="text-sm text-red-300">Дані зміни не завантажено. Закрийте це вікно та відкрийте знову. Закриття зміни заблоковано.</p>}
        {((offline && !isDesktop) || pendingOfflineSales > 0) && (
          <div className="rounded-xl border border-red-500/50 bg-red-900/25 px-4 py-3 text-sm text-red-300">
            {offline && !isDesktop
              ? 'Зміну не можна закрити без інтернету.'
              : `Не синхронізовано офлайн-чеків: ${pendingOfflineSales}. Спочатку передайте їх на сервер.`}
          </div>
        )}
        {offline && isDesktop && (
          <div className="rounded-xl border border-blue-500/40 bg-blue-900/20 px-4 py-3 text-sm text-blue-300">
            Зміну буде закрито локально. Дані передадуться на сервер після відновлення інтернету.
          </div>
        )}

        {/* Нагадування звірки */}
        {!loading && cashInput === '' && (
          <div className="bg-yellow-900/30 border border-yellow-500/40 rounded-xl px-4 py-3 text-yellow-300 text-sm">
            Перед закриттям перерахуйте готівку в касі і введіть фактичну суму нижче.
          </div>
        )}

        {loading ? (
          <p className="text-gray-400 text-sm text-center">Завантаження...</p>
        ) : report && (
          <>
            {/* Розбивка готівки */}
            {isOwnerOrAdmin && (
              <div className="bg-[#2C2C2C] rounded-xl p-4 space-y-2 text-sm">
                <div className="flex justify-between text-gray-400">
                  <span>Початкова готівка:</span>
                  <span>{formatMoney(cashBreakdown?.opening_cash ?? 0)}</span>
                </div>
                <div className="flex justify-between text-gray-400">
                  <span>Надійшло готівкою:</span>
                  <span className="text-green-400">+{formatMoney(cashBreakdown?.cash_sales ?? 0)}</span>
                </div>
                <div className="flex justify-between text-gray-400">
                  <span>Оплати через термінал:</span>
                  <span className="text-blue-400">{formatMoney(report.by_method.card ?? 0)}</span>
                </div>
                {(report.by_method.transfer ?? 0) > 0 && (
                  <div className="flex justify-between text-gray-400">
                    <span>Оплати переказом:</span>
                    <span className="text-blue-400">{formatMoney(report.by_method.transfer ?? 0)}</span>
                  </div>
                )}
                {(report.refunds_by_method?.card ?? 0) > 0 && (
                  <div className="flex justify-between text-gray-400">
                    <span>Повернення через термінал:</span>
                    <span className="text-red-400">−{formatMoney(report.refunds_by_method?.card ?? 0)}</span>
                  </div>
                )}
                {(report.refunds_by_method?.transfer ?? 0) > 0 && (
                  <div className="flex justify-between text-gray-400">
                    <span>Повернення переказом:</span>
                    <span className="text-red-400">−{formatMoney(report.refunds_by_method?.transfer ?? 0)}</span>
                  </div>
                )}
                {(cashBreakdown?.cash_in ?? 0) > 0 && (
                  <div className="flex justify-between text-gray-400">
                    <span>Внесення в касу:</span>
                    <span className="text-green-400">+{formatMoney(cashBreakdown?.cash_in ?? 0)}</span>
                  </div>
                )}
                {report.debt_payments && Object.values(report.debt_payments).some(value => value > 0) && (
                  <p className="text-xs text-gray-300">
                    У тому числі погашення боргу · {(['cash', 'card', 'transfer'] as const)
                      .filter(key => report.debt_payments![key] > 0)
                      .map(key => ({ cash: 'готівка', card: 'термінал', transfer: 'переказ' }[key] + ' ' + formatMoney(report.debt_payments![key]))).join(' · ')}
                  </p>
                )}
                {report.deposit_topups && Object.values(report.deposit_topups).some(value => value > 0) && (
                  <p className="text-xs text-gray-300">
                    Поповнення рахунків клієнтів (не виторг) · {(['cash', 'card', 'transfer'] as const)
                      .filter(key => report.deposit_topups![key] > 0)
                      .map(key => ({ cash: 'готівка', card: 'термінал', transfer: 'переказ' }[key] + ' ' + formatMoney(report.deposit_topups![key]))).join(' · ')}
                  </p>
                )}
                {report.deposit_payouts && Object.values(report.deposit_payouts).some(value => value > 0) && (
                  <p className="text-xs text-gray-300">
                    Видано з рахунків клієнтів · {(['cash', 'card', 'transfer'] as const)
                      .filter(key => report.deposit_payouts![key] > 0)
                      .map(key => ({ cash: 'готівка', card: 'термінал', transfer: 'переказ' }[key] + ' ' + formatMoney(report.deposit_payouts![key]))).join(' · ')}
                  </p>
                )}
                {(cashBreakdown?.cash_returns ?? 0) > 0 && (
                  <div className="flex justify-between text-gray-400">
                    <span>Повернення готівкою:</span>
                    <span className="text-red-400">−{formatMoney(cashBreakdown?.cash_returns ?? 0)}</span>
                  </div>
                )}
                {(cashBreakdown?.cash_out ?? 0) > 0 && (
                  <div className="flex justify-between text-gray-400">
                    <span>Видачі з каси:</span>
                    <span className="text-red-400">−{formatMoney(cashBreakdown?.cash_out ?? 0)}</span>
                  </div>
                )}
                <div className="flex justify-between text-white font-semibold border-t border-gray-700 pt-2">
                  <span>Очікується в касі:</span>
                  <span>{formatMoney(expectedCash)}</span>
                </div>
                <div className="flex justify-between gap-3 text-gray-300 text-xs">
                  <span>Продано: {report.total_sales} чек(ів)</span>
                  <span className="shrink-0">{formatMoney(report.gross_revenue ?? report.total_revenue)}</span>
                </div>
                {(report.order_prepayments?.paidEarlier ?? 0) > 0 && (
                  <p className="text-xs text-gray-400">У «Продано» є видані замовлення, оплачені в інших змінах: {formatMoney(report.order_prepayments!.paidEarlier)} — цих грошей у цій зміні немає.</p>
                )}
                {(report.order_prepayments?.forLater ?? 0) > 0 && (
                  <p className="text-xs text-gray-400">В «Отримано» є передоплати за замовлення, ще не видані в цій зміні: {formatMoney(report.order_prepayments!.forLater)}.</p>
                )}
                {report.refund_total !== undefined && (
                  <>
                    <div className="flex justify-between gap-3 text-gray-300 text-xs">
                      <span>{report.unassigned_refunds_count ? 'Підтверджені повернення цієї зміни:' : 'Повернення цієї зміни:'}</span>
                      <span className="shrink-0">{formatMoney(report.refund_total)}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-gray-300 text-xs">
                      <span>Продажі мінус повернення:</span>
                      <span className="shrink-0">{report.unassigned_refunds_count ? 'Неповні дані' : formatMoney(report.total_revenue)}</span>
                    </div>
                    <p className="text-[11px] leading-4 text-gray-500">
                      Повернення враховані у зміні їх оформлення, навіть за старими чеками.
                      Сума продажів не дорівнює готівці в касі.
                    </p>
                  </>
                )}
                <p className="border-t border-gray-700 pt-2 text-[11px] leading-4 text-gray-500">
                  У Z-звіті Кашалота це один звіт із окремими підсумками: готівка та безготівкова оплата.
                </p>
              </div>
            )}

            {(report.unassigned_refunds_count ?? 0) > 0 && (
              <p role="alert" className="rounded-xl border border-yellow-500/40 p-3 text-xs text-yellow-200">
                Для {report.unassigned_refunds_count} старих повернень не вдалося однозначно визначити зміну.
                Підсумок продажів неповний. Готівку для закриття обчислено окремо за касовими операціями.
              </p>
            )}
            {isOwnerOrAdmin && (
              <div className="rounded-xl border border-cyan-700/50 bg-cyan-950/20 p-4 text-sm">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-cyan-100">Шиномонтаж за сьогодні</span>
                  {tireReportState === 'ready' && <strong className="text-cyan-300">Доступно до виплати: {formatMoney(tireWorkersDue)}</strong>}
                </div>
                {tireReportState !== 'ready' ? (
                  <p className="text-xs text-gray-400">{tireReportState === 'loading' ? 'Завантаження нарахувань…' : 'Не вдалося завантажити нарахування. Перевірте їх у зарплаті та виплатах; це не нульовий борг.'}</p>
                ) : tireWorkers.length === 0 ? (
                  <p className="text-xs text-gray-500">Немає працівників шиномонтажу або нарахувань.</p>
                ) : (
                  <div className="space-y-2">
                    {tireWorkers.map((worker) => (
                      <div key={worker.employee_id} className="flex items-center justify-between gap-3 border-t border-cyan-900/50 pt-2">
                        <div>
                          <p className="font-medium text-white">{worker.employee_name}</p>
                          <p className="text-xs text-gray-400">
                            Послуг: {worker.services_qty} · виручка {formatMoney(worker.service_revenue)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-semibold text-cyan-300">{formatMoney(worker.payable_due)}</p>
                          <p className="text-[11px] text-gray-500">нараховано {formatMoney(worker.earned)} · видано {formatMoney(worker.paid)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {isDesktop && <UnpaidSalaryNote />}
            {!isOwnerOrAdmin && cashBreakdown && (
              <div className="bg-[#2C2C2C] rounded-xl px-4 py-3 text-sm text-gray-300">
                Очікується в касі: <span className="font-semibold text-white">{formatMoney(expectedCash)}</span>
              </div>
            )}
            {/* Ввід фактичної суми */}
            <div>
              <label className="text-gray-400 text-xs mb-1 block">Фактична сума в касі (₴)</label>
              <input
                type="text" inputMode="decimal" aria-label="Фактична сума в касі" autoFocus
                value={cashInput}
                disabled={closing}
                onChange={(e) => setCashInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleClose() }}
                placeholder="0.00"
                className="w-full bg-[#2C2C2C] text-white text-2xl font-bold text-center rounded-xl px-4 py-3 border border-gray-700 focus:outline-none focus:border-[#FFD000]"
              />
            </div>

            {/* 24.11.2026: розмін лишається, решту здають власнику — так видно, скільки забрано і скільки справді в шухляді. */}
            {isDesktop && (
              <div className="rounded-xl border border-gray-700 bg-[#2C2C2C] p-4 space-y-3" data-shift-handover>
                <div>
                  <label className="text-gray-400 text-xs mb-1 block">Лишити в касі на розмін (₴)</label>
                  <input type="text" inputMode="decimal" aria-label="Лишити в касі на розмін" value={keepInput} disabled={closing}
                    onChange={(e) => setKeepInput(e.target.value)} placeholder="0.00"
                    className="w-full bg-[#1A1A1A] text-white text-lg font-semibold text-center rounded-xl px-4 py-2 border border-gray-700 focus:outline-none focus:border-[#FFD000]" />
                </div>
                {handover && ('error' in handover
                  ? <p role="alert" className="text-sm text-red-300">{handover.error}</p>
                  : <div className="flex justify-between text-sm"><span className="text-gray-300">Здати власнику:</span><strong className="text-[#FFD000]" data-shift-handover-sum>{formatMoney(handover.handover)}</strong></div>)}
                <p className="text-[11px] leading-4 text-gray-500">Здане запишеться як видача з каси. Наступну зміну програма запропонує відкрити із сумою розміну.</p>
              </div>
            )}

            {/* Варіанс */}
            {isOwnerOrAdmin && variance !== null && (
              <div className={`rounded-xl px-4 py-3 text-sm font-medium text-center ${
                Math.abs(variance) <= VARIANCE_THRESHOLD
                  ? 'bg-green-900/30 border border-green-500/50 text-green-400'
                  : variance > 0
                    ? 'bg-blue-900/30 border border-blue-500/50 text-blue-400'
                    : 'bg-red-900/30 border border-red-500/50 text-red-400'
              }`}>
                {Math.abs(variance) <= VARIANCE_THRESHOLD && `✓ Розбіжність: ${formatMoney(Math.abs(variance))} (норма)`}
                {variance > VARIANCE_THRESHOLD && `↑ Надлишок: ${formatMoney(variance)}`}
                {variance < -VARIANCE_THRESHOLD && `↓ Нестача: ${formatMoney(Math.abs(variance))}`}
              </div>
            )}

            {/* Коментар */}
            <div>
              <label className={`text-xs mb-1 block ${needsComment ? 'text-red-400' : 'text-gray-400'}`}>
                {needsComment ? '⚠️ Коментар обов' + "'" + 'язковий (розбіжність > 10 грн)' : 'Коментар (необов' + "'" + 'язково)'}
              </label>
              <textarea
                value={comment}
                disabled={closing}
                onChange={(e) => setComment(e.target.value)}
                rows={2}
                placeholder="Поясніть причину розбіжності..."
                className={`w-full bg-[#2C2C2C] text-white text-sm rounded-xl px-4 py-2 border ${needsComment ? 'border-red-500/50 focus:border-red-400' : 'border-gray-700 focus:border-[#FFD000]'} resize-none focus:outline-none`}
              />
            </div>
          </>
        )}

        <div className="flex gap-3">
          <button onClick={onClose} disabled={closing}
            className="flex-1 py-3 rounded-xl bg-[#2C2C2C] text-gray-300 font-semibold hover:bg-gray-700 transition-colors">
            Скасувати
          </button>
          <button onClick={handleClose} disabled={(offline && !isDesktop) || pendingOfflineSales > 0 || closing || !canClose}
            style={{ minHeight: 56 }}
            className="flex-1 py-3 rounded-xl bg-[#FFD000] text-black font-bold hover:bg-yellow-300 disabled:opacity-40 transition-colors">
            {closing ? 'Закриваємо...' : 'Закрити зміну'}
          </button>
        </div>
        {!closing && blockReason && <p role="status" className="text-center text-sm text-amber-300">{blockReason}</p>}
      </div>
    </div>
  )
}
