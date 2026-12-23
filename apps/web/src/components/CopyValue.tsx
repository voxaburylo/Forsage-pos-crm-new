import type { ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { toast } from '@/components/ui/Toast'

/**
 * Значення, яке копіюється одним натиском: VIN, телефон, артикул (23.12.2026, огляд замовлень десятьма агентами,
 * слово власника: «где не копируется вин код… выправляй все»). VIN другого авто, артикул у картці й телефон чернетки
 * доводилось виділяти мишею. Копіюється саме значення, без підпису; рядок чи картку під кнопкою натиск не відкриває.
 */
export function CopyValue({ value, label, done, children, className = '' }: {
  value: string
  /** Що це: «VIN», «Телефон», «Артикул». */
  label: string
  /** Повідомлення, якщо «… скопійовано» не підходить за родом. */
  done?: string
  children?: ReactNode
  className?: string
}) {
  return (
    <button type="button" data-copy-value={label} title={'Скопіювати: ' + value} aria-label={`Скопіювати ${label}: ${value}`}
      className={'inline-flex min-h-11 max-w-full items-center gap-1 rounded-lg px-1 text-left hover:bg-gray-100 focus:outline-none focus:ring-1 focus:ring-gray-400 md:min-h-9 ' + className}
      onClick={event => {
        event.preventDefault()
        event.stopPropagation()
        void copy(value, done ?? label + ' скопійовано')
      }}>
      {children ?? <span className="min-w-0 break-words">{value}</span>}
      <Copy size={12} aria-hidden className="shrink-0 text-gray-400" />
    </button>
  )
}

async function copy(value: string, message: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(message)
  } catch { toast.error('Не вдалося скопіювати — виділіть і натисніть Ctrl+C') }
}
