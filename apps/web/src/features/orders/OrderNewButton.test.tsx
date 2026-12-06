import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OrderNewButton } from './OrderNewButton'

// 06.12.2026, огляд зручності: «Фото VIN / техпаспорта» 36 пікселів, «Нове замовлення» — 28 у сірій рамці.
describe('orders list header buttons', () => {
  it('both buttons are the same height', () => {
    const html = renderToStaticMarkup(<OrderNewButton onOpen={() => undefined} />)
    expect(html).toContain('h-9')
    expect(html).toContain('title="Нове замовлення"')
    const page = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5')
    expect(page).toContain('<OrderNewButton onOpen=')
    expect(page).not.toContain('rounded-xl bg-gray-50 p-0.5')
  })
})
