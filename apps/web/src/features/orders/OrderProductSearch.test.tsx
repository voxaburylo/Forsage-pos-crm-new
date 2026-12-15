import { readFileSync } from 'node:fs'
import { createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OrderProductSearch, shouldLiftSearch } from './OrderProductSearch'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

// 06.12.2026, огляд зручності: у новому бланку без клієнта результати пошуку ховались під нижньою панеллю.
describe('order product search', () => {
  it('lifts the field only when it sits low on the screen', () => {
    // ПК 1440×900: низ поля на 723 — піднімаємо; поле вгорі (клієнт уже вибраний) — не чіпаємо.
    expect(shouldLiftSearch(723, 900)).toBe(true)
    expect(shouldLiftSearch(260, 900)).toBe(false)
    expect(shouldLiftSearch(400, 0)).toBe(false)
  })

  it('keeps the field, the replace notice and the results inside one box', () => {
    const html = renderToStaticMarkup(<OrderProductSearch search="W79" onSearch={() => undefined} inputRef={createRef<HTMLInputElement>()}
      onKeyDown={() => undefined} replaceIndex={1} onCancelReplace={() => undefined} loading={false} error="Немає звʼязку">
      <p data-results>рядки</p>
    </OrderProductSearch>)
    expect(html).toContain('data-order-product-search')
    expect(html).toContain('Заміна позиції 2')
    expect(html).toContain('Немає звʼязку')
    expect(html).toContain('data-results')
    expect(html).toContain('placeholder="Артикул, OEM, назва…')
    expect(html).toContain('title="Артикул, OEM, назва або штрихкод"')
  })

  it('the order form uses it', () => {
    expect(read('./OrderFormPage.tsx')).toContain('<OrderProductSearch search={search}')
  })
})
