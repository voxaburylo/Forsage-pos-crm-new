import { beforeEach, expect, it, vi } from 'vitest'
import { exactProduct } from '../exactProduct.js'

const fixtures = vi.hoisted(() => ({
  products: [] as Record<string, any>[], product_barcodes: [] as Record<string, any>[], fail: false,
}))
vi.mock('../../db/supabase.js', () => ({ db: {
  from(table: 'products' | 'product_barcodes') {
    let rows = fixtures[table]
    const builder = {
      select() { return builder },
      is(key: string, value: unknown) { return builder.eq(key, value) },
      eq(key: string, value: unknown) { rows = rows.filter(row => row[key] === value); return builder },
      in(key: string, values: unknown[]) { rows = rows.filter(row => values.includes(row[key])); return builder },
      contains(key: string, value: string) { rows = rows.filter(row => row[key].includes(JSON.parse(value)[0])); return builder },
      limit(count: number) { rows = rows.slice(0, count); return builder },
      then(resolve: (data: any) => void) { resolve({ data: rows, error: fixtures.fail && table === 'product_barcodes' ? { message: 'Unavailable' } : null }) },
    }
    return builder
  },
} }))

const item = { id: 'a', tenant_id: 'shop', sku: 's-100', barcode: '123', additional_barcodes: ['321'], deleted_at: null, is_active: true }
const find = (code: string, pos = false) => exactProduct('shop', 'id', code, pos)
beforeEach(() => {
  fixtures.fail = false
  fixtures.products = [item]
  fixtures.product_barcodes = [{ tenant_id: 'shop', product_id: item.id, barcode: '123', deleted_at: null }]
})

it('accepts one card across indexes, scoped to a live product and the right shop', async () => {
  fixtures.products.push({ ...item, id: 'b', is_active: false }, { ...item, id: 'other', tenant_id: 'elsewhere' })
  await expect(find('123', true)).resolves.toMatchObject({ id: 'a' })
  await expect(find('s-100')).resolves.toMatchObject({ id: 'a' })
  await expect(find('s-100', true)).resolves.toBeNull()
  await expect(find('32-1', true)).resolves.toMatchObject({ id: 'a' })
})
it.each(['123', '321', '777'])('rejects another SKU matching any barcode %s', async code => {
  fixtures.product_barcodes.push({ tenant_id: 'shop', product_id: item.id, barcode: '777', deleted_at: null })
  fixtures.products.push({ ...item, id: 'b', sku: code, barcode: '999', additional_barcodes: [] })
  for (const pos of [true, false]) await expect(find(code, pos)).rejects.toMatchObject({ status: 409, code: 'AMBIGUOUS_PRODUCT_CODE' })
})
it('fails closed when one index is unavailable', async () => {
  fixtures.fail = true
  await expect(find('123')).rejects.toMatchObject({ code: 'DB_ERROR' })
})
