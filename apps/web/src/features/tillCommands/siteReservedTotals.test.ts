import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { siteReservedTotals } from './siteReservedTotals'

// 27.11.2026: після створення замовлення сайту каса віддає бронь його товарів (сервер шле її на сайт перед mark_synced).
describe('reserve of a site order for the site', () => {
  it('reads each product once; an unknown card is skipped', async () => {
    const reads: string[] = []
    const totals = await siteReservedTotals(['a s', 'b s', 'a s', null, ''], async id => { reads.push(id); return id === 'a s' ? { qty_reserved: 3 } : null })
    expect(reads).toEqual(['a s', 'b s'])
    expect(totals).toEqual([{ program_product_id: 'a s', qty: 3 }])
  })

  it('the till answer of order.save carries it for site orders', () => {
    const source = readFileSync(path.resolve(__dirname, '../../hooks/useTillCommands.ts'), 'utf8')
    expect(source).toContain("order.source === 'site' ? await siteReservedTotals(")
    expect(source).toContain('...(reserved.length ? { reserved } : {})')
  })
})
