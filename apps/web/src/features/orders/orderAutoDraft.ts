import type { CreateOrderPayload, CustomerOrder } from './orderApi'
import { orderNumber } from './orderUx'
import { removeOrderFormDraft } from './orderFormDraft'
import { vehicleInfoWithCars, type OrderExtraCar } from './orderCars'
import { transferLookup, type OrderSearchMemory } from './orderSearchMemory'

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
    supplier_id: string; supplier_hint?: string; source_type?: string; item_type?: string; expected_date?: string
    car_key?: string; local_key?: string; id?: string }>
  extraCars?: OrderExtraCar[]
  activeCar?: string | null
  lookup?: OrderSearchMemory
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

// A retry must have the identical request body, including IDs. Use the random
// operation UUID as a namespace and reserve its final 4 digits for the line.
// Never claim the line's original id or the form's local_key on another order.
function draftLineId(operation:string, index:number) {
  const uuid = operation.slice(-36)
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(uuid)) throw Error('Перевірте номер операції чернетки.')
  if (index>=65535) throw Error('Забагато позицій у чернетці.')
  return uuid.slice(0,-4)+(index+1).toString(16).padStart(4,'0')
}

/** Чернетка з покинутого бланка; null — у бланку немає жодної позиції (тоді берегти нічого). */
export function abandonedFormPayload(form: AbandonedForm, operation?: string): CreateOrderPayload | null {
  const cars = form.extraCars ?? []
  const namespace = cars.length || form.lookup?.line || form.lookup?.replacing ? operation ?? crypto.randomUUID() : null
  const rows = form.items.filter(row => row.name.trim() || row.sku.trim())
  const items = rows.map((row,index) => {
    const qty = orderNumber(row.qty)
    const source = row.source_type ?? (row.product_id ? 'warehouse' : 'supplier')
    return {
      ...(namespace ? {id:draftLineId(namespace,index)} : {}),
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
    customer_id: form.customerId || null, source: 'mobile_draft',
    vehicle_info: vehicleInfoWithCars(vehicle, items.map((item,i)=>({id:item.id,car_key:rows[i].car_key})),cars),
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
  const task = (async () => {
    const operation_id=abandonedFormOperationId(backupKey)
    const payload=abandonedFormPayload(form,operation_id)
    if (!payload) { removeOrderFormDraft(backupKey); localStorage.removeItem(opKey(backupKey)); return null }
    const { data } = await create({ ...payload, operation_id })
    transferLookup(backupKey,data,form,payload.items)
    removeOrderFormDraft(backupKey)
    localStorage.removeItem(opKey(backupKey))
    onSaved?.(data)
    return data
  })().finally(() => inFlight.delete(backupKey))
  inFlight.set(backupKey, task)
  return task
}
