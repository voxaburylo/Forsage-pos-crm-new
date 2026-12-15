import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProductReferenceField } from './ProductReferenceField'

// 09.12.2026 (власник: «поля рівні, без зайвого тексту»): під полем категорії й бренду — лише те, що треба помітити.
const field = (value: string, draft: string | null) => renderToStaticMarkup(
  <ProductReferenceField label="Категорія" emptyLabel="Без категорії" value={value} options={[{ id: 'f', name: 'Фільтри' }]}
    draft={draft} onDraft={() => {}} onChange={() => {}} onCreate={() => {}} />)

describe('category and brand fields of the product card', () => {
  it('no «✓ вибрано» and no «Без категорії» line under a chosen or empty field', () => {
    for (const html of [field('f', null), field('', null)]) {
      expect(html).not.toContain('✓ вибрано')
      expect(html).not.toContain('Без категорії')
      expect(html).not.toContain('aria-describedby')
    }
    expect(field('f', null)).toContain('value="Фільтри"')
  })

  it('keeps explicit movement to the uncategorised group, without allowing category creation', () => {
    const html = renderToStaticMarkup(<ProductReferenceField label="Категорія призначення" emptyLabel="Без категорії"
      value="__uncategorized" moveEmptyId="__uncategorized" options={[]} draft={null} onDraft={() => {}} onChange={() => {}} />)
    expect(html).toContain('value="Без категорії"')
    expect(html).toContain('Знайти категорію')
    expect(html).not.toContain('створити')
  })

  it('still warns when the typed search is not confirmed or the saved name is missing', () => {
    expect(field('f', 'Філ')).toContain('Вибрано: Фільтри. Пошук ще не підтверджено.')
    expect(field('', 'Філ')).toContain('Пошук ще не підтверджено.')
    expect(field('gone', null)).toContain('Попередній вибір збережено; його назва недоступна.')
    expect(field('', 'Філ')).toContain('aria-describedby')
  })
})
