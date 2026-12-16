import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { canOpenStep } from './OrderStepChips'
import { shouldRefreshVehicles, VEHICLE_REFRESH_FRESH_MS, vinFromText } from './orderVehicleRefresh'

// 02.12.2026 (власник: «у замовленні, коли додаю VIN по фото, не можу вибрати чи змінити клієнта; якщо окремо в картці
// клієнта додати VIN, то в замовленні авто не підтягує; немає вставки VIN з буфера обміну»).
const read = (name: string) => readFileSync(path.join(__dirname, name), 'utf8')

describe('order form: change the customer and the car on a phone', () => {
  it('a passed step is a button back; «Автомобіль» only with a customer', () => {
    expect(canOpenStep(1, 2, false)).toBe(true)
    expect(canOpenStep(1, 3, true)).toBe(true)
    expect(canOpenStep(2, 3, true)).toBe(true)
    expect(canOpenStep(2, 3, false)).toBe(false)
    expect(canOpenStep(3, 3, true)).toBe(false)
    expect(canOpenStep(4, 3, true)).toBe(false)
  })

  it('the phone summary has «змінити» for the customer and the steps are clickable', () => {
    const page = read('OrderFormPage.tsx')
    expect(page).toContain('<OrderStepChips step={step} hasCustomer={Boolean(selectedCustomer)} customerLocked={customerLocked} onStep={setStep} />')
    expect(page).toContain('onChangeCustomer: customerLocked ? undefined : () => setStep(1)')
    expect(read('OrderFormHeader.tsx')).toMatch(/onClick=\{onChangeCustomer\}[^>]*data-order-change-customer/)
  })
})

describe('order form: the customer’s cars are read again on the car step', () => {
  it('rereads on step 2 for the chosen customer, not more often than every 3 s', () => {
    expect(shouldRefreshVehicles(2, 'c1', null, 1000)).toBe(true)
    expect(shouldRefreshVehicles(3, 'c1', null, 1000)).toBe(false)
    expect(shouldRefreshVehicles(2, null, null, 1000)).toBe(false)
    expect(shouldRefreshVehicles(2, 'c1', { id: 'c1', at: 1000 }, 1000 + VEHICLE_REFRESH_FRESH_MS)).toBe(false)
    expect(shouldRefreshVehicles(2, 'c1', { id: 'c1', at: 1000 }, 1001 + VEHICLE_REFRESH_FRESH_MS)).toBe(true)
    expect(shouldRefreshVehicles(2, 'c2', { id: 'c1', at: 1000 }, 1001)).toBe(true)
  })

  it('the page wires the reread in', () => {
    expect(read('OrderFormPage.tsx')).toContain('useVehicleRefresh(step, selectedCustomer?.id, customerVehiclesLoading,')
  })
})

describe('order form: VIN pasted from the clipboard', () => {
  it('takes the 17-sign VIN out of any text, else cleans what was copied', () => {
    expect(vinFromText('VIN: 1FAFP34P6YW390762, Ford Focus')).toBe('1FAFP34P6YW390762')
    expect(vinFromText(' kned e241 2600 00300 ')).toBe('KNEDE241260000300')
    // Літери I, O, Q у VIN не бувають — такий 17-значний шматок не приймаємо як готовий VIN.
    expect(vinFromText('WVWZZZ1KZ OQ 123456')).toBe('WVWZZZ1KZOQ123456')
    expect(vinFromText('')).toBe('')
    expect(vinFromText('1FAFP34P6YW3907621234')).toBe('1FAFP34P6YW390762')
  })

  it('the add-car form has the paste button', () => {
    const page = read('OrderFormPage.tsx')
    expect(page).toContain('data-order-vin-paste')
    expect(page).toContain('vinFromText(await navigator.clipboard.readText())')
  })
})

describe('order line: the supplier field is not stretched across the whole row', () => {
  it('PC: the supplier field has a fixed width (05.12.2026: the «Очікуємо» date is gone, the date is set by «Де взяти»)', () => {
    const row = read('OrderLineRow.tsx')
    expect(row).toContain('data-order-line-supplier')
    expect(row).toContain('lg:order-6 lg:w-56')
    expect(row).not.toContain('lg:min-w-[11rem] lg:flex-1')
  })
})
