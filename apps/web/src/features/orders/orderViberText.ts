import type { CustomerOrder } from './orderApi'
import { skuKey } from './orderClipboard'
import { orderDiscount, orderDue, orderLineAmounts } from './orderMoney'
import { carGroups, carsFromVehicleInfo, type OrderExtraCar } from './orderCars'

/**
 * Текст замовлення для Вайбера — клієнту на узгодження цін (05.12.2026, пакет 170, слово власника):
 *
 *   VIN: …
 *   Марка модель
 *   Деталь — ціна
 *   Деталь — ціна
 *   Сума: …
 *
 * «Без артикулів»: з назви прибираємо артикул позиції (наші назви — «Назва + артикул», правило накладних) і хвіст
 * постачальника, який дописує програма («(Омега)», старий «(Омега, Київ 1)»). Скасовані й повернені позиції не пишемо.
 * Було: «Копіювати для клієнта» ховалось у «Ще», писало артикули й «ИТОГ =…».
 */

/** Постачальники, чию назву програма дописує в хвіст назви рядка (orderLineSources.ts → withSupplierNote). */
export const NOTED_SUPPLIERS = ['Омега', 'GPL', 'Автотехнікс', 'Еліт', 'Vitol'] as const

export interface ViberLine { name: string; sku?: string | null; qty: number; unitHrn: number; coreKop?: number; status?: string | null }
export interface ViberInput { vin?: string | null; car?: string | null; lines: readonly ViberLine[]; discountKop?: number; fullyPaid?: boolean; suppliers?: readonly string[] }

const ORPHAN = new Set(['арт', 'арт.', 'арт:', 'арт.:', 'art', 'art.', 'код', 'код:', 'артикул', 'артикул:'])

/** Назва для клієнта: без артикула позиції й без хвоста постачальника. Порожньою не буває — тоді лишаємо як було. */
export function nameForClient(name: string, sku?: string | null, suppliers: readonly string[] = NOTED_SUPPLIERS): string {
  let base = name.trim()
  const at = base.lastIndexOf(' (')
  if (at > 0 && base.endsWith(')')) {
    const inner = base.slice(at + 2, -1).split(',')[0].trim().toLowerCase()
    if (suppliers.some(supplier => supplier.trim().toLowerCase() === inner)) base = base.slice(0, at).trimEnd()
  }
  const key = skuKey(sku)
  let words = base.split(/\s+/u).filter(Boolean)
  if (key.length >= 2) {
    // Артикул буває написаний із пробілами («OC 90», «W 79») — шукаємо його в 1–3 словах поспіль.
    for (let size = 3; size >= 1; size -= 1) {
      for (let start = 0; start + size <= words.length; start += 1) {
        if (skuKey(words.slice(start, start + size).join('')) === key) {
          words = [...words.slice(0, start), ...words.slice(start + size)]
          start -= 1
        }
      }
    }
  }
  words = words.filter(word => !ORPHAN.has(word.toLowerCase()))
  while (words.length && /^[-–—,;:/|]+$/u.test(words[words.length - 1])) words.pop()
  while (words.length && /^[-–—,;:/|]+$/u.test(words[0])) words.shift()
  const result = words.join(' ').replace(/[,;:]+$/u, '').trim()
  return result || name.trim()
}

