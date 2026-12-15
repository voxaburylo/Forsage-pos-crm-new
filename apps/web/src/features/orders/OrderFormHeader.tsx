import type { ReactNode } from 'react'
import { Car, User } from 'lucide-react'
import { formatMoney } from '@/lib/utils'

/**
 * Шапка бланка замовлення на ПК: клієнт і авто одним рядком (30.11.2026, план замовлень, пакет Б, п. 7).
 *
 * Було три блоки над пошуком товару — зелена картка «Клієнта обрано», зелена картка «Автомобіль» і картка
 * «Специфікація замовлення» (ті самі клієнт і авто втретє + сума): пів екрана, а пошук і позиції — нижче.
 * Тепер один рядок із «змінити»; сума — у закріпленій нижній панелі. На телефоні лишаються кроки, як були.
 */
export interface OrderFormHeaderProps {
  customerName: string | null
  customerPhone: string | null
  /** Борг клієнта в копійках. */
  debtKop: number
  /** null — клієнта немає (швидке замовлення): авто не показуємо. */
  vehicle: { text: string; vin: string | null } | null
  /** Авто саме вибирають нижче (крок 2). */
  vehicleChoosing: boolean
  onChangeCustomer?: () => void
  onChangeVehicle: () => void
  children?: ReactNode
}

export function OrderFormHeader({ customerName, customerPhone, debtKop, vehicle, vehicleChoosing, onChangeCustomer, onChangeVehicle, children }: OrderFormHeaderProps) {
  // У клієнта без імені в картці замість імені стоїть телефон — показуємо його один раз.
  const name = customerName?.trim() || null
  const phone = customerPhone?.trim() || null
  const title = name ?? phone ?? 'Гість'
  const change = 'min-h-10 shrink-0 rounded px-2 text-sm font-semibold text-blue-800 underline hover:bg-blue-50 focus:outline-none focus:ring-2 focus:ring-yellow-400'
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-3 py-1 shadow-sm sm:px-4" data-order-form-header>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <p className="flex min-w-0 items-center gap-1.5" data-order-form-customer>
          <User size={15} className="shrink-0 text-gray-400" />
          <span className="text-gray-500">Клієнт:</span>
          <b className="truncate text-gray-900">{title}</b>
          {name && phone && name !== phone && <span className="whitespace-nowrap text-gray-500">{phone}</span>}
          {debtKop > 0 && <span className="whitespace-nowrap rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-bold text-red-700" title="У клієнта є непогашений борг">⚠ Борг: {formatMoney(debtKop)}</span>}
          {onChangeCustomer ? <button type="button" aria-label="Змінити клієнта" onClick={onChangeCustomer} className={change}>змінити</button>
            : <span className="text-sm text-emerald-800">Є оплата</span>}
        </p>
        {vehicle && (
          <p className="flex min-w-0 items-center gap-1.5" data-order-form-vehicle>
            <Car size={15} className="shrink-0 text-gray-400" />
            <span className="text-gray-500">Авто:</span>
            {vehicleChoosing ? <span className="text-gray-500">виберіть нижче</span> : <>
              <b className="truncate text-gray-900">{vehicle.text}</b>
              {vehicle.vin && <span className="whitespace-nowrap font-mono text-xs text-gray-500">{vehicle.vin}</span>}
              <button type="button" aria-label="Змінити авто" onClick={onChangeVehicle} className={change}>змінити</button>
            </>}
          </p>
        )}
      </div>
      {children}
    </div>
  )
}

/** Підпис авто для шапки: вибране авто клієнта, авто із замовлення або «без авто». */
export function orderVehicleText(selected: { brand: string; model: string; year?: number | null } | null,
  loaded: { make?: string; model?: string; year?: number } | null): string {
  if (selected) return `${selected.brand} ${selected.model}${selected.year ? ` (${selected.year})` : ''}`
  if (loaded) return `${loaded.make ?? ''} ${loaded.model ?? ''}${loaded.year ? ` (${loaded.year})` : ''}`.trim() || 'авто із замовлення'
  return 'без авто'
}
