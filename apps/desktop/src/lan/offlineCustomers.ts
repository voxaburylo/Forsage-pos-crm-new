import { createHash, randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../db/localDatabase'
import type { LanSession } from './localNetwork'
import type { LocalPosRepository } from '../repositories/posRepository'
import { customerPhoneKey, validateCustomerChanges } from '../repositories/pos/customerValidation'
import { customerWritePayload } from '../security/customerWritePolicy'

export const ACCEPT_CUSTOMER = 'desktop:orders:accept-customer'
export type PendingCustomer = { id: string; input: Record<string, any>; created_at: string; error?: string; serverId?: string }

export function customerDraft(input: Record<string, any>, actor: LanSession): PendingCustomer {
  if (!['owner', 'admin', 'manager'].includes(actor.role)) throw new Error('Недостатньо прав')
  if (!input?.phone || !customerPhoneKey(input.phone)) throw new Error('Вкажіть номер телефону')
  validateCustomerChanges(input)
  if (input.bonus_balance || input.debt_balance || input.deposit_balance || input.card_barcode) {
    throw new Error('Картку зі штрихкодом і фінансові операції підтверджує головний ПК')
  }
  const fields = ['phone', 'full_name', 'email', 'birth_date', 'notes', 'tags', 'discount_pct', 'loyalty_mode', 'client_status', 'price_tier_id', 'vehicle']
  const body = Object.fromEntries(fields.filter(key => input[key] !== undefined).map(key => [key, input[key]]))
  return { id: randomUUID(), input: body, created_at: new Date().toISOString() }
}

export function localCustomer(row: PendingCustomer) {
  return { ...row.input, id: row.serverId || row.id, created_at: row.created_at, updated_at: row.created_at,
    tags: row.input.tags ?? [], debt_balance: 0, deposit_balance: 0, bonus_balance: 0,
    primary_vin: row.input.vehicle?.vin ?? null, offline_pending: !row.serverId }
}

// Receipt and normal customer writes share one transaction, including vehicle and outbox.
export function acceptCustomer(db: LocalDatabase, pos: LocalPosRepository, actor: LanSession, row: PendingCustomer) {
  if (!/^[a-f0-9-]{36}$/i.test(row?.id)) throw new Error('Невідомий номер операції клієнта')
  const { input } = customerDraft(row.input, actor)
  const key = 'lan-customer-receipt:v1:' + actor.tenant_id + ':' + actor.id + ':' + row.id
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  return db.transaction(() => {
    const prior = db.prepare('SELECT value_json FROM app_meta WHERE key=?').get(key) as { value_json: string } | undefined
    if (prior) {
      const receipt = JSON.parse(prior.value_json)
      if (hash !== receipt.hash) throw new Error('Повтор створення клієнта містить інші дані')
      return { id: receipt.id }
    }
    const existing = db.prepare('SELECT id, full_name FROM customers WHERE tenant_id=? AND deleted_at IS NULL AND forsage_phone(phone)=?')
      .get(actor.tenant_id, customerPhoneKey(input.phone)) as { id: string; full_name: string | null } | undefined
    if (existing && existing.full_name && input.full_name && existing.full_name.trim().toLowerCase() !== String(input.full_name).trim().toLowerCase()) {
      throw new Error('Телефон уже належить іншому імені. Перевірте картку на головному ПК.')
    }
    // A regular online create may have succeeded immediately before its response was lost.
    // Phone lookup already reuses the card. Avoid adding its VIN-less vehicle a second time.
    if (existing && input.vehicle && !input.vehicle.vin) {
      const vehicle = input.vehicle
      const alreadySaved = pos.listCustomerVehicles(existing.id, actor.tenant_id).some(v =>
        String(v.brand ?? '').trim() === String(vehicle.brand ?? '').trim() &&
        String(v.model ?? '').trim() === String(vehicle.model ?? '').trim() &&
        (v.year ?? null) === (vehicle.year ?? null) && (v.notes ?? null) === (vehicle.notes ?? null) && !v.vin)
      if (alreadySaved) delete input.vehicle
    }
    const result = pos.saveCustomer(customerWritePayload({ ...input, tenant_id: actor.tenant_id }, actor))
    const id = result.data.id
    db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)').run(key, JSON.stringify({ hash, id }), new Date().toISOString())
    return { id }
  })
}
