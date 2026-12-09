import type { IpcMainInvokeEvent } from 'electron'
import type { LocalDatabase } from '../db/localDatabase'
import { localAnalytics } from './localAnalytics'
import { localControlReport } from './localControlReport'

type Handle = (channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) => void

/**
 * Звіти «Аналітики», які рахує головний ПК зі своєї бази (винесено з main.ts 09.12.2026 — правило власника про великі файли).
 * Права каналів — security/desktopAuthorization.ts; ПК менеджера питає ці канали через головний ПК.
 */
export function registerAnalyticsIpc(deps: { handle: Handle; database: () => LocalDatabase; role: () => string }): void {
  deps.handle('desktop:catalog:analytics', (_event, input) => localAnalytics(deps.database(), input))
  // 09.12.2026: «Аналітика → Контроль» з бази головного ПК (раніше лише сервер — без нього звіт не будувався).
  deps.handle('desktop:pos:control-report', (_event, input) => localControlReport(deps.database(), input, deps.role()))
}
