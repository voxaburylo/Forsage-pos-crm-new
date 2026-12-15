import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Button } from './Button'
import { AddLineButton } from './AddLineButton'
import { MenuButton } from './MenuButton'
import { chipClass, subChipClass } from './tabStyles'
import { OrderItemsHeader } from '@/features/orders/OrderItemsHeader'

// 29.11.2026, огляд кнопок (docs/REVIEW_BUTTONS_2026-11-29.md): кнопки на своїх місцях і одного вигляду.
describe('buttons keep their intended look', () => {
  it('a primary button with its own background does not get the yellow one (red cancel stays red)', () => {
    const html = renderToStaticMarkup(<Button className="bg-red-600 hover:bg-red-700 text-white">Скасувати замовлення</Button>)
    expect(html).toContain('bg-red-600')
    expect(html).not.toContain('bg-accent')
    expect(html).toContain('font-semibold')
  })
  it('an ordinary primary button stays yellow, other variants are untouched', () => {
    expect(renderToStaticMarkup(<Button>Оформити</Button>)).toContain('bg-accent')
    const outline = renderToStaticMarkup(<Button variant="danger-outline">Видалити</Button>)
    expect(outline).toContain('border-red-300')
    expect(outline).not.toContain('bg-red-500')
  })
  it('«+ Новий рядок» is a dashed secondary control, not a second yellow main button', () => {
    const html = renderToStaticMarkup(<AddLineButton>+ Новий рядок</AddLineButton>)
    expect(html).toContain('border-dashed')
    expect(html).not.toMatch(/(^|\s|")bg-yellow-400/)
    expect(html).toContain('type="button"')
    expect(html).toContain('+ Новий рядок')
  })
  it('rare file actions sit behind one menu button (closed by default)', () => {
    const html = renderToStaticMarkup(<MenuButton label="Файли" items={[{ label: 'Імпорт', onClick: () => undefined }]} />)
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('Імпорт')
  })
})

describe('selected tab looks the same everywhere', () => {
  it('first level is solid yellow, never black', () => {
    expect(chipClass(true)).toContain('bg-yellow-400')
    expect(chipClass(true)).not.toContain('bg-gray-900')
    expect(chipClass(false)).toContain('bg-white')
  })
  it('second level is light yellow with a ring, like the Site section tabs', () => {
    expect(subChipClass(true)).toContain('bg-yellow-100')
    expect(subChipClass(true)).toContain('ring-yellow-300')
    expect(subChipClass(false)).not.toContain('bg-gray-900')
  })
})

describe('order items header', () => {
  it('has one labelled import control with a multiple file input and locks both while reading', () => {
    const render = (busy: boolean) => renderToStaticMarkup(<OrderItemsHeader cartBusy={busy} onCartFiles={() => undefined} onPaste={() => undefined} />)
    const ready = render(false), busy = render(true)
    expect(ready.match(/<button /g)).toHaveLength(1)
    expect(ready).toContain('aria-label="Скрин або буфер"')
    expect(ready).toContain('aria-expanded="false"')
    expect(ready).toMatch(/<input [^>]*type="file"[^>]*accept="image\/\*"[^>]*multiple/)
    expect(ready).not.toContain('disabled=""')
    expect(busy).toContain('Розпізнаю')
    expect(busy.match(/disabled=""/g)).toHaveLength(2)
  })
})
