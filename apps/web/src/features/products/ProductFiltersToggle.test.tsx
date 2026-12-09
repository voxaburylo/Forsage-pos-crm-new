import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProductFiltersToggle, activeProductFilterCount } from './ProductFiltersToggle'

// 09.12.2026, власник про «Товари» на телефоні: «тут теж перевантажено» → «Так, спрощуй».
describe('products on the phone: filters under one button, a shorter card', () => {
  it('counts the switched-on filters', () => {
    expect(activeProductFilterCount({ brandFilter: '', lowStock: false, stockFilter: '' })).toBe(0)
    expect(activeProductFilterCount({ brandFilter: 'elf', lowStock: true, stockFilter: 'no_price' })).toBe(3)
    expect(activeProductFilterCount({ brandFilter: '', lowStock: false, stockFilter: 'in_stock' })).toBe(1)
  })

  it('hides the filters on the phone until «Відбори» is pressed and keeps them in the row on the PC', () => {
    const html = renderToStaticMarkup(<ProductFiltersToggle active={0}><span>Мало на складі</span></ProductFiltersToggle>)
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('>Відбори<')
    expect(html).toContain('md:hidden')
    expect(html).toContain('class="hidden col-span-2 grid-cols-2 gap-2 md:contents"')
    expect(html).toContain('Мало на складі')
  })

  it('shows how many filters are on', () => {
    const html = renderToStaticMarkup(<ProductFiltersToggle active={2}><span /></ProductFiltersToggle>)
    expect(html).toContain('Відбори · 2')
    expect(html).toContain('bg-yellow-50')
  })

  it('the phone card has no «Картка товару» button, no bin, no «Є» and no zero cross count; the PC table is unchanged', () => {
    const page = readFileSync(new URL('./ProductsPage.tsx', import.meta.url), 'utf8')
    expect(page).not.toContain('>Картка товару</Button>')
    expect(page).not.toContain('aria-label={`Видалити ${p.name}`}')
    expect(page).toContain("{stock !== 'ok' && <Badge color={STATUS_COLOR[stock]}>{STATUS_LABEL[stock]}</Badge>}")
    expect(page).toContain('{(p.cross_numbers_count ?? 0) > 0 && <CrossNumberBadge')
    expect(page).toContain('<td className="px-1 py-3 text-center"><CrossNumberBadge count={p.cross_numbers_count}')
    // Бренд і всі чотири відбори — усередині «Відбори».
    const inside = page.slice(page.indexOf('<ProductFiltersToggle'), page.indexOf('</ProductFiltersToggle>'))
    for (const text of ['aria-label="Фільтр за брендом"', 'Мало на складі', '✓ В наявності', '− Мінуси', '₴0 Без ціни']) {
      expect(inside).toContain(text)
    }
  })
})
