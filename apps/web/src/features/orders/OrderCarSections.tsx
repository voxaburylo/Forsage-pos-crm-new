import { useState, type ReactNode } from 'react'
import { Car, Plus, X } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { AddLineButton } from '@/components/ui/AddLineButton'
import { ViberCopyButton } from './ViberCopyButton'
import { carGroups, type CarRow, type OrderExtraCar } from './orderCars'
import { OrderLineCarChoice, type OrderLineCarOption } from './OrderLineCarChoice'
import { CarSuggestInput } from './CarSuggestInput'
import { carTextSuggestions } from './carCatalog'
import { useVinAutofill, vinCarText } from './useVinAutofill'

/**
 * Позиції бланка замовлення по авто (10.12.2026, власник: «буває, один клієнт робить замовлення на два авто — внизу, де
 * додати товар, кнопка «ще додати авто», і замовлення продовжується, але ділиться на дві половини; під кожним авто —
 * окреме копіювання для Вайбера»). Одне авто — як було: просто перелік позицій і «Новий рядок».
 * Перелік позицій і нижні кнопки винесено з OrderFormPage.tsx (правило власника 26.11: файл понад 1 500 рядків).
 */
interface Props {
  rows: readonly CarRow[]
  cars: readonly OrderExtraCar[]
  activeCar: string | null
  /** Перше авто — те, що вибране в бланку: «Марка модель (рік)» і VIN. */
  mainCar: { text: string; vin: string | null }
  /** firstNumber — скільки позицій показано вище, для номерів 1, 2, 3… згори донизу. */
  renderLines: (indexes: number[], firstNumber: number) => ReactNode
  /** Підсумок замовлення під позиціями (над кнопками внизу, як було). */
  totals?: ReactNode
  carViberText: (key: string | null) => string
  onChooseCar: (key: string | null) => void
  onAddCar: (input: { vin: string; car: string }) => boolean
  onUpdateCar: (key: string, input: { vin: string; car: string }) => boolean
  onRemoveCar: (key: string) => void
  onNewLine: () => void
}

type CarForm = { key: string | null; vin: string; car: string }

