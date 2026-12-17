import { Copy, Tag } from 'lucide-react'

/**
 * Перемикач «що друкуємо» у «Друку етикеток» (винесено з LabelDesigner.tsx 17.12.2026 — правило власника про великі файли).
 * Раніше кнопки звались «Товари» й «Комірки», а над сторінкою вже є вкладка «Товари» — слово стояло двічі й означало різне.
 */
export function LabelKindSwitch({ binMode, onChange }: { binMode: boolean; onChange: (binMode: boolean) => void }) {
  const button = (active: boolean) => `px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
    active ? 'bg-white text-black shadow-sm' : 'bg-transparent text-gray-600 hover:text-gray-900'
  }`
  return (
    <div className="flex gap-2 bg-gray-100 p-1 rounded-lg" data-label-kind>
      <button type="button" onClick={() => onChange(false)} aria-pressed={!binMode} className={button(!binMode)}>
        <Tag size={14} className="inline mr-1" />Наклейки на товар
      </button>
      <button type="button" onClick={() => onChange(true)} aria-pressed={binMode} className={button(binMode)}>
        <Copy size={14} className="inline mr-1" />Наклейки на комірки
      </button>
    </div>
  )
}
