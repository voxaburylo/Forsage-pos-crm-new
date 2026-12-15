import { expect, it, vi } from 'vitest'
import { normalizeScanCode, isNotFoundError, focusInventorySearch } from './inventoryScanInput'

it('keeps article letters and removes scanner control characters', () => {
  expect(normalizeScanCode(' s12-3\r\n')).toBe('s12-3')
  expect(isNotFoundError(new Error('Товар не знайдено за кодом'))).toBe(true)
  expect(isNotFoundError(Object.assign(new Error('Ревізія не активна'), { status: 404 }))).toBe(false)
})

it('refocuses after a scan without interrupting an edit or a dialog', () => {
  const focus = vi.fn()
  const input = { isConnected: true, closest: () => null, ownerDocument: { activeElement: { closest: () => ({}) } }, focus }
  focusInventorySearch(input as unknown as HTMLInputElement)
  expect(focus).not.toHaveBeenCalled()
  input.ownerDocument.activeElement.closest = () => false
  focusInventorySearch(input as unknown as HTMLInputElement)
  expect(focus).toHaveBeenCalledWith({ preventScroll: true })
})
