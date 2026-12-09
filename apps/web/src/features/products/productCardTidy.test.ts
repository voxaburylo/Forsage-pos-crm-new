import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { markupButtonLabels } from './ProductMarkupButtons'

// Файли можуть мати віндові переноси рядків (CRLF) — порівнюємо з «\n».
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 09.12.2026 (власник: «у картці товару навести порядок, вирівняти, оптимізувати, зробити зручно й приємно»;
// на шість запропонованих правок — «Так роби, але фото ШІ сюди не потрібно»).
describe('product card in order', () => {
  it('1. the main block sits right under the name, above the form; reserve and printing live there', () => {
    const page = read('./ProductDetailPage.tsx')
    expect(page.indexOf('<ProductSummary ')).toBeGreaterThan(-1)
    expect(page.indexOf('<ProductSummary ')).toBeLessThan(page.indexOf('<ProductEditor '))
    const header = page.slice(page.indexOf('actions={canEditViaTill ?'), page.indexOf('>\n      <div className="max-w-3xl'))
    expect(header).not.toContain('Резерв')
    expect(header).not.toContain('Видалити')
    expect(header).toContain('Змінити через касу')
    const start = page.indexOf('const summaryActions')
    const actions = page.slice(start, page.indexOf('return (\n    <Layout', start))
    for (const label of ['Друк етикетки', 'В чергу друку', 'Друк комірки', '📌 Резерв']) expect(actions, label).toContain(label)
    // Старі окремі блоки «Доступно / Залишок» і «Маржа» під формою прибрані — те саме тепер у головному блоці.
    expect(page).not.toContain('Доступно / Залишок')
    expect(page).not.toContain('<p className="text-xs text-gray-400 mb-1">Маржа</p>')
  })

  it('2. the photo is compact and the card has no AI photo search (it stays in «Сайт → Товари → Фото»)', () => {
    const editor = read('./ProductFormPage.tsx')
    expect(editor).not.toContain('PhotoAiCardButton')
    expect(editor).toMatch(/<ProductPhotoUpload\s+compact\s/)
  })

  it('3. even fields: price buttons instead of the «▾» list, no hint lines under the fields', () => {
    const editor = read('./ProductFormPage.tsx')
    expect(editor).not.toContain('<option value="">▾</option>')
    expect(editor).toContain('<ProductMarkupButtons percents={quickPercents} disabled={markupAction.busy} onPick={(value) => void applyRetailMarkup(value)} />')
    expect(editor).not.toContain('hint="При залишку')
    expect(editor).not.toContain('hint="Адреса на складі')
    expect(markupButtonLabels([30, 40, 50])).toEqual([
      { value: 'table', label: 'За сіткою' }, { value: 'pct:30', label: '+30%' }, { value: 'pct:40', label: '+40%' }, { value: 'pct:50', label: '+50%' },
    ])
    expect(markupButtonLabels([0, -5, 25]).map(button => button.label)).toEqual(['За сіткою', '+25%'])
  })

  it('4. «Save / Cancel» sticks to the bottom only when there is something to save (changes or a new card)', () => {
    const editor = read('./ProductFormPage.tsx')
    expect(editor).toContain("className={`${dirty || !isEdit ? 'sticky bottom-0 z-10 ' : ''}flex flex-wrap gap-3")
    expect(editor).not.toContain('<div className="sticky bottom-0 z-10 flex flex-wrap gap-3')
  })

  it('5. cross numbers in one place: the bottom block; the analog list above is refreshed after changes', () => {
    const page = read('./ProductDetailPage.tsx')
    expect(page).toContain('<ProductCrossNumbersCard ')
    expect(page).not.toContain('Пов’язані товари зі складу</p>')
    expect(page).not.toContain('productApi.getAnalogs')
    expect(page.match(/await refreshLinks\(\{ analogs: true \}\)/g)).toHaveLength(2)
  })

  it('6. «Delete product» is at the bottom of the card with the same confirmation', () => {
    const page = read('./ProductDetailPage.tsx')
    expect(page.indexOf('Видалити товар\n')).toBeGreaterThan(page.indexOf('{/* Історія товару */}'))
    expect(page).toContain('onConfirm={handleDelete}')
    expect(page).toContain('title="Видалити товар"')
  })
})
