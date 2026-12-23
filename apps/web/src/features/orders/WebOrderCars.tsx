import { Trash2 } from 'lucide-react'
import { Card, Input } from '@/components/ui'
import { tillOrderCarNote, type TillOrderPayload } from '@/features/tillCommands/tillOrderModel'
import { CarSuggestInput } from './CarSuggestInput'
import { brandSuggestions, modelSuggestions } from './carCatalog'
import { useVinAutofill } from './useVinAutofill'
import { cleanVin } from './vinDecode'

/**
 * Кілька авто в простому бланку замовлення з телефона (WebOrderFormPage — коли головний ПК не на зв'язку).
 * 10.12.2026, огляд після пакета 191: у простому бланку було лише одне авто, без «Ще додати авто».
 *
 * Перше авто — поля «Марка», «Модель», «Рік», «VIN» угорі. Наступні — картки нижче, кожна зі своїми позиціями;
 * позицію можна перенести до іншого авто вибором у рядку. На касу йдуть `cars` і `car_no` позицій (tillOrderModel.ts).
 */
/** 11.12.2026 (незручність 17): наступне авто вводять тими самими полями, що й перше — «Марка», «Модель», «Рік», «VIN»; на касу йде один рядок `car`. */
export type WebOrderCar = { key: number; vin: string; car: string; make?: string; model?: string; year?: string }

/** Рядок «марка модель рік» наступного авто з окремих полів. */
export function webOrderCarText(parts: { make?: string; model?: string; year?: string }): string {
  return [parts.make, parts.model, parts.year].map(part => (part ?? '').trim()).filter(Boolean).join(' ')
}

/** Позиції групами по авто: спершу перше авто, далі наступні в порядку додавання; невідоме авто — до першого. */
export function webOrderRowsByCar<T extends { car?: number }>(rows: readonly T[], cars: readonly WebOrderCar[]): Array<{ car: WebOrderCar | null; number: number; rows: T[] }> {
  const known = new Set(cars.map(car => car.key))
  return [
    { car: null, number: 1, rows: rows.filter(row => row.car === undefined || !known.has(row.car)) },
    ...cars.map((car, index) => ({ car, number: index + 2, rows: rows.filter(row => row.car === car.key) })),
  ]
}

/** Номер авто позиції для каси: 2 — перше з наступних; перше авто — без номера. */
export function webOrderCarNo(cars: readonly WebOrderCar[], key: number | undefined): number | undefined {
  const at = key === undefined ? -1 : cars.findIndex(car => car.key === key)
  return at >= 0 ? at + 2 : undefined
}

/**
 * Рядки «Авто N: …» у примітку — для каси старої збірки, яка поля `cars` не знає: авто не загубиться. Каса нової збірки
 * ці рядки прибирає (tillOrderToCreate). Беремо вже перевірені авто (VIN великими літерами), щоб рядки збіглися.
 */
export function webOrderWithCarNotes(order: TillOrderPayload): TillOrderPayload {
  if (!order.cars?.length) return order
  const comment = [order.comment ?? '', ...order.cars.map((car, index) => tillOrderCarNote(car, index + 2))].filter(Boolean).join('\n')
  if (comment.length > 1000) throw new Error('Коментар задовгий: разом із рядками про авто — до 1000 символів. Скоротіть коментар.')
  return { ...order, comment }
}

function carLabel(car: { vin: string; car: string }): string {
  const text = car.car.trim() || car.vin.trim()
  return text.length > 24 ? text.slice(0, 23) + '…' : text
}

export function WebOrderCarCard({ car, number, busy, onChange, onRemove }: {
  car: WebOrderCar; number: number; busy: boolean
  onChange: (patch: Partial<Pick<WebOrderCar, 'vin' | 'car' | 'make' | 'model' | 'year'>>) => void
  onRemove: () => void
}) {
  // Авто, введене одним рядком (без окремих полів), показуємо в «Марка» — нічого не губиться.
  const parts = { make: car.make ?? (car.model === undefined && car.year === undefined ? car.car : ''), model: car.model ?? '', year: car.year ?? '' }
  const part = (patch: { make?: string; model?: string; year?: string }) => { const next = { ...parts, ...patch }; onChange({ ...next, car: webOrderCarText(next) }) }
  // 12.12.2026: з VIN — марка, модель, рік у порожні поля одним викликом (useVinAutofill.ts).
  useVinAutofill(car.vin, [
    { value: parts.make, set: make => part({ make }), from: decoded => decoded.make },
    { value: parts.model, set: model => part({ model }), from: decoded => decoded.model },
    { value: parts.year, set: year => part({ year }), from: decoded => decoded.year ? String(decoded.year) : undefined },
  ], ([make, model, year]) => part({ ...(make !== undefined ? { make } : {}), ...(model !== undefined ? { model } : {}), ...(year !== undefined ? { year } : {}) }))
  return (
    <Card padding="sm">
      <div className="space-y-2" data-web-order-car={number}>
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-gray-900">Авто {number}</span>
          <button type="button" disabled={busy} onClick={onRemove} aria-label={`Прибрати авто ${number}`} title="Прибрати авто: його позиції перейдуть до авто 1"
            className="grid size-11 place-items-center text-gray-500 hover:text-red-600"><Trash2 size={18} /></button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {/* Свої id: інакше «VIN» другого авто мав би той самий id, що й VIN першого, і підпис вів би до чужого поля. */}
          <div className="sm:col-span-2"><Input id={`order-car-${car.key}-vin`} label="VIN" value={car.vin} disabled={busy} onChange={event => onChange({ vin: event.target.value })}
            onBlur={() => onChange({ vin: cleanVin(car.vin) })} autoCapitalize="characters" className="font-mono" /></div>
          <CarSuggestInput id={`order-car-${car.key}-make`} label="Марка авто" value={parts.make} disabled={busy} suggest={brandSuggestions} onValueChange={make => part({ make })} />
          <CarSuggestInput id={`order-car-${car.key}-model`} label="Модель" value={parts.model} disabled={busy} suggest={value => modelSuggestions(parts.make, value)} onValueChange={model => part({ model })} />
          <Input id={`order-car-${car.key}-year`} label="Рік" inputMode="numeric" value={parts.year} disabled={busy} onChange={event => part({ year: event.target.value })} />
        </div>
      </div>
    </Card>
  )
}

/** Вибір авто в позиції — лише коли авто кілька. */
export function WebOrderRowCarSelect({ cars, mainCar, value, index, busy, onChange }: {
  cars: readonly WebOrderCar[]; mainCar: { vin: string; car: string }; value?: number; index: number; busy: boolean
  onChange: (key: number | undefined) => void
}) {
  if (!cars.length) return null
  const current = value !== undefined && cars.some(car => car.key === value) ? String(value) : ''
  const main = carLabel(mainCar)
  return (
    <label className="block text-xs text-gray-600">
      <span className="mb-1 block">Для авто</span>
      <select value={current} disabled={busy} aria-label={`Авто позиції ${index + 1}`} data-web-order-row-car
        onChange={event => onChange(event.target.value ? Number(event.target.value) : undefined)}
        className="w-full rounded-lg border border-gray-200 bg-white px-2 py-2 text-sm text-gray-800 max-md:min-h-11">
        <option value="">Авто 1{main ? ': ' + main : ''}</option>
        {cars.map((car, at) => { const label = carLabel(car); return <option key={car.key} value={car.key}>Авто {at + 2}{label ? ': ' + label : ''}</option> })}
      </select>
    </label>
  )
}
