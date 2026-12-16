import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { decodeVinLocal } from '../orders/vinDecode'
import { Car, Copy, CreditCard, Phone, Tag } from 'lucide-react'
import { Input } from '@/components/ui'
import { TAGS } from '@/types/customer'
import { cleanCustomerVin, customerPhoneInput } from './customerEntry'
import './customerCard.css'

type Change = (value: string) => void
type ContactsProps = {
  phone: string; name: string; status: string; onPhone: Change; onName: Change; onStatus?: Change
  copy?: () => void; call?: boolean; recent?: ReactNode; autoFocus?: boolean
}

function focusNext(event: KeyboardEvent<HTMLInputElement>, next: string) {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
  const target = event.currentTarget.form?.querySelector<HTMLInputElement>('[data-customer-field="' + next + '"]')
  if (!target || target.matches(':disabled')) return
  event.preventDefault()
  event.stopPropagation()
  if (target.closest('[hidden]')) event.currentTarget.form?.querySelector<HTMLButtonElement>('[data-add-car]')?.focus()
  else target.focus()
}

export function CustomerContacts({ phone, name, status, onPhone, onName, onStatus, copy, call, recent, autoFocus }: ContactsProps) {
  const id = useId()
  return <section className="cc-panel cc-contacts">
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-gray-700">Телефон *</label>
      <div className="flex gap-1.5">
        <input id={id} type="tel" inputMode="tel" autoComplete="off" enterKeyHint="next" required autoFocus={autoFocus}
          data-customer-field="phone" value={phone} onChange={e => onPhone(e.target.value)}
          onPaste={e => {
            const value = e.clipboardData.getData('text')
            if (value && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === phone.length) {
              e.preventDefault()
              onPhone(customerPhoneInput(value))
            }
          }}
          onKeyDown={e => focusNext(e, 'name')} placeholder="067 123 45 67"
          className="w-full min-w-0 flex-1 rounded-lg border border-gray-200 px-2.5 text-base font-semibold tabular-nums" />
        {copy && <button type="button" title="Копіювати телефон" aria-label="Копіювати телефон" onClick={copy} className="grid w-10 shrink-0 place-items-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50"><Copy size={16}/></button>}
        {call && phone.trim() && <a href={'tel:' + phone.replace(/[^+0-9]/g, '')} aria-label="Зателефонувати" title="Зателефонувати" className="grid w-10 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100"><Phone size={17}/></a>}
      </div>
      {recent}
    </div>
    <Input id={id + '-name'} label="Ім'я" data-customer-field="name" autoComplete="off" enterKeyHint="next"
      value={name} onChange={e => onName(e.target.value)} onKeyDown={e => focusNext(e, 'brand')} placeholder="Ім’я та прізвище" />
    {onStatus && <label className="block text-sm font-medium text-gray-700">Статус клієнта
      <select value={status} onChange={e => onStatus(e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-200 px-2 font-normal">
        <option value="client">Звичайний клієнт</option><option value="sto">СТО</option>
      </select>
    </label>}
  </section>
}

type VehicleFieldsProps = {
  brand: string; model: string; year: string; vin: string; notes?: string; editing?: boolean
  onBrand: Change; onModel: Change; onYear: Change; onVin: Change; onNotes?: Change
}
export function CustomerCarInputs(p: VehicleFieldsProps) {
  const id = useId()
  // Respond only to typing. Opening an existing garage record must not dirty it or send a VIN.
  const previous = useRef({ vin: '', brand: '', model: '' })
  function enterVin(input: string) {
    const vin = cleanCustomerVin(input)
    const decoded = decodeVinLocal(vin)
    const auto = previous.current.vin === p.vin ? previous.current : null
    const brand = !p.brand.trim() || p.brand === auto?.brand
    const model = !p.model.trim() || p.model === auto?.model
    const compatible = brand || p.brand.trim().toLowerCase() === decoded.make?.toLowerCase()
    const next = { vin, brand: brand ? decoded.make ?? '' : '', model: model && compatible ? decoded.model ?? '' : '' }
    previous.current = next
    p.onVin(vin)
    if (brand && p.brand !== next.brand) p.onBrand(next.brand)
    if (model && p.model !== next.model) p.onModel(next.model)
  }
  return <div className="cc-car">
    <Input id={id + '-brand'} label={p.editing ? 'Марка *' : 'Марка'} value={p.brand} onChange={e => p.onBrand(e.target.value)}
      placeholder="Skoda" data-customer-field="brand" enterKeyHint="next" onKeyDown={e => focusNext(e, 'model')}/>
    <Input id={id + '-model'} label={p.editing ? 'Модель *' : 'Модель'} value={p.model} onChange={e => p.onModel(e.target.value)}
      placeholder="Octavia" data-customer-field="model" enterKeyHint="next" onKeyDown={e => focusNext(e, 'year')}/>
    <Input id={id + '-year'} label="Рік" value={p.year} onChange={e => p.onYear(e.target.value)} placeholder="2015"
      inputMode="numeric" data-customer-field="year" enterKeyHint="next" onKeyDown={e => focusNext(e, 'vin')}/>
    <Input id={id + '-vin'} label="VIN" value={p.vin} onChange={e => enterVin(e.target.value)}
      placeholder="17 символів" className="font-mono tracking-wide" data-customer-field="vin" enterKeyHint="next" onKeyDown={e => focusNext(e, p.onNotes ? 'car-notes' : 'barcode')} autoComplete="off" spellCheck={false}
      autoCapitalize="characters" error={p.vin.length > 17 ? 'VIN довший за 17 символів' : undefined} />
    {p.onNotes && <Input id={id + '-car-notes'} label="Примітка до автомобіля" data-customer-field="car-notes" value={p.notes ?? ''} onChange={e => p.onNotes?.(e.target.value)} placeholder="Двигун, комплектація…"/>}
  </div>
}

export function CustomerColumns({ garage, pricing, count, addCar, cardTitle, cardDirty }: {
  garage: ReactNode; pricing: ReactNode; count?: number; addCar?: () => void; cardTitle?: string; cardDirty?: boolean
}) {
  return <div className="cc-columns">
    <section className="cc-panel">
      <div className="flex items-center justify-between gap-2">
        <h3 className="cc-section"><Car size={18}/>{count == null ? 'Автомобіль клієнта' : 'Автомобілі (' + count + ')'}</h3>
        {addCar && <button type="button" data-add-car className="min-h-10 rounded-lg px-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
          onClick={addCar}>+ Авто</button>}
      </div>
      {garage}
    </section>
    {cardTitle ? <details className="cc-panel" data-customer-pricing onInvalidCapture={event => { event.currentTarget.open = true }}>
      <summary className="cursor-pointer break-words py-2 text-sm font-semibold text-slate-800"
        onClick={event => { if (cardDirty && event.currentTarget.parentElement?.hasAttribute('open')) event.preventDefault() }}>
        {cardTitle}{cardDirty && <span className="ml-2 text-amber-800">Не збережено</span>}
      </summary>
      <div className="mt-2 space-y-3">{pricing}</div>
    </details> : <section className="cc-panel">
      <h3 className="cc-section"><CreditCard size={18}/>Картка та знижки</h3>
      <div className="space-y-3">{pricing}</div>
    </section>}
  </div>
}

type ExtrasProps = {
  tags: string[]; onTags: (tags: string[]) => void; email: string; onEmail: Change
  birthday?: string; onBirthday?: Change; notes: string; onNotes: Change; children?: ReactNode; compact?: boolean
}

export function CustomerExtras(p: ExtrasProps) {
  const id = useId()
  const fields = <>
    <div className="cc-details">
      <div className="space-y-3">
        <div className={p.onBirthday ? 'cc-pair' : ''}>
          <Input id={id + '-email'} label="Email" type="email" value={p.email} autoComplete="off" placeholder="client@example.com" onChange={e => p.onEmail(e.target.value)}/>
          {p.onBirthday && <Input id={id + '-date'} label="Дата народження" type="date" value={p.birthday ?? ''} onChange={e => p.onBirthday?.(e.target.value)}/>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Теги">
          <span className="mr-1 text-sm font-medium text-gray-700">Теги</span>
          {Array.from(new Set([...TAGS, ...p.tags])).map(tag => {
            const selected = p.tags.includes(tag)
            return <button key={tag} type="button" aria-pressed={selected}
              onClick={() => p.onTags(selected ? p.tags.filter(t => t !== tag) : [...p.tags, tag])}
              className={'max-w-full rounded-full border px-3 py-1.5 text-xs font-medium break-words ' + (selected ? 'border-yellow-400 bg-yellow-100 text-yellow-900' : 'border-gray-200 text-gray-600 hover:bg-gray-50')}>{tag}</button>
          })}
        </div>
      </div>
      <label className="block text-sm font-medium text-gray-700">Примітки про клієнта
        <textarea value={p.notes} onChange={e => p.onNotes(e.target.value)} rows={3} placeholder="Домовленості та побажання…"
          className="mt-1 block w-full resize-y rounded-lg border border-gray-200 px-3 py-2 font-normal"/>
      </label>
    </div>
    {p.children}
  </>
  if (p.compact) return <details className="cc-panel" data-customer-extras
    onInvalidCapture={event => { event.currentTarget.open = true }}>
    <summary className="cursor-pointer text-sm font-semibold text-slate-800">
      Примітки, теги й додаткові дані
      {p.tags.length > 0 && <span className="ml-2 break-words font-normal text-slate-600">{p.tags.join(' · ')}</span>}
      {p.notes && <span className="mt-1 block break-words font-normal text-slate-800">{p.notes}</span>}
    </summary>
    <div className="mt-3">{fields}</div>
  </details>
  return <section className="cc-panel">
    <h3 className="cc-section"><Tag size={16}/>Додаткові дані</h3>
    {fields}
  </section>
}
