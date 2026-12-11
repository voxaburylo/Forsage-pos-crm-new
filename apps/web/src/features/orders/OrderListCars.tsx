// Авто замовлення у списках замовлень (10.12.2026, перевірка зручності після пакета 190 «одне замовлення на кілька авто»).
// Було: картка в списку показувала лише перше авто — з неї не видно, що замовлення на дві машини. Тепер під першим авто —
// рядок «+ Авто 2: VW Golf 2008 · WVW…» для кожного наступного. Блок першого авто картки на телефоні винесено сюди
// з OrdersPage.tsx без змін (правило великих файлів).
import { Car, Copy } from 'lucide-react'
import { toast } from '@/components/ui/Toast'
import { carsFromVehicleInfo, visibleOrderCars } from './orderCars'

type FirstCar = { make?: string; model?: string; year?: number; vin?: string } | null | undefined

export type OrderListExtraCar = { number: number; car: string; vin: string }

/** Наступні авто замовлення (друге, третє…) з номерами, як у бланку. */
export function orderListExtraCars(info: unknown, items?: readonly ListItem[]): OrderListExtraCar[] {
  // 10.12.2026: з позиціями — лише авто, для яких є позиції (після часткової видачі «по авто» не висить «+ Авто 2»
  // без деталей; visibleOrderCars, orderCars.ts).
  const cars = items ? visibleOrderCars(info, items).extras : carsFromVehicleInfo(info).cars.map((car, index) => ({ ...car, number: index + 2 }))
  return cars.map(car => ({ number: car.number, car: car.car, vin: car.vin }))
}

type ListItem = { id: string }

/** Рядки «+ Авто N: марка, модель · VIN» під першим авто. VIN не рветься посередині — переходить на новий рядок цілим. */
export function OrderListExtraCars({ info, items, className = '' }: { info: unknown; items?: readonly ListItem[]; className?: string }) {
  const cars = orderListExtraCars(info, items)
  if (!cars.length) return null
  return (
    <div data-order-list-extra-cars className={'space-y-0.5 text-xs text-gray-700 ' + className}>
      {cars.map(car => (
        <div key={car.number} data-order-list-extra-car={car.number} className="flex items-start gap-1">
          <Car size={12} className="mt-0.5 shrink-0 text-gray-400" />
          <span className="min-w-0">
            + Авто {car.number}:{car.car ? ' ' + car.car : ''}
            {car.vin && <>{car.car ? ' · ' : ' '}<span className="whitespace-nowrap font-mono text-[11px] text-gray-500">{car.vin}</span></>}
          </span>
        </div>
      ))}
    </div>
  )
}

/** Картка замовлення в списку на телефоні: перше авто (марка, модель, рік; VIN із копіюванням) і наступні авто. */
export function OrderCardCars({ info, items }: { info: FirstCar; items?: readonly ListItem[] }) {
  return (
    <>
      {info?.make && (
        <p className="text-xs text-gray-500 flex items-center gap-1">
          <Car size={12} className="text-gray-400" />
          {info.make} {info.model} {info.year ? `(${info.year})` : ''}
        </p>
      )}
      {info?.vin && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            navigator.clipboard.writeText(info?.vin ?? '')
            toast.success('VIN скопійовано')
          }}
          className="flex w-fit items-center gap-1 rounded bg-gray-100 px-2 py-1 font-mono text-xs font-bold tracking-wide text-gray-800"
        >
          VIN {info.vin} <Copy size={11} />
        </button>
      )}
      <OrderListExtraCars info={info} items={items} />
    </>
  )
}
