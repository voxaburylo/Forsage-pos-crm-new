import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
vi.mock('../../db/pg.js', () => ({ pool: { query }, runTransaction: async (work: (client: { query: typeof query }) => Promise<unknown>) => work({ query }) }))

const { fixAutotechnicsZeroNumbersStep, fixedZeroNumbers, ZERO_NUMBERS_PER_RUN, ZERO_NUMBER_CODES } = await import('../supplierAutotechnicsNumbers.js')

// 05.12.2026 (пакет 167): 18 597 товарів Автотехнікса в хмарі лишились із номером «0» — за номером не знаходились.
describe('Autotechnics goods with the catalogue number «0» get the real number', () => {
  beforeEach(() => query.mockReset())

  it('the number comes from the row code: without the brand or the importer code in front', () => {
    expect(fixedZeroNumbers([
      { external_id: 'UFI 23.440.00', brand: 'UFI' },
      { external_id: 'AJ 12021100', brand: 'CORTECO' },
      { external_id: 'DL SS21689-12B1', brand: null },
      { external_id: 'sasic 9000', brand: 'SASIC' },
      // Код рядка без номера — пропускаємо, а не пишемо «0» знову.
      { external_id: '000', brand: 'X' },
    ])).toEqual([
      { external_id: 'UFI 23.440.00', number: '23.440.00', number_code: '2344000' },
      { external_id: 'AJ 12021100', number: '12021100', number_code: '12021100' },
      { external_id: 'DL SS21689-12B1', number: 'SS21689-12B1', number_code: 'SS2168912B1' },
      { external_id: 'sasic 9000', number: '9000', number_code: '9000' },
    ])
  })

  it('a small batch per run: reads by the number index, rewrites only the number and the change time', async () => {
    query.mockResolvedValueOnce({ rows: [{ external_id: 'AJ 12021100', brand: 'CORTECO' }, { external_id: 'UFI 23.440.00', brand: 'UFI' }] })
    query.mockResolvedValueOnce({ rowCount: 2 })
    expect(await fixAutotechnicsZeroNumbersStep({ id: 'c1', tenant_id: 't1' })).toBe(2)
    const [select, selectArgs] = query.mock.calls[0]
    expect(select).toContain('tenant_id = $1 AND number_code = ANY($3::text[]) AND connection_id = $2')
    expect(selectArgs).toEqual(['t1', 'c1', ZERO_NUMBER_CODES, ZERO_NUMBERS_PER_RUN])
    const [update, updateArgs] = query.mock.calls[1]
    expect(update).toContain('SET number = x.number, number_code = x.number_code, updated_at = now()')
    // Ціни, залишки й назви цей крок не чіпає.
    for (const column of ['retail_price', 'purchase_price', 'stock', 'name =']) expect(update).not.toContain(column)
    expect(JSON.parse(updateArgs[1])).toEqual([
      { external_id: 'AJ 12021100', number: '12021100', number_code: '12021100' },
      { external_id: 'UFI 23.440.00', number: '23.440.00', number_code: '2344000' },
    ])
    expect(ZERO_NUMBERS_PER_RUN).toBeLessThanOrEqual(500)
  })

  it('nothing left — one short read and no write', async () => {
    query.mockResolvedValueOnce({ rows: [] })
    expect(await fixAutotechnicsZeroNumbersStep({ id: 'c1', tenant_id: 't1' })).toBe(0)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('wiring: the scheduler runs the step for Autotechnics, a failure does not break the rest', () => {
    const service = readFileSync(new URL('../supplierApiService.ts', import.meta.url), 'utf8')
    expect(service).toContain('result.numbers_fixed = await fixAutotechnicsZeroNumbersStep(row)')
    expect(service).toContain("result.numbers_error = error instanceof Error ? error.message : 'error'")
  })
})
