import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OrderNewButton } from './OrderNewButton'
import { OrderVinPhotoButton } from './OrderVinPhotoButton'

// 06.12.2026, огляд зручності: «Фото VIN / техпаспорта» 36 пікселів, «Нове замовлення» — 28 у сірій рамці.
describe('orders list header buttons', () => {
  it('both buttons are the same height', () => {
    const html = renderToStaticMarkup(<OrderNewButton onOpen={() => undefined} />)
    expect(html).toContain('h-9')
    expect(html).toContain('title="Нове замовлення"')
    const page = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8')
    const photo = renderToStaticMarkup(<OrderVinPhotoButton loading={false} onPhoto={async () => undefined} />)
    expect(photo).toContain('h-9')
    expect(photo).toContain('VIN з фото')
    expect(photo).toContain('capture="environment"')
    expect(page).toContain('<OrderVinPhotoButton loading=')
    expect(page).toContain('<OrderNewButton onOpen=')
    expect(page).not.toContain('rounded-xl bg-gray-50 p-0.5')
  })
  it('keeps the photo button disabled while reading the VIN', () => {
    const photo = renderToStaticMarkup(<OrderVinPhotoButton loading onPhoto={async () => undefined} />)
    expect(photo).toContain('aria-busy="true"')
    expect(photo).toContain('disabled=""')
    expect(photo).toContain('Розпізнаю…')
  })
})
