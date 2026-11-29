import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { literalContainsFilter } from './postgrestLiteralSearch.js'

// 29.11.2026 (аудит): текст пошуку у фільтрі .or() — лише екранованим. Кома, дужка чи лапка в запиті
// («Golf (2010)», «Іванов, Петро», «(050) 123») інакше ламали запит помилкою бази або додавали власні умови.
describe('search text inside a PostgREST or-filter', () => {
  it('keeps commas, brackets and quotes inside one quoted value', () => {
    expect(literalContainsFilter(['vin', 'brand'], 'Golf (2010), s'))
      .toBe('vin.ilike."%Golf (2010), s%",brand.ilike."%Golf (2010), s%"')
    expect(literalContainsFilter(['full_name'], 'ТОВ "Шина"')).toBe('full_name.ilike."%ТОВ \\"Шина\\"%"')
  })
  it('treats % and _ typed by a person as plain characters, not wildcards', () => {
    expect(literalContainsFilter(['name'], '50%_s')).toBe('name.ilike."%50\\\\%\\\\_s%"')
  })
  it('the vehicle search and the receipt search use it instead of pasting the text', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    const vehicles = read('../routes/hybridSearch.ts'), sales = read('../services/saleService.ts')
    expect(vehicles).toContain("literalContainsFilter(['vin', 'brand', 'model'], q)")
    expect(vehicles).not.toContain('ilike.%${q}%')
    expect(sales).toContain("literalContainsFilter(['phone', 'full_name'], search)")
    expect(sales).not.toContain('ilike.%${search}%')
  })
})
