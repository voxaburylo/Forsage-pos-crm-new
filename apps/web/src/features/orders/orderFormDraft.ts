export function readOrderFormDraft<T>(key: string, storage?: Pick<Storage, 'getItem'>): T | null {
  try {
    const raw = storage ? storage.getItem(key) : localStorage.getItem(key) ?? sessionStorage.getItem(key)
    if (raw === null) return null
    const entry = JSON.parse(raw)
    if (entry?.version !== 1 || !entry.data || !Array.isArray(entry.data.items)) throw Error()
    if (!entry.data.items.every((row: unknown) => !!row && typeof row === 'object'
      && ['name', 'sku', 'qty', 'sell_price', 'supplier_id'].every((field) => typeof (row as Record<string, unknown>)[field] === 'string'))) throw Error()
    for (const field of ['customerId','comment','newCustName','newCustPhone','newVehBrand','newVehModel','newVehYear','newVehVin','loadedOrderVersion']) {
      if (entry.data[field] !== undefined && typeof entry.data[field] !== 'string') throw Error()
    }
    for (const field of ['isUrgent','showAddCustomer','showAddVehicle']) {
      if (entry.data[field] !== undefined && typeof entry.data[field] !== 'boolean') throw Error()
    }
    if (entry.data.step !== undefined && ![1,2,3,4].includes(entry.data.step)) throw Error()
    if (entry.data.totalPaid !== undefined && (!Number.isFinite(entry.data.totalPaid) || entry.data.totalPaid < 0)) throw Error()
    const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
    if (entry.data.vehicles !== undefined && (!Array.isArray(entry.data.vehicles) || !entry.data.vehicles.every((vehicle: unknown) => record(vehicle) && typeof vehicle.id === 'string'))) throw Error()
    for (const field of ['selectedCustomer','selectedVehicle','loadedVehicleInfo','draftHint']) {
      if (entry.data[field] != null && !record(entry.data[field])) throw Error()
    }
    if (entry.data.draftHint && !Array.isArray(entry.data.draftHint.items)) throw Error()
    const lines = entry.data.sourceLines
    if (lines != null && (!Array.isArray(lines) || !lines.every(line=>typeof line==='string'))) throw Error()
    const contact = entry.data.manualContact
    if (contact !== undefined && (!record(contact) || typeof contact.name !== 'string' || typeof contact.phone !== 'string')) throw Error()
    if (!storage && localStorage.getItem(key) === null) localStorage.setItem(key, raw)
    return entry.data as T
  } catch { throw new Error('Не вдалося прочитати збережену форму замовлення. Дані не видалено й не перезаписано; потрібна перевірка локального сховища.') }
}

export function writeOrderFormDraft<T>(key: string, data: T, storage?: Pick<Storage, 'setItem'>): boolean {
  try { (storage ?? localStorage).setItem(key, JSON.stringify({ version: 1, saved_at: Date.now(), data })); return true }
  catch { return false }
}

/**
 * 05.12.2026 (пакет 170, власник: «відкриваю замовлення, а артикул чи назва вже заповнені»): коли бланк нового
 * замовлення покинули без збереження, програма тримала його копію на пристрої й мовчки відкривала наступне «Нове
 * замовлення» з тими ж рядками. Тепер над таким бланком стоїть плашка з часом копії (тут — коли її записано;
 * у старих копіях часу немає — null) і кнопкою «Почати нове».
 */
export function readOrderFormDraftSavedAt(key: string, storage?: Pick<Storage, 'getItem'>): number | null {
  try {
    const raw = storage ? storage.getItem(key) : localStorage.getItem(key)
    const savedAt = raw ? Number(JSON.parse(raw)?.saved_at) : NaN
    return Number.isFinite(savedAt) && savedAt > 0 ? savedAt : null
  } catch { return null }
}

export function removeOrderFormDraft(key: string): void {
  // Remove the legacy copy first; if removal fails, retain the durable copy and pending marker.
  sessionStorage.removeItem(key)
  localStorage.removeItem(key)
}

/**
 * 03.12.2026 (власник: «прибрати зайві кнопки»): чи є в бланку що відкидати — позиція, клієнт, авто, коментар
 * або дані нового клієнта/авто. На порожньому бланку посилання «Відкинути незбережені правки» не показуємо.
 */
export function orderFormHasInput(form: {
  items?: ReadonlyArray<{ name?: string; sku?: string }>
  customerId?: string | null
  selectedVehicle?: unknown
  draftHint?: unknown
  comment?: string
  newCustName?: string; newCustPhone?: string
  newVehBrand?: string; newVehModel?: string; newVehVin?: string
}): boolean {
  const filled = (value: unknown) => typeof value === 'string' && value.trim().length > 0
  return Boolean(form.items?.some(item => filled(item.name) || filled(item.sku)))
    || Boolean(form.customerId) || Boolean(form.selectedVehicle) || Boolean(form.draftHint) || filled(form.comment)
    || [form.newCustName, form.newCustPhone, form.newVehBrand, form.newVehModel, form.newVehVin].some(filled)
}
