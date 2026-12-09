import { api } from '@/lib/api'
import { businessDateRangeUtc } from '@/lib/businessDate'
import { desktopBridge, isDesktopRuntime } from '@/lib/desktopBridge'
import type { ControlReport } from './controlReportModel'

const DAY = 86_400_000

/** Попередній період такої ж довжини, що закінчується напередодні (те саме правило, що previousPeriod на сервері). */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const start = Date.parse(from + 'T00:00:00Z'), end = Date.parse(to + 'T00:00:00Z')
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new Error('Некоректний період')
  const days = Math.round((end - start) / DAY) + 1
  if (days > 400) throw new Error('Період звіту — не більше 400 днів')
  const iso = (time: number) => new Date(time).toISOString().slice(0, 10)
  return { from: iso(start - days * DAY), to: iso(start - DAY) }
}

export interface ControlQuery { from: string; to: string; margin_pct: number; stale_days: number }

/** Що передати касі: календарні дати й ті самі межі в часі, що в інших звітах каси (київська північ). */
export function localControlInput(query: ControlQuery) {
  const previous = previousPeriod(query.from, query.to)
  return {
    period: { from: query.from, to: query.to }, previous_period: previous,
    current_range: businessDateRangeUtc(query.from, query.to), previous_range: businessDateRangeUtc(previous.from, previous.to),
    margin_pct: query.margin_pct, stale_days: query.stale_days, low_days: 14,
  }
}

/** Чи рахує звіт сама каса (головний ПК чи ПК менеджера через нього). */
export function controlReportIsLocal(): boolean {
  return isDesktopRuntime() && Boolean(desktopBridge()?.pos?.controlReport)
}

/**
 * 09.12.2026 (власник: «так» на перенесення «Контролю» на касу): на касі звіт рахує головний ПК зі своєї бази —
 * без інтернету й без відставання серверної копії. У браузері — як і раніше, сервер.
 */
export async function loadControlReport(query: ControlQuery): Promise<ControlReport> {
  const local = isDesktopRuntime() ? desktopBridge()?.pos?.controlReport : undefined
  if (local) return await local(localControlInput(query)) as ControlReport
  const params = new URLSearchParams({ from: query.from, to: query.to, margin_pct: String(query.margin_pct), stale_days: String(query.stale_days) })
  const { data } = await api.get<{ data: ControlReport }>('/api/v1/reports/control?' + params.toString(), { silent: true, timeoutMs: 60_000 })
  return data
}
