import { createContext, useContext } from 'react'

/**
 * Вибір авто в рядку позиції бланка (10.12.2026, огляд після пакета 191: позицію, додану не до того авто, можна було
 * лише видалити й додати знову). Список авто дає OrderCarSections.tsx — лише коли в замовленні кілька авто, тож у
 * звичайному бланку на одне авто нічого не з'являється. Перенесення — це лише позначка рядка (car_key): ціни, кількість
 * і стан позиції не змінюються.
 */
export interface OrderLineCarOption { key: string | null; number: number; title: string }

export const OrderLineCarChoice = createContext<readonly OrderLineCarOption[] | null>(null)

/** Підпис авто у списку: «Авто 2: VW Golf 2008» — довгу назву обрізаємо, щоб список не розпирав рядок. */
export function orderLineCarLabel(option: OrderLineCarOption): string {
  const title = option.title.trim()
  return `Авто ${option.number}` + (title ? ': ' + (title.length > 22 ? title.slice(0, 21) + '…' : title) : '')
}

export function OrderLineCarSelect({ value, index, onChange }: { value?: string; index: number; onChange: (key: string | undefined) => void }) {
  const options = useContext(OrderLineCarChoice)
  if (!options || options.length < 2) return null
  const current = value && options.some(option => option.key === value) ? value : ''
  return (
    <select value={current} aria-label={`Авто позиції ${index + 1}`} title="До якого авто ця позиція — можна перенести" data-order-line-car
      onChange={event => onChange(event.target.value || undefined)}
      className="min-h-11 max-w-[12rem] shrink-0 rounded-lg border border-gray-200 bg-white px-2 text-sm text-gray-700 lg:min-h-9">
      {options.map(option => <option key={option.key ?? 'main'} value={option.key ?? ''}>{orderLineCarLabel(option)}</option>)}
    </select>
  )
}
