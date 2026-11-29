import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query } }))
import { checkPromoFloor, programCategoriesFor, promoPercent, safePercent } from '../sitePromoGuard.js'

// 29.11.2026 (аудит, «Сайт», п. 3): правило власника «нижче закупки ніяким чином» діє й на акції сайту.
describe('site promo cannot take our goods below the purchase price', () => {
  beforeEach(() => { query.mockReset() })

  it('blocks an «all goods» promo that makes goods cheaper than purchase, with count, examples and the safe percent', async () => {
    query.mockResolvedValueOnce({ rows: [{ name: 'Фільтр', retail: 200, purchase: 190 }, { name: 'Олива', retail: 1000, purchase: 700 }] })
    const error = await checkPromoFloor('t', { discount_percent: 10, target_type: 'all' }).catch(reason => reason)
    expect(error.code).toBe('PROMO_BELOW_PURCHASE')
    expect(error.message).toContain('зі знижкою 10% 1 товарів стануть дешевшими за закупку')
    expect(error.message).toContain('«Фільтр»')
    expect(error.message).toContain('Найбільша знижка без збитку для цих товарів — 5%')
    expect(error.message).not.toMatch(/190|700/)
  })

  it('lets a safe promo through; ignores switched-off promos and brand/product targets it cannot resolve', async () => {
    query.mockResolvedValueOnce({ rows: [{ name: 'Олива', retail: 1000, purchase: 700 }] })
    await expect(checkPromoFloor('t', { discount_percent: 20, target_type: 'all' })).resolves.toBeUndefined()
    await expect(checkPromoFloor('t', { discount_percent: 90, target_type: 'all', is_active: false })).resolves.toBeUndefined()
    await expect(checkPromoFloor('t', { discount_percent: 90, target_type: 'brand', target_ids: [3] })).resolves.toBeUndefined()
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('a site category counts its nested site categories and their program categories', async () => {
    const tree = [{ id: 1, parent_id: null, program_category_ids: ['a'] }, { id: 2, parent_id: 1, program_category_ids: ['b'] }, { id: 3, parent_id: 2, program_category_ids: ['c'] }, { id: 4, parent_id: null, program_category_ids: ['d'] }]
    expect(programCategoriesFor([1], tree).sort()).toEqual(['a', 'b', 'c'])
    query.mockResolvedValueOnce({ rows: [] })
    await checkPromoFloor('t', { discount_percent: 15, target_type: 'category', target_ids: '2' }, { listSiteCategories: async () => tree })
    expect(query.mock.calls[0][1]).toEqual(['t', ['b', 'c']])
  })

  it('safe percent and sane input', () => {
    expect(safePercent([{ retail: 100, purchase: 100 }])).toBe(0)
    expect(safePercent([{ retail: 1000, purchase: 700 }, { retail: 200, purchase: 150 }])).toBe(25)
    expect(promoPercent('abc')).toBeNull()
    expect(promoPercent(100)).toBeNull()
  })

  it('the gateway runs the check before writing a promo', () => {
    const gateway = readFileSync(new URL('../siteGatewayService.ts', import.meta.url), 'utf8')
    expect(gateway.indexOf('checkPromoFloor(user.tenant_id')).toBeGreaterThan(0)
    expect(gateway.indexOf('checkPromoFloor(user.tenant_id')).toBeLessThan(gateway.indexOf('const data = await callSiteGateway(action, params, deps)'))
  })
})
