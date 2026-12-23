import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import type { Request, Response as ExpressResponse } from 'express'
import { listCustomerOrders } from './customerOrdersList.js'
import { literalContainsFilter } from '../lib/postgrestLiteralSearch.js'

// Real URL builder, local fetch only. Never load the environment-backed database client.
const fixture = vi.hoisted(() => ({
  urls: new Map<string, URLSearchParams>(), fail: '', customer: '11111111-0000-4000-8000-000000000000',
  order: '22222222-0000-4000-8000-000000000000',
}))
vi.mock('../db/supabase.js', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { db: createClient('https://test.invalid', 'synthetic', {
    auth: {persistSession:false, autoRefreshToken:false},
    global: {fetch: async input => {
      const url = new URL(String(input))
      const table = url.pathname.split('/').pop()!
      fixture.urls.set(table, url.searchParams)
      if (fixture.fail === table) return Response.json({message:'private exception body'}, {status:400})
      if (table === 'customers') return Response.json([{id: fixture.customer}])
      if (table === 'customer_order_items') return Response.json([{order_id: fixture.order}, {order_id: fixture.order}])
      return Response.json([{id: fixture.order}, {id: 'next-page'}])
    }},
  }) }
})

const shop = '00000000-0000-4000-8000-000000000004'
const params = (table = 'customer_orders') => fixture.urls.get(table)!
const filter = (table?: string) => params(table).get('or') ?? ''
async function list(search: string, query: Record<string, string> = {}) {
  const req = { user: {tenant_id:shop}, query: { search, ...query } } as unknown as Request
  const json = vi.fn()
  const next = vi.fn()
  await listCustomerOrders(req, {json} as unknown as ExpressResponse, next)
  return {json, next}
}

beforeEach(() => { fixture.urls.clear(); fixture.fail = '' })

describe('orders fallback via PostgREST', () => {
  it('«До видачі» adds the orders in work whose goods arrived in part, only from this store', async () => {
    const {next} = await list('', {status:'ready,arrived', with_arrived:'1'})
    expect(next).not.toHaveBeenCalled()
    expect(params('customer_order_items').get('order.tenant_id')).toBe('eq.' + shop)
    expect(params('customer_order_items').get('item_status')).toBe('eq.arrived')
    expect(filter()).toBe('(status.in.(ready,arrived),id.in.(' + fixture.order + '))')
    expect(params().get('tenant_id')).toBe('eq.' + shop)
  })

  it('adds the VIN, unlinked contact and draft-only list without changing the store, status or page', async () => {
    const {json, next} = await list('VF1ABC3', {status:'lead,quoted', offset:'1', per_page:'1', sort:'created_asc'})
    expect(next).not.toHaveBeenCalled()
    expect(json).toHaveBeenCalledWith({data:[{id:fixture.order}], meta:{has_more:true, offset:1, per_page:1}})
    expect(params().get('customer.tenant_id')).toBe('eq.' + shop)
    expect(params().get('customer.deleted_at')).toBe('is.null')
    expect(params().get('status')).toBe('in.(lead,quoted)')
    expect(params().get('order')).toBe('created_at.asc,id.asc')
    expect(fixture.urls.size).toBe(3)
    for (const [table, query] of fixture.urls) {
      const prefix = table === 'customer_order_items' ? 'order.' : ''
      expect(query.get(prefix+'tenant_id')).toBe('eq.'+shop)
      expect(query.get(prefix+'deleted_at')).toBe('is.null')
      expect(query.getAll('or')).toHaveLength(1)
    }
    expect(filter()).toContain('vehicle_info->>vin.ilike."%VF1ABC3%"')
    expect(filter()).toContain('and(customer_id.is.null,or(vehicle_info->draft_contact->>name.ilike."%VF1ABC3%",vehicle_info->draft_contact->>phone.ilike."%VF1ABC3%"))')
    expect(filter()).toContain('and(status.in.(lead,quoted),vehicle_info->>draft_list.match.')
    expect(filter()).toContain('vehicle_info->>draft_list.ilike."%VF1ABC3%")')
    expect(filter()).toContain('customer_id.in.(' + fixture.customer + ')')
    expect(filter()).toContain('id.in.(' + fixture.order + ')')
    expect(filter()).not.toMatch(/draft_checked|vehicle_info\.ilike|phone\.imatch/)
  })

  it('escapes punctuation, quotes, backslashes and LIKE wildcards in all branches', async () => {
    const query = 'ТОВ "А", (50%_1)\\B'
    await list(query)
    expect(filter('customers')).toBe('('+literalContainsFilter(['full_name','phone','card_barcode'], query)+')')
    expect(filter('customer_order_items')).toBe('('+literalContainsFilter(['name','sku'], query)+')')
    expect(filter()).toContain(literalContainsFilter(['kp_number','vehicle_info->>vin'],query))
    expect(filter()).toContain(literalContainsFilter(['vehicle_info->draft_contact->>name','vehicle_info->draft_contact->>phone'], query))
    expect(filter()).toContain(literalContainsFilter(['vehicle_info->>draft_list'],JSON.stringify(query).slice(1,-1)))
  })

  it('keeps order number prefixes, avoiding conversion of long numeric codes to imprecise numbers', async () => {
    await list('ORD-0007')
    expect(filter()).toContain('order_number.eq.7')
    await list('9007199254740993')
    expect(filter()).toContain('order_number.eq.9007199254740993')
    await list('99999999999999999999')
    expect(filter()).not.toContain('order_number.eq.')
    expect(filter()).toContain('vehicle_info->>vin.ilike.')
  })

  it('does not change a request without search into an all-matching text search', async () => {
    await list(' ')
    expect(fixture.urls.size).toBe(1)
    expect(filter()).toBe('')
  })

  it.each(['customers','customer_order_items','customer_orders'])('does not echo details or return partial rows on %s errors', async table => {
    fixture.fail = table
    const {json,next} = await list('test')
    expect(json).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'DB_ERROR'}))
    expect(next.mock.calls[0][0].message).not.toContain('private exception body')
  })
})

