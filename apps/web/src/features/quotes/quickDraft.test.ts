import { describe, expect, it } from 'vitest'
import { draftConvertPath, isQuickDraft, readDraftContact } from '@/features/orders/draftAge'
import { draftFields, quickDraftPayload } from './quickDraft'

const blank = draftFields()
const empty = { customer_id: null, customer: null, vehicle_info: null, comment: null, items: [] }

describe('quick draft storage', () => {
  it.each([{}, { vin: 'TEST' }, { name: 'Андрій' }, { phone: '+38 (067) 123-45-67' }])('opens a partial or empty note %j', patch => {
    const fields = { ...blank, ...patch }
    const payload = quickDraftPayload(fields)
    expect(payload.items).toEqual([])
    expect(payload.customer_id).toBeNull()
    expect(draftFields({ ...empty, vehicle_info: payload.vehicle_info })).toEqual(fields)
    expect(isQuickDraft(payload)).toBe(true)
    expect(draftConvertPath({ id: 'a', ...payload })).toBe('/orders/new?draftId=a')
  })

  it('stores a trimmed unlinked contact without charging or auto-selecting a customer', () => {
    const payload = quickDraftPayload({
      ...blank, name: ' Іван ', phone: ' 067 123 45 67 ', vin: ' test ', parts: ' Свічки  \r\n\n Фільтр ', comment: ' Терміново ',
    })
    expect(payload.customer_id).toBeNull()
    expect(payload.vehicle_info).toEqual({ vin: 'TEST', draft_note: { name: 'Іван', phone: '067 123 45 67' } })
    expect(payload.comment).toBe('Терміново')
    expect(payload.items.map(line => line.name)).toEqual(['Свічки', 'Фільтр'])
    for (const line of payload.items) expect(line).toMatchObject({ source_type: 'supplier', qty: 1, is_draft_note: true, sell_price: 0, buy_price: 0 })
    // SQLite does not return the line flag. The marker on the order survives.
    expect(isQuickDraft({ ...payload, items: payload.items.map(line => ({ ...line, is_draft_note: undefined })) })).toBe(true)
  })

  it('keeps only the selected customer ID and never silently unlinks a missing cached card', () => {
    const fields = draftFields({ ...empty, customer_id: 'a', customer: { id: 'a', full_name: 'Іван', phone: '067' } })
    expect(fields).toMatchObject({ customerId: 'a', name: 'Іван', phone: '067' })
    expect(quickDraftPayload(fields)).toMatchObject({ customer_id: 'a', vehicle_info: { draft_note: {} } })
    expect(quickDraftPayload(draftFields({ ...empty, customer_id: 'a' })).customer_id).toBe('a')
  })

  it('preserves unchanged line IDs, never reuses them for different parts and rejects excessively long parts', () => {
    const existing = [{ id: '1', name: 'A' }, { id: '2', name: 'A' }, { id: '3', name: 'B' }]
    expect(quickDraftPayload({ ...blank, parts: 'A\nA\nB\nC' }, existing).items.map(line => line.id)).toEqual(['1', '2', '3', undefined])
    expect(quickDraftPayload({ ...blank, parts: 'A\nB' }, existing).items.map(line => line.id)).toEqual(['1', '3'])
    expect(quickDraftPayload({ ...blank, parts: 'A\nC\nB' }, existing).items.map(line => line.id)).toEqual(['1', undefined, undefined])
    expect(() => quickDraftPayload({ ...blank, parts: 'A'.repeat(501) })).toThrow('500')
  })

  it('distinguishes legacy notes, ordinary drafts and records with important order data', () => {
    expect(readDraftContact({ draft_note: [] })).toBeNull()
    expect(readDraftContact({ draft_note: { phone: 12, name: ' ' } })).toEqual({})
    expect(isQuickDraft({ items: [{ is_draft_note: true }] })).toBe(true)
    const ordinary = { source: 'mobile_draft', status: 'lead', items: [{ qty: 1 }] }
    expect(isQuickDraft(ordinary)).toBe(false)
    const marked = { ...ordinary, vehicle_info: { draft_note: {} } }
    for (const change of [{ status: 'ready' }, { sale_id: 's' }, { total_paid: 1 }, { prepayment: 1 }, { total_amount: 1 }]) {
      expect(isQuickDraft({ ...marked, ...change })).toBe(false)
    }
    for (const line of [{ qty: 2 }, { item_status: 'arrived' }, { source_type: 'warehouse' }, { sell_price: 1 }, { product_id: 'x' }, { sku: 'abc' }, { variants: [{}] }]) {
      expect(isQuickDraft({ ...marked, items: [line] })).toBe(false)
    }
    expect(isQuickDraft({ ...marked, vehicle_info: { ...marked.vehicle_info, model: 'Golf' } })).toBe(false)
  })
})
