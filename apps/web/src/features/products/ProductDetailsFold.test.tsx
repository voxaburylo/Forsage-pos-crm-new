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

  it('the product card uses it in the full page and in the revision card; crosses are loaded there too and sent only when changed', () => {
    const page = read('./ProductFormPage.tsx')
    expect(page).toContain('<ProductDetailsFold')
    expect(page).not.toContain('Примітки</label>')
    expect(page).toContain('      productApi.getCrossNumbers(id),')
    expect(page).toContain('if (embedded && form.cross_numbers === loadedCrossesRef.current) delete payload.cross_numbers')
    expect(getSpecTemplate('Моторні оливи') ?? getSpecTemplate('Масла')).toBeTruthy()
  })
})