describe('actual patterns sent to the database, evaluated in an isolated PostgreSQL runtime', () => {
  let pg: PGlite
  beforeAll(async () => { pg = new PGlite(); await pg.waitReady })
  afterAll(async () => { await pg.close() })
  function pattern(path: string) {
    const param = filter().split(path+'.')[1]?.match(/^"(?:[^"\\]|\\.)*"/)?.[0]
    if (!param) throw Error('Missing pattern for ' + path)
    return JSON.parse(param)
  }

  it('looks inside JSON string arrays only and keeps punctuation inside a line', async () => {
    const term = 'part "W", 100%_\\A'
    await list(term)
    const rows = await pg.query<{id:number}>(
      `SELECT id FROM (VALUES (1,$1::jsonb), (2,$2::jsonb), (3,$3::jsonb), (4,$4::jsonb)) AS sample(id,info)
       WHERE info->>'draft_list' ~ $5 AND info->>'draft_list' ILIKE $6`,
      [JSON.stringify({draft_list:['other',term.toUpperCase()]}), JSON.stringify({draft_list:[term, 3]}),
        JSON.stringify({draft_list:{[term]:true}}), JSON.stringify({draft_list:['other'],draft_checked:[term]}),
        pattern('vehicle_info->>draft_list.match'), pattern('vehicle_info->>draft_list.ilike')])
    expect(rows.rows).toEqual([{id:1}])
  })

  it('matches formatted phone digits without matching a different phone', async () => {
    await list('+38 (067) 123-45-67')
    const needle = pattern('vehicle_info->draft_contact->>phone.imatch')
    const result = await pg.query("SELECT '067 123 45 67' ~* $1 AS same, '0671234566' ~* $1 AS other", [needle])
    expect(result.rows).toEqual([{same:true,other:false}])
  })

  it('keeps a star literal alongside regex punctuation', async () => {
    const query = 'W*7.5+[A]'
    await list(query)
    const needle = pattern('vehicle_info->>draft_list.imatch')
    const result = await pg.query('SELECT $1::text ~* $2 AS same, $3::text ~* $2 AS other', [query, needle, 'W777A'])
    expect(result.rows).toEqual([{same:true,other:false}])
  })
})
