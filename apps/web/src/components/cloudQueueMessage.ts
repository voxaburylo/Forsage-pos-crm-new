import type { DesktopSyncStatus } from '@/lib/desktopBridge'

export function cloudQueueMessage(status: DesktopSyncStatus | null): string {
  if (!status) return 'Стан копії поки недоступний. Локальна робота триває.'
  if (status.cloud_mode === 'client') return 'Стан хмарної копії перевіряйте на головному ПК.'
  const waiting = status.pending + status.retrying
  if (status.cloud_mode === 'local') {
    return waiting + status.stuck > 0
      ? 'Черга збережена на головному ПК. Передавання почнеться після підключення Supabase.'
      : 'Немає операцій у черзі. Передавання вимкнено.'
  }
  if (status.stuck > 0) return 'Є непідтверджені операції. Перевірте журнал проблем.'
  if (waiting > 0) return 'Є операції в черзі. Програма повторює передавання у фоні.'
  return status.push_last_success_at ? 'Черга порожня. Останню передачу підтверджено.' : 'Черга порожня. Підтверджених передач ще немає.'
}
