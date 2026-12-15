import type { CreateOrderPayload, CustomerOrder } from './orderApi'
import { orderNumber } from './orderUx'
import { removeOrderFormDraft } from './orderFormDraft'
import { vehicleInfoWithCars } from './orderCars'

/**
 * 05.12.2026, власник: «натискаю плюс — відкривається старе з пропозицією створити нове або перейти до старого, так
 * не треба. Нові незбережені чи кинуті замовлення — просто як чернетка: накидали від руки “шарова, наконечник, стійка
 * стаба ліва, пильовик”, закрили — і воно висить чернеткою, можна взяти підказкою для справжнього замовлення».
 *
 * Покинутий бланк НОВОГО замовлення записується штатним шляхом як чернетка (не бронює товар, «Замовлення → Чернетки»),
 * а «+» завжди відкриває чистий бланк. Номер операції сталий для бланка: повторна спроба (вихід із бланка й наступне
 * відкриття) не створює другу чернетку — каса впізнає той самий номер.
 */
export interface AbandonedForm {
  items: ReadonlyArray<{ name: string; sku: string; qty: string; sell_price: string; buy_price?: string; product_id?: string | null
    supplier_id: string; supplier_hint?: string; source_type?: string; item_type?: string; expected_date?: string }>
  customerId?: string
  selectedVehicle?: { brand?: string; model?: string; year?: number | null; vin?: string | null } | null
  loadedVehicleInfo?: { make?: string; model?: string; year?: number; vin?: string } | null
  comment?: string
  isUrgent?: boolean
}

const money = (value: string | undefined) => {
  const number = orderNumber(value ?? '0')
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : 0
}

/** Чернетка з покинутого бланка; null — у бланку немає жодної позиції (тоді берегти нічого). */
export function abandonedFormPayload(form: AbandonedForm): CreateOrderPayload | null {
  const items = form.items.filter(row => row.name.trim() || row.sku.trim()).map(row => {
    const qty = orderNumber(row.qty)
    const source = row.source_type ?? (row.product_id ? 'warehouse' : 'supplier')
    return {
      name: row.name.trim() || row.sku.trim(), sku: row.sku.trim() || null, product_id: row.product_id || null,
      qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
      sell_price: money(row.sell_price), buy_price: money(row.buy_price),
      supplier_id: source === 'supplier' ? row.supplier_id || null : null,
      source_type: source as 'warehouse' | 'supplier', item_type: (row.item_type ?? 'product') as 'product',
      expected_date: source === 'supplier' && row.expected_date ? row.expected_date : null,
    }
  })
  if (!items.length) return null
  const vehicle = form.selectedVehicle
    ? { make: form.selectedVehicle.brand, model: form.selectedVehicle.model, year: form.selectedVehicle.year ?? undefined, vin: form.selectedVehicle.vin ?? undefined }
    : form.loadedVehicleInfo ?? null
  return {
    // 10.12.2026: чернетка — підказка без розподілу по авто (orderCars.ts): номери позицій тут не передаємо, щоб
    // справжнє замовлення з того самого бланка потім не натрапило на «рядок належить іншому замовленню».
    customer_id: form.customerId || null, source: 'mobile_draft', vehicle_info: vehicleInfoWithCars(vehicle, [], []),
    comment: [form.isUrgent ? '[ТЕРМІНОВО]' : '', (form.comment ?? '').trim()].filter(Boolean).join(' ') || null,
    items,
  } as CreateOrderPayload
}

const opKey = (backupKey: string) => backupKey + ':auto-draft'

export function abandonedFormOperationId(backupKey: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): string {
  const existing = storage.getItem(opKey(backupKey))
  if (existing && /^[a-zA-Z0-9-]{16,80}$/.test(existing)) return existing
  const id = 'auto-draft-' + crypto.randomUUID()
  storage.setItem(opKey(backupKey), id)
  return id
}

const inFlight = new Map<string, Promise<CustomerOrder | null>>()

/**
 * Записати покинутий бланк чернеткою й прибрати його копію з пристрою. Не вдалося — копія лишається (нічого не губимо),
 * і бланк відкриється з нею, як раніше. Дві спроби для того самого бланка одночасно — одна.
 */
export function saveAbandonedForm(backupKey: string, form: AbandonedForm,
  create: (payload: CreateOrderPayload) => Promise<{ data: CustomerOrder }>, onSaved?: (order: CustomerOrder) => void): Promise<CustomerOrder | null> {
  const running = inFlight.get(backupKey)
  if (running) return running
  // Preserve the original form locally until the selected supplier has an ID.
  if (form.items.some(row => row.source_type === 'supplier' && row.supplier_hint && !row.supplier_id))
    return Promise.reject(Error('Постачальника ще не прив’язано. Бланк залишено на пристрої.'))
  const payload = abandonedFormPayload(form)
  const task = (async () => {
    if (!payload) { removeOrderFormDraft(backupKey); localStorage.removeItem(opKey(backupKey)); return null }
    const { data } = await create({ ...payload, operation_id: abandonedFormOperationId(backupKey) })
    removeOrderFormDraft(backupKey)
    localStorage.removeItem(opKey(backupKey))
    onSaved?.(data)
    return data
  })().finally(() => inFlight.delete(backupKey))
  inFlight.set(backupKey, task)
  return task
}
