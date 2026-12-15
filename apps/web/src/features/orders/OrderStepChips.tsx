import { Check } from 'lucide-react'

/**
 * Кроки бланка замовлення на телефоні. Винесено з OrderFormPage.tsx (≈2 000 рядків) 02.12.2026.
 * Власник: «у замовленні, коли додаю VIN з фото, не можу вибрати чи змінити клієнта» — на телефоні до кроку «Клієнт»
 * вела лише кнопка «Назад» двічі. Тепер пройдений крок — кнопка: натиснув «Клієнт» — повернувся до вибору клієнта.
 */
export const ORDER_STEPS = [
  { s: 1, label: 'Клієнт' },
  { s: 2, label: 'Автомобіль' },
  { s: 3, label: 'Запчастини' },
  { s: 4, label: 'Завершення' },
] as const

/** Куди можна перейти: лише на пройдений крок; «Автомобіль» — лише коли клієнта вибрано. */
export function canOpenStep(target: number, current: number, hasCustomer: boolean): boolean {
  if (target >= current) return false
  return target !== 2 || hasCustomer
}

export function OrderStepChips({ step, hasCustomer, onStep, customerLocked }: { step: number; hasCustomer: boolean; customerLocked?: boolean; onStep: (step: 1 | 2 | 3 | 4) => void }) {
  return (
    <div className="grid grid-cols-4 gap-1 border-b border-gray-200 bg-white pb-2" data-order-steps>
      {ORDER_STEPS.map((item) => {
        const isActive = step === item.s
        // 05.12.2026 (пакет 170): на телефоні новий бланк відкривається на «Запчастинах» — без клієнта кроки «Клієнт»
        // і «Автомобіль» не позначаємо пройденими (без галочки), але «Клієнт» лишається кнопкою.
        const isCompleted = step > item.s && (item.s > 2 || hasCustomer)
        const open = canOpenStep(item.s, step, hasCustomer) && !(item.s === 1 && customerLocked)
        const body = <>
          <span className={`flex size-6 items-center justify-center rounded-full text-sm font-medium ${
            isActive ? 'bg-slate-800 text-white' : isCompleted ? 'bg-gray-100 text-gray-700' : 'text-gray-500'}`}>
            {isCompleted ? <Check size={14} /> : item.s}
          </span>
          <span className={`w-full break-words text-center text-xs font-medium sm:text-sm ${isActive ? 'text-gray-900' : open ? 'text-gray-700 underline decoration-gray-300 underline-offset-4' : 'text-gray-600'}`}>{item.label}</span>
        </>
        return open
          ? <button key={item.s} type="button" onClick={() => onStep(item.s)} className="flex min-h-11 min-w-0 flex-col items-center gap-1" aria-label={`Повернутися: ${item.label}`}>{body}</button>
          : <div key={item.s} className="flex min-h-11 min-w-0 flex-col items-center gap-1" aria-current={isActive ? 'step' : undefined}>{body}</div>
      })}
    </div>
  )
}
