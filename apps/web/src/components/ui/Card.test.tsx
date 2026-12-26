import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Card } from './Card'

it('keeps the colour given by the page and stays white otherwise (26.12.2026)', () => {
  const amber = renderToStaticMarkup(<Card className="mb-4 border-amber-200 bg-amber-50">!</Card>)
  expect(amber).not.toContain('bg-white'); expect(amber).not.toContain('border-gray-100')
  const plain = renderToStaticMarkup(<Card className="space-y-5 border-2 border-t">!</Card>)
  expect(plain).toContain('bg-white'); expect(plain).toContain('border-gray-100')
  // Колір лише при наведенні — не фон картки.
  expect(renderToStaticMarkup(<Card className="hover:bg-gray-50">!</Card>)).toContain('bg-white')
})
