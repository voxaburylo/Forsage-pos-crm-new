import type { ReactNode } from 'react'
import { Car, ChevronDown, ChevronRight, Pencil } from 'lucide-react'
import { formatMoney } from '@/lib/utils'
import { CopyValue } from '@/components/CopyValue'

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
            {onChangeCustomer ? <ChevronDown size={15} /> : <span className="text-gray-600">Є оплата</span>}
          </button>
          {/* 23.12.2026: телефон і VIN — поза кнопкою «змінити», копіюються натиском. */}
          {phone && <CopyValue value={phone} label="Телефон" className="whitespace-nowrap tabular-nums text-gray-600">{name && name !== phone ? phone : <></>}</CopyValue>}
          {debtKop > 0 && <span className="whitespace-nowrap text-sm font-medium tabular-nums text-red-800" title="У клієнта є непогашений борг">Борг: {formatMoney(debtKop)}</span>}
        </p>
        {vehicle && (
          <p className="flex min-w-0 items-center gap-1.5" data-order-form-vehicle>
            <Car size={15} className="shrink-0 text-gray-400" />
            {!onChangeVehicle ? <span className="text-gray-700">{vehicle.text}</span>
            : vehicleChoosing ? <span className="text-gray-500">виберіть нижче</span> : <>
              <button type="button" aria-label="Змінити авто" onClick={onChangeVehicle} className={change}>
              <span className="max-w-52 truncate text-gray-900" title={vehicle.text || undefined}>{vehicle.text || 'Авто'}</span>
              <ChevronDown size={15} />
              </button>
            </>}
            {vehicle.vin && !vehicleChoosing && <CopyValue value={vehicle.vin} label="VIN" className="whitespace-nowrap font-mono text-sm text-gray-600" />}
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
      <div className="flex flex-wrap items-center gap-x-2">
      <button type="button" disabled={!onChangeCustomer} onClick={onChangeCustomer} aria-label="Змінити клієнта" data-order-change-customer
        className="flex min-h-11 min-w-0 flex-1 basis-40 items-center justify-between gap-2 text-left text-base font-semibold">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
          {contact[0] || 'Обрати клієнта'}
        </span>
        {onChangeCustomer && <Pencil size={17} className="shrink-0" />}
      </button>
      {customerPhone && <CopyValue value={customerPhone} label="Телефон" className="whitespace-nowrap tabular-nums text-gray-600">{contact[1] ? contact[1] : <></>}</CopyValue>}
      </div>
      {vehicle && <div className="flex flex-wrap items-center gap-x-2 text-[15px] text-gray-600">{onChangeVehicle ? (
        <button type="button" onClick={onChangeVehicle} aria-label="Змінити авто"
          className="flex min-h-11 min-w-0 flex-1 basis-40 items-center justify-between gap-2 text-left">
          <span className="min-w-0">{vehicle.text || 'Авто'}</span>
          <ChevronRight size={17} className="shrink-0" />
        </button>
      ) : <span>{vehicle.text}</span>}
      {vehicle.vin && <CopyValue value={vehicle.vin} label="VIN" className="font-mono" />}</div>}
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
