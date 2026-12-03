import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { chunks, planCategoryMoves, readCategoryMoves } from './categoryMovesModel'

// 03.12.2026 (власник: «категорії задвоєні — автомагнітоли по-російськи й по-українськи; розподіли все сам правильно»).
describe('«Категорії з файлу»: only the category changes', () => {
  const table = [
    ['Артикул', 'Назва', 'Залишок', 'Зараз', 'Стане', 'Як вирішено', 'ID'],
    ['W67/1', 'Фільтр масляний MANN W67/1 s', 9, '(без категорії)', 'Фільтри', 'впевнено', 'p1'],
    ['GDB1550', 'Колодки TRW s', 2, 'Автомагнитола', 'Автомагнітола', 'дубль', 'p2'],
    ['X', 'Вільний продаж 2', 0, '(без категорії)', '(лишити)', 'службовий', 'p3'],
    ['Y', 'Шини s', 1, '(без категорії)', 'Шини ', 'перевірено', 'p4'],
    ['Z', 'Невідома s', 1, '(без категорії)', 'Космос', 'перевірено', 'p5'],
    ['G', 'Видалена s', 1, '(без категорії)', 'Фільтри', 'перевірено', 'gone'],
  ]
  const categories = [{ id: 'c-f', name: 'Фільтри' }, { id: 'c-a', name: 'Автомагнітола' }, { id: 'c-ru', name: 'Автомагнитола' }, { id: 'c-s', name: 'Шини' }]
  const products = [{ id: 'p1', category_id: null }, { id: 'p2', category_id: 'c-ru' }, { id: 'p3', category_id: null }, { id: 'p4', category_id: 'c-s' }, { id: 'p5', category_id: null }]

  it('reads ID and «Стане», skips «(лишити)»', () => {
    const { rows, error } = readCategoryMoves(table)
    expect(error).toBeNull()
    expect(rows.map(row => [row.id, row.category])).toEqual([['p1', 'Фільтри'], ['p2', 'Автомагнітола'], ['p4', 'Шини'], ['p5', 'Космос'], ['gone', 'Фільтри']])
    expect(readCategoryMoves([['Артикул', 'Назва']]).error).toMatch(/ID/)
  })

  it('groups by target, counts what is already in place, never creates a category or touches unknown products', () => {
    const plan = planCategoryMoves(readCategoryMoves(table).rows, categories, products)
    expect(plan.groups).toEqual([
      { categoryId: 'c-f', category: 'Фільтри', productIds: ['p1'] },
      { categoryId: 'c-a', category: 'Автомагнітола', productIds: ['p2'] },
    ])
    expect(plan.unchanged).toBe(1)
    expect(plan.unknownCategories).toEqual(['Космос'])
    expect(plan.missing.map(row => row.id)).toEqual(['gone'])
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
  })

  it('the window changes only category_id through the bulk batch (no import, no stock, no prices)', () => {
    const modal = readFileSync(path.join(__dirname, 'CategoryMovesModal.tsx'), 'utf8')
    expect(modal).toContain('await bulkUpdateProducts(part, { category_id: group.categoryId })')
    expect(modal).not.toContain('importApi')
    expect(readFileSync(path.join(__dirname, 'ProductsPage.tsx'), 'utf8')).toContain("label: 'Категорії з файлу'")
  })
})
