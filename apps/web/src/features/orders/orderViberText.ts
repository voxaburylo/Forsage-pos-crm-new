import type { CustomerOrder } from './orderApi'
import { skuKey } from './orderClipboard'
import { orderDiscount, orderDue, orderLineAmounts } from './orderMoney'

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

export function viberText(input: ViberInput): string {
  const out: string[] = []
  if (input.vin?.trim()) out.push('VIN: ' + input.vin.trim().toUpperCase())
  if (input.car?.trim()) out.push(input.car.trim())
  let totalKop = 0
  for (const line of input.lines) {
    if (!line.name.trim() || line.status === 'canceled' || line.status === 'returned') continue
    const qty = Number(line.qty) > 0 ? Number(line.qty) : 1
    const amounts = orderLineAmounts(Math.round(line.unitHrn * 100), qty, line.coreKop)
    const sum = amounts.goods / 100
    totalKop += amounts.total
    const name = nameForClient(line.name, line.sku, input.suppliers ?? NOTED_SUPPLIERS)
    out.push(qty === 1 ? `${name} — ${viberMoney(sum)}` : `${name} — ${qty} шт × ${viberMoney(line.unitHrn)} = ${viberMoney(sum)}`)
    if (amounts.deposit) out.push('Застава — ' + viberMoney(amounts.deposit / 100))
  }
  const discount = Math.min(input.discountKop ?? 0, totalKop)
  if (discount > 0) out.push('Знижка — ' + viberMoney(discount / 100))
  out.push('Сума: ' + viberMoney((totalKop - discount) / 100))
  if (input.fullyPaid) out.push('Оплачено')
  return out.join('\n')
}

export function carText(vehicle: { make?: string | null; model?: string | null; year?: number | string | null } | null | undefined): string {
  return vehicle ? [vehicle.make, vehicle.model, vehicle.year].filter(part => part !== null && part !== undefined && String(part).trim()).join(' ') : ''
}

/** Текст збереженого замовлення. */
export function orderViberText(order: CustomerOrder): string {
  const paid = order.total_amount > 0 && orderDue(order) === 0 // 07.12.2026: зі знижкою (orderMoney.ts)
  return viberText({
    vin: order.vehicle_info?.vin ?? null,
    car: carText(order.vehicle_info),
    lines: order.items.filter(item => !item.is_draft_note)
      .map(item => ({ name: item.name, sku: item.sku, qty: item.qty, unitHrn: item.sell_price / 100, coreKop: item.core_deposit_amount, status: item.item_status })),
    fullyPaid: paid, discountKop: orderDiscount(order),
  })
}

/** Текст із рядків бланка, ще до збереження (ціни в рядках — гривні рядком, «365» чи «365,50»). */
export function formOrderViberText(form: {
  items: ReadonlyArray<{ name: string; sku?: string; qty: string; sell_price: string; core_deposit_amount?: number; item_status?: string }>
  discountKop?: number
  selectedVehicle: { vin?: string | null; brand?: string | null; model?: string | null; year?: number | null } | null
  loadedVehicleInfo: { vin?: string; make?: string; model?: string; year?: number } | null
  fullyPaid?: boolean
  suppliers?: readonly string[]
}): string {
  const number = (value: string) => { const parsed = Number(String(value ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(parsed) ? parsed : 0 }
  const vehicle = form.selectedVehicle
    ? { vin: form.selectedVehicle.vin, make: form.selectedVehicle.brand, model: form.selectedVehicle.model, year: form.selectedVehicle.year }
    : form.loadedVehicleInfo
  return viberText({
    vin: vehicle?.vin ?? null,
    car: carText(vehicle),
    lines: form.items.map(row => ({ name: row.name, sku: row.sku, qty: number(row.qty) || 1, unitHrn: number(row.sell_price), coreKop: row.core_deposit_amount, status: row.item_status })),
    fullyPaid: form.fullyPaid, discountKop: form.discountKop,
    suppliers: [...NOTED_SUPPLIERS, ...(form.suppliers ?? [])],
  })
}

/** Копіює текст у буфер (у вікні каси й у браузері). */
export async function copyViberText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}
