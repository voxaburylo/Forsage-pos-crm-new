import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orderPhonePattern, orderVehicleSchema } from './customerOrderVehicle.js'
import { listCustomerOrders } from './customerOrdersList.js'

const requests = vi.hoisted(() => [] as URL[])
vi.mock('../middleware/errorHandler.js', () => ({ AppError: Error }))
vi.mock('../db/supabase.js', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { db: createClient('https://database.invalid', 'test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url: any) => {
      requests.push(new URL(String(url)))
      return new Response('[]', { headers: { 'content-type': 'application/json' } })
    } },
  }) }
})

async function searchFor(search: string) {
  const req = { user: { tenant_id: 'shop' }, query: { search, status: 'lead,quoted', per_page: '5', offset: '10' } }
  const next = vi.fn()
  await listCustomerOrders(req as any, { json: vi.fn() } as any, next)
  expect(next).not.toHaveBeenCalled()
  const query = requests.find(url => url.pathname.endsWith('/customer_orders'))!.searchParams
  expect(query.get('tenant_id')).toBe('eq.shop')
  expect(query.get('deleted_at')).toBe('is.null')
  expect(query.get('status')).toBe('in.(lead,quoted)')
  expect(query.get('offset')).toBe('10')
  expect(query.get('limit')).toBe('6')
  return query.get('or')!
}

describe('draft contacts in customer orders', () => {
  beforeEach(() => { requests.length = 0 })

  it('looks up the pickup cell in the tenant-scoped paginated order query',async()=>{
    expect(await searchFor('К-17')).toContain('pickup_cell.ilike."%К-17%"')
  })

  it('keeps the note and VIN including a linked customer with no extra contact', () => {
    for (const draft_note of [{}, { name: 'Гнатюк Ірина', phone: '+38 (093) 123-77-66' }]) {
      const info = { vin: 'VF1BR2', draft_note }
      expect(orderVehicleSchema.parse(info)).toEqual(info)
    }
    expect(orderVehicleSchema.safeParse({ draft_note: { name: 'a'.repeat(301) } }).success).toBe(false)
    expect(orderVehicleSchema.safeParse({ draft_note: { phone: '1'.repeat(65) } }).success).toBe(false)
  })

  it('filters the paginated request by contact words and VIN on lead and quoted orders', async () => {
    const filter = await searchFor('Ірина VF1BR2')
    expect(filter).toContain('and(status.in.(lead,quoted),customer_id.is.null,or(')
    expect(filter).toContain('vehicle_info->draft_note->>name.ilike."%Ірина%"')
    expect(filter).toContain('vehicle_info->>vin.ilike."%VF1BR2%"')
    expect(filter).not.toContain('phone.match.')
  })

  it('matches formatted and unformatted Ukrainian numbers without treating an article as a phone', async () => {
    const pattern = orderPhonePattern('0931237766')
    expect(orderPhonePattern('+38 (093) 123-77-66')).toBe(pattern)
    expect(new RegExp(pattern).test('+38 (093) 123-77-66')).toBe(true)
    expect(new RegExp(pattern).test('0931237765')).toBe(false)
    expect(orderPhonePattern('item-12377')).toBe('')
    const filter = await searchFor('093 123 77 66')
    expect(filter).toContain(`vehicle_info->draft_note->>phone.match."${pattern}"`)
  })

  it('quotes names containing filter delimiters and preserves order-number searches', async () => {
    const filter = await searchFor('A%,_(x)')
    expect(filter).toContain(String.raw`vehicle_info->draft_note->>name.ilike."%A\\%,\\_(x)%"`)
    expect(filter).not.toContain('phone.match.')
    requests.length = 0
    expect(await searchFor('ORD-00123')).toContain('order_number.eq.123')
  })
})
