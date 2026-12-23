// Авто замовлення у списках замовлень (10.12.2026, перевірка зручності після пакета 190 «одне замовлення на кілька авто»).
// Було: картка в списку показувала лише перше авто — з неї не видно, що замовлення на дві машини. Тепер під першим авто —
// рядок «+ Авто 2: VW Golf 2008 · WVW…» для кожного наступного. Блок першого авто картки на телефоні винесено сюди
// з OrdersPage.tsx без змін (правило великих файлів).
import { Car, Copy } from 'lucide-react'
import { CopyValue } from '@/components/CopyValue'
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
    <div data-order-list-extra-cars className={'space-y-0.5 text-sm text-gray-700 ' + className}>
      {cars.map(car => (
        <div key={car.number} data-order-list-extra-car={car.number} className="flex items-start gap-1">
          <Car size={12} className="mt-0.5 shrink-0 text-gray-400" />
          <span className="min-w-0">
            + Авто {car.number}:{car.car ? ' ' + car.car : ''}
            {car.vin && <> <CopyValue value={car.vin} label="VIN" className="-my-3 whitespace-nowrap font-mono text-sm text-gray-600 md:-my-2" /></>}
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
        <p className="text-sm text-gray-500 flex items-center gap-1">
          <Car size={12} className="text-gray-400" />
          {info.make} {info.model} {info.year ? `(${info.year})` : ''}
        </p>
      )}
      {info?.vin && (
        <button
          type="button"
          title="Скопіювати VIN"
          onClick={async (e) => {
            e.stopPropagation()
            try {
              await navigator.clipboard.writeText(info?.vin ?? '')
              toast.success('VIN скопійовано')
            } catch { toast.error('Не вдалося скопіювати VIN') }
          }}
          className="flex min-h-11 max-w-full items-center gap-1 break-all rounded-lg font-mono text-sm font-medium text-gray-700"
        >
          VIN {info.vin} <Copy size={11} />
        </button>
      )}
      <OrderListExtraCars info={info} items={items} />
    </>
  )
}
