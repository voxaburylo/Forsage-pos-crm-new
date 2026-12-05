import type { ReactNode } from 'react'

/**
 * Згорнутий блок на сторінці розділу «Сайт»: назва, коротке пояснення, «показати». Той самий вигляд, що у смужок
 * «Категорії для товарів постачальників» і «Заголовки, описи й ключові слова…».
 * `lazy` — вміст зʼявляється лише коли блок розкрито (для важких блоків, що самі щось опитують). Без `lazy` вміст
 * лишається на сторінці й згорнутим: робота, що в ньому йде (завантаження фото з папки), не обривається.
 */
export function SiteFold({ name, title, hint, open, onToggle, lazy = false, children }: {
  name: string; title: string; hint?: string; open: boolean; onToggle: (open: boolean) => void; lazy?: boolean; children: ReactNode
}) {
  return (
    <details className="group rounded-xl border border-gray-200 bg-white" open={open} onToggle={event => onToggle(event.currentTarget.open)} data-site-fold={name}>
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-semibold text-gray-900">{title}</span>
        {hint && <span className="text-xs text-gray-500">{hint}</span>}
        <span className="ml-auto text-xs text-gray-400 group-open:hidden">показати</span>
        <span className="ml-auto hidden text-xs text-gray-400 group-open:inline">згорнути</span>
      </summary>
      <div className="border-t border-gray-100 p-3">{!lazy || open ? children : null}</div>
    </details>
  )
}