export function OrderCarSections({ rows, cars, activeCar, mainCar, renderLines, totals, carViberText, onChooseCar, onAddCar, onUpdateCar, onRemoveCar, onNewLine }: Props) {
  const [form, setForm] = useState<CarForm | null>(null)
  const groups = carGroups(rows, cars)
  const shownBefore = groups.map((_, at) => groups.slice(0, at).reduce((sum, group) => sum + group.indexes.length, 0))
  // 10.12.2026: список авто для вибору в рядку позиції — перенести позицію до іншого авто (OrderLineCarChoice.tsx).
  const carChoice: OrderLineCarOption[] = [
    { key: null, number: 1, title: mainCar.text?.trim() || mainCar.vin?.trim() || '' },
    ...cars.map((car, index) => ({ key: car.key, number: index + 2, title: car.car || car.vin })),
  ]

  // 12.12.2026: з VIN другого авто — марка, модель, рік у порожнє поле (useVinAutofill.ts).
  useVinAutofill(form?.vin ?? '', [
    { value: form?.car ?? '', set: car => setForm(current => current && { ...current, car }), from: vinCarText },
  ])

  function save() {
    if (!form) return
    const input = { vin: form.vin, car: form.car }
    const ok = form.key ? onUpdateCar(form.key, input) : onAddCar(input)
    if (!ok) { toast.error('Вкажіть VIN або марку й модель авто'); return }
    if (!form.key) toast.success(`Авто ${cars.length + 2} додано — нові товари підуть до нього`)
    setForm(null)
  }

  return (
    <>
      {!cars.length ? (
        rows.length === 0
          ? <p className="px-4 py-8 text-center text-sm text-gray-400">Почніть із пошуку товару вгорі або додайте замовлену запчастину вручну кнопкою внизу.</p>
          : renderLines(groups[0].indexes, 0)
      ) : (
        <OrderLineCarChoice.Provider value={carChoice}>
        <div data-order-cars>
          {groups.map((group, at) => {
            const car = cars.find(item => item.key === group.key)
            const active = activeCar === group.key
            // VIN — цілим (10.12.2026: на телефоні рвався посередині); назві авто дано щонайменше 12rem, тож на
            // телефоні кнопки авто переходять на другий рядок під назвою, а не стискають її.
            const carText = (car ? car.car : mainCar.text)?.trim() ?? ''
            const vin = (car ? car.vin : mainCar.vin)?.trim() ?? ''
            return (
              <section key={group.key ?? 'main'} data-order-car={group.number}>
                <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-t-4 px-4 py-2 ${active ? 'border-yellow-400 bg-yellow-50' : 'border-gray-200 bg-gray-50'}`}>
                  <Car size={16} className="shrink-0 text-gray-500" />
                  <button type="button" disabled={!car} onClick={() => car && setForm({ key: car.key, vin: car.vin, car: car.car })}
                    className="min-w-[12rem] flex-1 text-left text-sm font-bold text-gray-900 disabled:cursor-default" title={car ? 'Змінити VIN чи модель' : undefined}>
                    Авто {group.number}: <span className="font-normal" data-order-car-title>
                      {carText || (vin ? '' : 'авто не вказано')}{carText && vin ? ' · ' : ''}
                      {vin && <span className="whitespace-nowrap font-mono text-[13px]" data-order-car-vin>{vin}</span>}
                    </span>
                  </button>
                  {active
                    ? <span className="text-xs font-semibold text-yellow-800" data-order-car-active>нові товари — сюди</span>
                    : <button type="button" onClick={() => onChooseCar(group.key)} className="text-xs font-semibold text-blue-700 hover:underline" data-order-car-choose>Додавати сюди</button>}
                  <ViberCopyButton size="sm" compact car={group.number} disabled={!group.indexes.length} text={() => carViberText(group.key)} />
                  {car && (
                    <button type="button" aria-label={`Прибрати авто ${group.number}`} title="Прибрати авто (його позиції перейдуть до авто 1)"
                      onClick={() => {
                        onRemoveCar(car.key)
                        if (group.indexes.length) toast.success(`Позиції авто ${group.number} перенесено до авто 1`)
                      }}
                      className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-red-600" data-order-car-remove>
                      <X size={16} />
                    </button>
                  )}
                </div>
                {group.indexes.length
                  ? renderLines(group.indexes, shownBefore[at])
                  : <p className="px-4 py-3 text-xs text-gray-400">Ще немає позицій для цього авто — шукайте товар угорі або перенесіть позицію (вибір авто в рядку).</p>}
              </section>
            )
          })}
        </div>
        </OrderLineCarChoice.Provider>
      )}

      {totals}

      {form && (
        <div className="space-y-3 border-t border-gray-100 bg-yellow-50/30 p-3" data-order-car-form>
          <p className="text-sm font-bold text-gray-800">{form.key ? 'Змінити авто' : 'Ще одне авто в цьому замовленні'}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input label="VIN" value={form.vin} placeholder="KNEDE241260000300" autoFocus
              onChange={event => setForm({ ...form, vin: event.target.value.toUpperCase() })}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); save() } }} />
            <CarSuggestInput label="Марка, модель, рік" value={form.car} placeholder="Renault Megane 2012"
              suggest={carTextSuggestions}
              onValueChange={car => setForm(current => current && { ...current, car })}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); save() } }} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setForm(null)}>Скасувати</Button>
            <Button onClick={save} data-order-car-save>{form.key ? 'Зберегти' : 'Додати авто'}</Button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-gray-100 p-3 sm:flex-row">
        <AddLineButton onClick={onNewLine} icon={<Plus size={17} />}>Новий рядок</AddLineButton>
        <AddLineButton onClick={() => setForm({ key: null, vin: '', car: '' })} icon={<Car size={17} />} data-order-add-car>Ще додати авто</AddLineButton>
      </div>
    </>
  )
}
