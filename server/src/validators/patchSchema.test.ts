import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { patchOf } from './patchSchema.js'
import { updateProductSchema } from './productValidator.js'
import { updateCustomerSchema } from './customerSchema.js'
import { updateSupplierSchema } from './supplierSchema.js'

// 29.11.2026: перехід на zod 4 (вразливість zod 3: великий масив у запиті міг з'їсти памʼять сервера).
describe('zod 4 migration keeps the old behaviour where it matters', () => {
  it('a partial update never fills in defaults — editing one field does not reset stock, prices or status', () => {
    expect(updateProductSchema.parse({ is_service: true })).toEqual({ is_service: true })
    expect(updateProductSchema.parse({ retail_price: 1200 })).toEqual({ retail_price: 1200 })
    expect(Object.keys(updateCustomerSchema.parse({}))).toEqual([])
    expect(Object.keys(updateSupplierSchema.parse({}))).toEqual([])
    // Значення, яке прийшло, перевіряється як і раніше.
    expect(() => updateProductSchema.parse({ qty_on_hand: -1 })).toThrow()
    const schema = z.object({ a: z.number().default(5), b: z.string().optional().default('x'), c: z.boolean().nullable().default(null) })
    expect(patchOf(schema).parse({})).toEqual({})
    expect(patchOf(schema).parse({ c: null })).toEqual({ c: null })
  })

  it('identifiers like the shop tenant 00000000-…-0001 still pass (strict RFC UUID would reject them)', () => {
    expect(z.string().guid().safeParse('00000000-0000-0000-0000-000000000001').success).toBe(true)
    expect(z.string().guid().safeParse('a0000000-0000-0000-0000-000000000001').success).toBe(true)
    expect(z.string().guid().safeParse('not-an-id').success).toBe(false)
  })

  it('no server or shared code uses the strict .uuid() check any more', () => {
    const roots = [fileURLToPath(new URL('..', import.meta.url)), fileURLToPath(new URL('../../../shared/src', import.meta.url))]
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name)
        if (statSync(full).isDirectory()) { if (name !== '__tests__' && name !== 'node_modules') walk(full); continue }
        if (!/\.ts$/.test(name) || /\.test\.ts$/.test(name)) continue
        if (readFileSync(full, 'utf8').includes('.uuid(')) offenders.push(full)
      }
    }
    for (const root of roots) walk(root)
    expect(offenders).toEqual([])
  })
})
