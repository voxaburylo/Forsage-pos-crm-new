import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProductDetailsFold, detailsSummary } from './ProductDetailsFold'
import { getSpecTemplate } from './productSpecs'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

// 02.12.2026 (власник: «немає де додати опис, характеристики, крос-номери — лише з випадаючого списку, щоб не нав'язливо»).
describe('the folded «description, specs, crosses» block of a product card', () => {
  it('is folded by default and its title tells what is already filled', () => {
    const html = renderToStaticMarkup(<ProductDetailsFold notes="Масло для дизелів" onNotes={() => {}} specs={{ volume: '4' }} onSpecs={() => {}}
      specTemplate={null} crossNumbers="W712, OC 47" onCrossNumbers={() => {}} />)
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('Опис, характеристики, крос-номери')
    expect(html).not.toContain('<textarea')
    expect(detailsSummary('', {}, '')).toBe('не заповнено')
    expect(detailsSummary('Опис s', { a: '1', b: ' ', c: 'x' }, 'W712, OC 47;\nHU 7008 z')).toBe('опис · характеристик: 2 · кросів: 3')
  })

  // 02.12.2026 (CI): збій читання кросів не закриває картку — поле кросів ховається, порожнє поверх справжніх не пишеться.
  it('hides the cross field when crosses failed to load', () => {
    const source = read('./ProductDetailsFold.tsx')
    expect(source).toContain('{hideCrossNumbers ? null : crossesUnavailable ? (')
    expect(source).toContain('data-crosses-unavailable')
  })

  // 09.12.2026 (власник: крос-номери в одному місці): у картці товару номери — окремим блоком унизу сторінки.
  it('in the product card the fold is «description and specs» only; revision and invoice keep the cross field', () => {
    const html = renderToStaticMarkup(<ProductDetailsFold notes="" onNotes={() => {}} specs={{}} onSpecs={() => {}}
      specTemplate={null} crossNumbers="W712, OC 47" onCrossNumbers={() => {}} hideCrossNumbers />)
    expect(html).toContain('Опис і характеристики')
    expect(html).not.toContain('крос-номери')
    expect(html).not.toContain('кросів')
    expect(read('./ProductDetailPage.tsx')).toContain('<ProductEditor embedded wide crossesInCard ')
    expect(read('./ProductFormPage.tsx')).toContain('hideCrossNumbers={crossesInCard}')
    for (const file of ['../inventory/InventoryFullCard.tsx', '../suppliers/InvoiceRowCard.tsx']) {
      expect(read(file), file).not.toContain('crossesInCard')
    }
  })

  it('the product card uses it in the full page and in the revision card; crosses are loaded there too and sent only when changed', () => {
    const page = read('./ProductFormPage.tsx')
    expect(page).toContain('<ProductDetailsFold')
    expect(page).not.toContain('Примітки</label>')
    expect(page).toContain('embedded ? Promise.resolve().then(() => productApi.getCrossNumbers(id)).catch(() => null) : productApi.getCrossNumbers(id),')
    expect(page).toContain('if (embedded && (crossesFailed || form.cross_numbers === loadedCrossesRef.current)) delete payload.cross_numbers')
    expect(page).toContain('crossesUnavailable={crossesFailed}')
    expect(getSpecTemplate('Моторні оливи') ?? getSpecTemplate('Масла')).toBeTruthy()
  })
})
