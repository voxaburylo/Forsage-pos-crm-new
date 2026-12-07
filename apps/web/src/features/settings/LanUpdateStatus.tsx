import { useState } from 'react'
import { desktopBridge, type LanUpdateReport } from '@/lib/desktopBridge'

/**
 * 25.11.2026 (власник: «на втором ПК программа не обновляется — подумай почему»): стан автооновлення ПК менеджера
 * простими словами. Причину видно на екрані — власник надсилає фото, а не шукає журнал.
 * 28.11.2026 (власник: «давай уже сделаем нормальное обновление по сети, я устал переносить все флешкой»):
 * кнопка «Оновити зараз» і швидкий запуск з постійної теки (ярлик «ФОРСАЖ — ПК менеджера» на робочому столі).
 */
export function lanUpdateLines(report: LanUpdateReport): Array<{ tone: 'ok' | 'warn' | 'bad'; text: string }> {
  const lines: Array<{ tone: 'ok' | 'warn' | 'bad'; text: string }> = []
  const when = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString('uk-UA') : ''
  if (!report.portable) lines.push({ tone: 'bad', text: 'Програму запущено не з файлу Forsage.exe з архіву — автооновлення не працює. Запустіть один раз Forsage.exe з теки «Forsage-Manager».' })
  const state = report.outcome?.state
  if (state === 'installed') lines.push({ tone: 'ok', text: `Остання установка оновлення пройшла${report.outcome?.finishedAt ? ' ' + when(report.outcome.finishedAt) : ''}.` })
  // 27.11.2026: програму замінили флешкою — це не помилка (текст — MANUAL_REPLACE_MESSAGE у portableUpdate.ts).
  if (state === 'failed' && report.outcome?.message?.startsWith('Програму замінено вручну')) lines.push({ tone: 'ok', text: report.outcome.message + '.' })
  else if (state === 'failed' || state === 'rolled-back') lines.push({ tone: 'bad', text: `Остання установка оновлення не вдалася${report.outcome?.message ? ': ' + report.outcome.message : ''}. Програма повторить при наступному закритті.` })
  if (state === 'waiting') lines.push({ tone: 'warn', text: 'Оновлення встановлюється (після закриття програми). Зачекайте кілька хвилин і відкрийте програму знову.' })
  if (state === 'unknown') lines.push({ tone: 'bad', text: `Попередня установка оновлення перервалась${report.outcome?.message ? ' (' + report.outcome.message + ')' : ''}. Програма сама зніме це блокування протягом години; якщо напис не зник — оновіть програму флешкою з архіву «Форсаж — ПК менеджера».` })
  // 07.12.2026: версія приходить з головного ПК у мережі або з хмари (коли головного ПК не видно чи в нього старіша).
  const from = report.source === 'cloud' ? ' з хмари' : report.source === 'lan' ? ' з головного ПК' : ''
  if (report.staged) lines.push({ tone: 'ok', text: `Нову версію завантажено${from}. Натисніть «Оновити зараз» — програма закриється, оновиться й відкриється сама (1–2 хв). Або вона встановиться, коли ви закриєте програму.` })
  else if (report.error) lines.push({ tone: 'warn', text: `Нову версію не вдалося завантажити${report.checkedAt ? ' (' + when(report.checkedAt) + ')' : ''}: ${report.error}` })
  else if (report.checkedAt) lines.push({ tone: 'ok', text: `Перевірено ${when(report.checkedAt)}: новішої версії немає.` })
  else lines.push({ tone: 'warn', text: 'Оновлення ще не перевірялось (перевірка — після входу й далі кожні 5 хвилин).' })
  if (report.installError) lines.push({ tone: 'bad', text: `Оновлення не встановилось при закритті: ${report.installError}` })
  // 28.11.2026: швидкий запуск. Не помилка, якщо не вдалося: програма працює як раніше, лише повільніше стартує.
  if (report.fastStart) lines.push({ tone: 'ok', text: 'Швидкий запуск: програма працює з постійної теки.' })
  else if (report.folder?.state === 'installed' || report.folder?.state === 'current') lines.push({ tone: 'ok', text: 'Швидкий запуск готовий: наступного разу відкривайте програму ярликом «ФОРСАЖ — ПК менеджера» на робочому столі.' })
  else if (report.folder?.state === 'pending') lines.push({ tone: 'warn', text: 'Готую швидкий запуск (копіюю програму в постійну теку)…' })
  else if (report.folder?.state === 'failed') lines.push({ tone: 'warn', text: `Швидкий запуск не підготовлено: ${report.folder.error ?? 'невідома причина'}. Програма працює як раніше, спробує при наступному запуску.` })
  return lines
}

/** «Оновити зараз»: звичайне закриття програми (з її перевірками), нова версія ставиться, програма відкривається сама. */
export function UpdateNowButton({ className = '' }: { className?: string }) {
  const [busy, setBusy] = useState(false)
  const updateNow = desktopBridge()?.lan?.updateNow
  if (!updateNow) return null
  return (
    <button type="button" disabled={busy} data-lan-update-now
      className={`rounded-md bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 ${className}`}
      onClick={async () => {
        if (!window.confirm('Програма закриється, встановить нову версію й відкриється сама (1–2 хвилини). Продовжити?')) return
        setBusy(true)
        try { await updateNow() } catch (error) { setBusy(false); window.alert(error instanceof Error ? error.message : String(error)) }
      }}>
      {busy ? 'Закриваю…' : 'Оновити зараз'}
    </button>
  )
}

export function LanUpdateStatus({ report }: { report: LanUpdateReport }) {
  const color = { ok: 'text-emerald-900', warn: 'text-amber-800', bad: 'text-red-700' }
  return (
    <div className="mt-2 space-y-1 rounded-lg bg-white/80 px-2 py-1 text-xs" data-lan-update-status>
      <p className="font-semibold text-gray-800">Оновлення програми</p>
      {lanUpdateLines(report).map((line, index) => <p key={index} className={color[line.tone]}>{line.text}</p>)}
      {report.staged && <UpdateNowButton />}
      {report.executable && <p className="truncate font-mono text-[10px] text-gray-500">{report.executable}</p>}
    </div>
  )
}
