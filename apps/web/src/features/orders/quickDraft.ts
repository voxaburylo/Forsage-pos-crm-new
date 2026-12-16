import { readDraftContact } from './draftAge'
import { isDraftOrder } from './orderQueues'
import type { CustomerOrder } from './orderApi'

export const QUICK_DRAFT_MAX_LINES = 200
export const QUICK_DRAFT_MAX_LENGTH = 500
export type DraftContact = { name?:string; phone?:string }
export type DraftFields = { draft_list?:string[]; draft_checked?:number[]; draft_contact?:DraftContact }
type ContactSource = {
  status?:string; customer_id?:string|null; customer?:{ full_name?:string|null; phone?:string|null }|null; vehicle_info?:unknown
}
type NoteSource = { status:string; vehicle_info?:unknown }
type DraftCar = { vin?:string; make?:string; model?:string; year?:number; engine_volume?:string }

// Текст із записки не є карткою клієнта. Ні збіг номера, ні ім'я не дають права на чужу знижку чи борг.
export function orderContact(order?:ContactSource|null) {
  const linked=order?.customer
  const manual=!linked && !order?.customer_id ? (order?.vehicle_info as DraftFields|null)?.draft_contact ?? (order?.status && ['lead','quoted'].includes(order.status) ? readDraftContact(order.vehicle_info) : null) : null
  const name=linked?.full_name ?? manual?.name
  const phone=linked?.phone ?? manual?.phone
  return {name:typeof name==='string'?name.trim():'',phone:typeof phone==='string'?phone.trim():''}
}

export function unlinkedContact(customerId:string|null|undefined,name:string,phone:string):{draft_contact?:DraftContact} {
  if (customerId || !(name.trim() || phone.trim())) return {}
  return {draft_contact:{...(name.trim()?{name:name.trim()}:{}),...(phone.trim()?{phone:phone.trim()}:{})}}
}

// Older form backups can contain an empty manualContact alongside a filled draft_note.
export function draftFormContact(hint?:ContactSource|null, saved?:ReturnType<typeof orderContact>) {
  if (saved?.name || saved?.phone) return saved
  return hint?.customer_id || hint?.customer ? orderContact() : orderContact(hint)
}

// Ручний список зберігається з чернеткою в наявному JSON разом з VIN.
// Кожна позиція для ціни, броні та видачі з'являється тільки після вибору товару.
export function quickDraftVehicle(vin:string, lines:string[]) {
  const code=vin.trim().toUpperCase()
  return { ...(code ? {vin:code} : {}), draft_list:lines.map(s=>s.trim()).filter(Boolean) }
}

export function quickDraftList(order:NoteSource):string[]|null {
  return isDraftOrder(order) ? originalRequest(order) : null
}

// У виданому замовленні зберігаємо текст запиту для перегляду без створення ще однієї чернетки.
export function originalRequest(order:NoteSource):string[]|null {
  const list = (order.vehicle_info as DraftFields|null)?.draft_list
  if (!Array.isArray(list) || !list.every(line=>typeof line==='string')) return null
  return list
}

export function quickDraftChecked(order:NoteSource):number[] {
  const list=quickDraftList(order)
  const checked=(order.vehicle_info as DraftFields|null)?.draft_checked
  if (!list || !Array.isArray(checked)) return []
  return [...new Set(checked.filter(i=>Number.isInteger(i) && i>=0 && i<list.length))]
}

export function draftCar<T extends DraftCar>(info:T|null|undefined) {
  if (!info) return null
  const clean:T & DraftFields={...info}
  delete clean.draft_list
  delete clean.draft_checked
  delete clean.draft_contact
  return Object.keys(clean).length ? clean : null
}

export function withDraftList<T extends DraftCar>(info:T|null, hint:NoteSource|null, keep:boolean, customerId?:string|null,
  savedContact=draftFormContact(hint ?? {vehicle_info:info}), sourceLines?:string[]|null) {
  const vehicle=draftCar(info)
  const contact=unlinkedContact(customerId,savedContact.name,savedContact.phone)
  const car=contact.draft_contact ? {...vehicle,...contact} : vehicle
  const list=keep && hint ? quickDraftList(hint) : null
  if (!list || !hint) return sourceLines?.length ? {...car,draft_list:sourceLines} : car
  const checked=quickDraftChecked(hint)
  return {...car,draft_list:list,...(checked.length ? {draft_checked:checked} : {})}
}

export function draftPreview(order:NoteSource) {
  const list=quickDraftList(order)
  if (list===null) return null
  return list.slice(0,3).join(' · ') + (list.length>3 ? ' · +'+(list.length-3) : '')
}

// VIN, занотований до вибору клієнта, має перевагу над єдиним авто в гаражі.
export function quickDraftVin(hint:NoteSource|null,current:string|null|undefined,oldClient:string,nextClient:string) {
  if (!hint || (oldClient && oldClient!==nextClient)) return ''
  if (quickDraftList(hint)===null && !(isDraftOrder(hint) && readDraftContact(hint.vehicle_info))) return ''
  return current?.trim().toUpperCase() ?? ''
}

type DraftCopy = {
  items:unknown[]; draftHint:CustomerOrder|null; customerId:string; selectedVehicle:unknown; loadedVehicleInfo:DraftCar|null
  comment:string; isUrgent:boolean; extraCars?:unknown[]; showAddVehicle:boolean; showAddCustomer:boolean
  newCustName:string; newCustPhone:string; newVehBrand:string; newVehModel:string; newVehYear:string; newVehVin:string
}

// Простий перегляд зберігає локальну копію бланка. Після редагування олівцем
// така копія не повинна приховувати оновлений список. Введені товари не чіпаємо.
export function viewedQuickDraft(form:DraftCopy|null,id?:string):CustomerOrder|null {
  const note=form?.draftHint
  if (!form || !note || note.id!==id || quickDraftList(note)===null || form.items.length || note.items.length ||
      form.selectedVehicle || form.extraCars?.length || form.showAddVehicle || form.showAddCustomer ||
      form.newCustName || form.newCustPhone || form.newVehBrand || form.newVehModel || form.newVehYear || form.newVehVin ||
      form.isUrgent || form.comment!==(note.comment ?? '') ||
      form.customerId!==(note.customer_id ?? note.customer?.id ?? '') ||
      JSON.stringify(form.loadedVehicleInfo)!==JSON.stringify(draftCar(note.vehicle_info))) return null
  return note
}
