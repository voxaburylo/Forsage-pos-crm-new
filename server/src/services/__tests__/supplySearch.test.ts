import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
const state = vi.hoisted(() => ({ urls: [] as URL[], fail: false, rangeError: false }))
vi.mock('../../db/supabase.js', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { db: createClient('https://database.invalid', 'test-only-key', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (url: any) => {
      state.urls.push(new URL(String(url)))
      if (state.rangeError && state.urls.length === 1) return new Response(JSON.stringify({ code: 'PGRST103', message: 'Requested range not satisfiable' }), { status: 416, headers: { 'content-type': 'application/json' } })
      return new Response(JSON.stringify(state.fail ? { message: 'query failed' } : [{ id: 'one', matched_items: [{ product: { id: 'p' } }] }]),
        { status: state.fail ? 400 : 200, headers: { 'content-type': 'application/json', 'content-range': '20-20/25' } })
    } },
  }) }
})
const sql = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ runTransaction: vi.fn(), pool: { query: sql } }))
vi.mock('../shiftService.js', () => ({ getShiftCashBreakdown: vi.fn() }))
import { listSupplyInvoices, listSuppliers } from '../supplierService.js'
import { supplyInvoiceListSchema } from '../../validators/supplierSchema.js'
import { literalContainsFilter } from '../../lib/postgrestLiteralSearch.js'
beforeEach(() => { state.urls = []; state.fail = false; state.rangeError = false })
const shop='00000000-0000-4000-8000-000000000001'
const other='00000000-0000-4000-8000-000000000002'
const store='00000000-0000-4000-8000-000000000003'
let pg: PGlite
beforeAll(async()=>{
  pg=new PGlite()
  await pg.exec(`
    CREATE TABLE suppliers(id uuid,tenant_id uuid,name text);
    CREATE TABLE supply_invoices(id text,tenant_id uuid,supplier_id uuid,invoice_number text,status text,created_at int,deleted_at text);
    CREATE TABLE supply_invoice_items(tenant_id uuid,invoice_id text,product_id text);
    CREATE TABLE products(id text,tenant_id uuid,name text,sku text,barcode text);
    INSERT INTO suppliers VALUES ('${store}','${shop}','AUTOCOMFORT');
    INSERT INTO supply_invoices SELECT 'i-'||i,'${shop}','${store}',case when i=1 then '00999' else null end,'posted',i,null FROM generate_series(1,25) AS i;
    INSERT INTO supply_invoices VALUES ('draft','${shop}','${store}','999','draft',27,null),('deleted','${shop}','${store}','999','posted',28,'gone'),('foreign','${other}','${store}','999','posted',29,null);
    INSERT INTO products VALUES ('p','${shop}','filter WIX','WA9428','999'),('l','${shop}','100%_test','lit',NULL),('f','${other}','filter WIX','WA9428',NULL);
    INSERT INTO supply_invoice_items SELECT tenant_id,id,'p' FROM supply_invoices WHERE status='posted';
    INSERT INTO supply_invoice_items VALUES('${shop}','i-25','p'),('${shop}','draft','l'),('${shop}','draft','f');
  `)
  sql.mockImplementation((text:string,values:unknown[])=>pg.query(text,values))
},30000)
afterAll(async()=>{await pg.close()})
const search=(search:string,page=1)=>listSupplyInvoices(supplyInvoiceListSchema.parse({search,page,per_page:20}),shop)
it('counts unique tenant documents before pagination and requires every product term on one line',async()=>{
  const result=await search('FILTER wa9428',2)
  expect(result.pagination.total).toBe(25)
  expect(result.data.map((x:{id:string})=>x.id)).toEqual(['i-5','i-4','i-3','i-2','i-1'])
  expect((await search('100%_')).data[0].id).toBe('draft')
  expect((await search('filter lit')).pagination.total).toBe(0)
  expect((await search('autocomfort')).pagination.total).toBe(26)
  expect((await search('999')).data.slice(0,2).map((x:{id:string})=>x.id)).toEqual(['draft','i-1'])
  expect((await search('№ 000999')).pagination.total).toBe(2)
  const result2=await listSupplyInvoices(supplyInvoiceListSchema.parse({search:'000999',status:'posted',supplier_id:store}),shop)
  expect(result2.pagination.total).toBe(1)
  expect(result2.data[0].supplier.name).toBe('AUTOCOMFORT')
  expect((await listSupplyInvoices(supplyInvoiceListSchema.parse({search:'WIX',supplier_id:other}),shop)).pagination.total).toBe(0)
})
it('quotes supplier input with punctuation and literal LIKE wildcards', async () => {
  const search = 'A%,_("B")\\C'
  await listSuppliers({ search, page: 1, per_page: 50 }, 'shop')
  expect(state.urls[0].searchParams.get('or')).toBe('(' + literalContainsFilter(['name', 'contact_name', 'phone'], search) + ')')
  expect(literalContainsFilter(['name'], '100%_')).toBe('name.ilike."%100\\\\%\\\\_%"')
})
it('does not silently discard search or return partial data on errors', async () => {
  expect(supplyInvoiceListSchema.safeParse({ search: 'a'.repeat(201) }).success).toBe(false)
  sql.mockRejectedValueOnce(new Error('query failed'))
  await expect(listSupplyInvoices(supplyInvoiceListSchema.parse({ search: '5449000351081' }), 'shop')).rejects.toThrow('query failed')
})
it('recovers a removed last page without losing filters or raising a range error', async () => {
  const result = await search('WIX',99)
  expect(result.pagination.total).toBe(25)
  expect(result.data).toEqual([])
})
