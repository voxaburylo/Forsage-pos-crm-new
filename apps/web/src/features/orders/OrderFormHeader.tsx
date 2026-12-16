import type { ReactNode } from 'react'
import { Car, ChevronDown, ChevronRight, Pencil } from 'lucide-react'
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
  /** VIN із записки може бути й без картки клієнта. */
  vehicle: { text: string; vin: string | null } | null
  /** Авто саме вибирають нижче (крок 2). */
  vehicleChoosing: boolean
  onChangeCustomer?: () => void
  onChangeVehicle?: () => void
  children?: ReactNode
}

export function OrderFormHeader({ customerName, customerPhone, debtKop, vehicle, vehicleChoosing, onChangeCustomer, onChangeVehicle, children }: OrderFormHeaderProps) {
  // У клієнта без імені в картці замість імені стоїть телефон — показуємо його один раз.
  const name = customerName?.trim() || null
  const phone = customerPhone?.trim() || null
  const title = name ?? phone ?? 'Гість'
  const change = 'flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 enabled:hover:bg-gray-100 focus:outline-none focus:ring-1 focus:ring-gray-400 lg:min-h-9'
  return (
    <div className="max-w-full" data-order-form-header>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <p className="flex min-w-0 items-center gap-1.5" data-order-form-customer>
          <button type="button" disabled={!onChangeCustomer} onClick={onChangeCustomer} aria-label={onChangeCustomer ? 'Змінити клієнта' : 'Є оплата'} className={change}>
            <b className="max-w-48 truncate text-base font-semibold text-gray-900" title={name || undefined}>{title}</b>
            {name && phone && name !== phone && <span className="whitespace-nowrap tabular-nums text-gray-600">{phone}</span>}
            {onChangeCustomer ? <ChevronDown size={15} /> : <span className="text-gray-600">Є оплата</span>}
          </button>
          {debtKop > 0 && <span className="whitespace-nowrap text-sm font-medium tabular-nums text-red-800" title="У клієнта є непогашений борг">Борг: {formatMoney(debtKop)}</span>}
        </p>
        {vehicle && (
          <p className="flex min-w-0 items-center gap-1.5" data-order-form-vehicle>
            <Car size={15} className="shrink-0 text-gray-400" />
            {!onChangeVehicle ? <span className="flex flex-wrap gap-x-2 text-gray-700">{vehicle.text}<span className="break-all font-mono">{vehicle.vin}</span></span>
            : vehicleChoosing ? <span className="text-gray-500">виберіть нижче</span> : <>
              <button type="button" aria-label="Змінити авто" onClick={onChangeVehicle} className={change}>
              {vehicle.text && <span className="max-w-52 truncate text-gray-900" title={vehicle.text}>{vehicle.text}</span>}
              {vehicle.vin && <span className="whitespace-nowrap font-mono text-sm text-gray-600">{vehicle.vin}</span>}
              <ChevronDown size={15} />
              </button>
            </>}
          </p>
        )}
      </div>
      {children}
    </div>
  )
}

export function OrderPhoneHeader({ customerName, customerPhone, vehicle, debtKop, onChangeCustomer, onChangeVehicle }: OrderFormHeaderProps) {
  const contact = [customerName, customerPhone].filter((v,i,a) => v && a.indexOf(v) === i)
  return (
    <div className="border-b border-gray-200 pb-2" data-order-phone-header>
      <button type="button" disabled={!onChangeCustomer} onClick={onChangeCustomer} aria-label="Змінити клієнта" data-order-change-customer
        className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-base font-semibold">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
          {contact[0] || 'Обрати клієнта'}
          {contact[1] && <span className="font-normal tabular-nums text-gray-600">{contact[1]}</span>}
        </span>
        {onChangeCustomer && <Pencil size={17} className="shrink-0" />}
      </button>
      {vehicle && (onChangeVehicle ? (
        <button type="button" onClick={onChangeVehicle} aria-label="Змінити авто"
          className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-[15px] text-gray-600">
          <span className="flex min-w-0 flex-wrap gap-x-2">{vehicle.text}
            {vehicle.vin && <span className="break-all font-mono">{vehicle.vin}</span>}
          </span>
          <ChevronRight size={17} className="shrink-0" />
        </button>
      ) : <div className="flex flex-wrap gap-x-2 text-[15px] text-gray-600">{vehicle.text}<span className="break-all font-mono">VIN {vehicle.vin}</span></div>)}
      {debtKop > 0 && <span className="text-sm font-medium tabular-nums text-red-800">Борг {formatMoney(debtKop)}</span>}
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