/** «1 800 грн» або «365,50 грн». */
export function viberMoney(hrn: number): string {
  const kop = Math.round(hrn * 100)
  const whole = Math.trunc(kop / 100)
  const rest = Math.abs(kop % 100)
  const grouped = String(Math.abs(whole)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return (kop < 0 ? '−' : '') + grouped + (rest ? ',' + String(rest).padStart(2, '0') : '') + ' грн'
}

/** VIN, авто й деталі одного авто; parts — скільки рядків деталей потрапило в текст. */
function viberBlock(group: ViberCarGroup, suppliers: readonly string[]): { out: string[]; totalKop: number; parts: number } {
  const out: string[] = []
  if (group.vin?.trim()) out.push('VIN: ' + group.vin.trim().toUpperCase())
  if (group.car?.trim()) out.push(group.car.trim())
  let totalKop = 0
  let parts = 0
  for (const line of group.lines) {
    if (!line.name.trim() || line.status === 'canceled' || line.status === 'returned') continue
    const qty = Number(line.qty) > 0 ? Number(line.qty) : 1
    const amounts = orderLineAmounts(Math.round(line.unitHrn * 100), qty, line.coreKop)
    const sum = amounts.goods / 100
    totalKop += amounts.total
    parts += 1
    const name = nameForClient(line.name, line.sku, suppliers)
    out.push(qty === 1 ? `${name} — ${viberMoney(sum)}` : `${name} — ${qty} шт × ${viberMoney(line.unitHrn)} = ${viberMoney(sum)}`)
    if (amounts.deposit) out.push('Застава — ' + viberMoney(amounts.deposit / 100))
  }
  return { out, totalKop, parts }
}

function viberEnding(out: string[], totalKop: number, input: { discountKop?: number; fullyPaid?: boolean }): string {
  const discount = Math.min(input.discountKop ?? 0, totalKop)
  if (discount > 0) out.push('Знижка — ' + viberMoney(discount / 100))
  out.push('Сума: ' + viberMoney((totalKop - discount) / 100))
  if (input.fullyPaid) out.push('Оплачено')
  return out.join('\n')
}

export function viberText(input: ViberInput): string {
  const block = viberBlock(input, input.suppliers ?? NOTED_SUPPLIERS)
  return viberEnding(block.out, block.totalKop, input)
}

/** Одне авто замовлення для Вайбера. */
export interface ViberCarGroup { vin?: string | null; car?: string | null; lines: readonly ViberLine[] }

/**
 * 10.12.2026 (власник): замовлення на кілька авто — загальний текст: VIN, модель, деталі першого авто, порожній рядок,
 * VIN, модель, деталі наступного… і внизу знижка й сума всього замовлення. Авто без жодної деталі не пишемо.
 */
export function viberCarsText(groups: readonly ViberCarGroup[], input: { discountKop?: number; fullyPaid?: boolean; suppliers?: readonly string[] }): string {
  const out: string[] = []
  let totalKop = 0
  for (const group of groups) {
    const block = viberBlock(group, input.suppliers ?? NOTED_SUPPLIERS)
    if (!block.parts) continue
    if (out.length) out.push('')
    out.push(...block.out)
    totalKop += block.totalKop
  }
  if (out.length) out.push('')
  return viberEnding(out, totalKop, input)
}

export function carText(vehicle: { make?: string | null; model?: string | null; year?: number | string | null } | null | undefined): string {
  return vehicle ? [vehicle.make, vehicle.model, vehicle.year].filter(part => part !== null && part !== undefined && String(part).trim()).join(' ') : ''
}

/** Авто збереженого замовлення з їхніми деталями: перше, потім наступні (orderCars.ts). */
function orderCarGroups(order: CustomerOrder): Array<ViberCarGroup & { key: string | null }> {
  const items = order.items.filter(item => !item.is_draft_note)
  const { cars, carOf } = carsFromVehicleInfo(order.vehicle_info)
  const rows = items.map(item => ({ id: item.id, car_key: carOf.get(item.id) }))
  return carGroups(rows, cars).map(group => {
    const car = cars.find(item => item.key === group.key)
    return {
      key: group.key,
      vin: car ? car.vin : order.vehicle_info?.vin ?? null,
      car: car ? car.car : carText(order.vehicle_info),
      lines: group.indexes.map(index => items[index])
        .map(item => ({ name: item.name, sku: item.sku, qty: item.qty, unitHrn: item.sell_price / 100, coreKop: item.core_deposit_amount, status: item.item_status })),
    }
  })
}

/** Текст збереженого замовлення. На кілька авто — загальний текст по авто (viberCarsText). */
export function orderViberText(order: CustomerOrder): string {
  const paid = order.total_amount > 0 && orderDue(order) === 0 // 07.12.2026: зі знижкою (orderMoney.ts)
  const groups = orderCarGroups(order)
  if (groups.length > 1) return viberCarsText(groups, { fullyPaid: paid, discountKop: orderDiscount(order) })
  return viberText({ ...groups[0], fullyPaid: paid, discountKop: orderDiscount(order) })
}

/** Текст одного авто збереженого замовлення (null — перше): його VIN, модель, деталі й сума за ці деталі. */
export function orderCarViberText(order: CustomerOrder, key: string | null): string {
  const group = orderCarGroups(order).find(item => item.key === key)
  return viberText(group ?? { lines: [] })
}

type ViberFormRow = { name: string; sku?: string; qty: string; sell_price: string; core_deposit_amount?: number; item_status?: string; id?: string; local_key?: string; car_key?: string }
interface ViberForm {
  items: ReadonlyArray<ViberFormRow>
  discountKop?: number
  selectedVehicle: { vin?: string | null; brand?: string | null; model?: string | null; year?: number | null } | null
  loadedVehicleInfo: { vin?: string; make?: string; model?: string; year?: number } | null
  fullyPaid?: boolean
  suppliers?: readonly string[]
  /** 10.12.2026: наступні авто бланка (orderCars.ts). */
  extraCars?: readonly OrderExtraCar[]
}

/** Авто бланка з їхніми рядками (ціни в рядках — гривні рядком, «365» чи «365,50»). */
function formCarGroups(form: ViberForm): Array<ViberCarGroup & { key: string | null }> {
  const number = (value: string) => { const parsed = Number(String(value ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(parsed) ? parsed : 0 }
  const vehicle = form.selectedVehicle
    ? { vin: form.selectedVehicle.vin, make: form.selectedVehicle.brand, model: form.selectedVehicle.model, year: form.selectedVehicle.year }
    : form.loadedVehicleInfo
  const cars = form.extraCars ?? []
  return carGroups(form.items, cars).map(group => {
    const car = cars.find(item => item.key === group.key)
    return {
      key: group.key,
      vin: car ? car.vin : vehicle?.vin ?? null,
      car: car ? car.car : carText(vehicle),
      lines: group.indexes.map(index => form.items[index])
        .map(row => ({ name: row.name, sku: row.sku, qty: number(row.qty) || 1, unitHrn: number(row.sell_price), coreKop: row.core_deposit_amount, status: row.item_status })),
    }
  })
}

/** Текст із рядків бланка, ще до збереження. На кілька авто — загальний текст по авто. */
export function formOrderViberText(form: ViberForm): string {
  const suppliers = [...NOTED_SUPPLIERS, ...(form.suppliers ?? [])]
  const groups = formCarGroups(form)
  if (groups.length > 1) return viberCarsText(groups, { fullyPaid: form.fullyPaid, discountKop: form.discountKop, suppliers })
  return viberText({ ...groups[0], fullyPaid: form.fullyPaid, discountKop: form.discountKop, suppliers })
}

/** Текст одного авто бланка (null — перше авто). */
export function formCarViberText(form: ViberForm, key: string | null): string {
  const group = formCarGroups(form).find(item => item.key === key)
  return viberText({ ...(group ?? { lines: [] }), suppliers: [...NOTED_SUPPLIERS, ...(form.suppliers ?? [])] })
}

/** Копіює текст у буфер (у вікні каси й у браузері). */
export async function copyViberText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}
