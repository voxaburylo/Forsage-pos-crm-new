import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { removeExtraBarcodeQuestion, visibleExtraBarcodes } from './productExtraBarcodesModel'

// 03.12.2026: код балончика змазки K2 лишився додатковим у щітці K503 — картка показує додаткові коди з кнопкою ✕.
describe('product card extra barcodes', () => {
  it('shows extra codes without the primary one and without repeats (code with the letter «s» stays intact)', () => {
    expect(visibleExtraBarcodes('5906534021649', ['5906534006271', ' 5906534006271 ', '5906534021649', '', null, 'AB-s12'])).toEqual(['5906534006271', 'AB-s12'])
    expect(visibleExtraBarcodes(null, undefined)).toEqual([])
  })

  it('asks before removing and says what stays the same', () => {
    const question = removeExtraBarcodeQuestion('5906534006271', 'Щітка K2 (K503)')
    expect(question).toContain('Прибрати штрихкод 5906534006271 з картки «Щітка K2 (K503)»?')
    expect(question).toContain('Ціни, залишок і артикул не зміняться')
    expect(removeExtraBarcodeQuestion('1', '  ')).toContain('«цей товар»')
  })

  it('the card shows the block for an existing product and keeps the till note after removal', () => {
    const page = readFileSync(new URL('./ProductFormPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('<ProductExtraBarcodes productId={id} productName={form.name} onReleased={syncReleasedNotes} />')
    expect(page).toContain('function syncReleasedNotes(')
    const block = readFileSync(new URL('./ProductExtraBarcodes.tsx', import.meta.url), 'utf8')
    expect(block).toContain("source: 'card'")
    expect(block).toContain('window.confirm(removeExtraBarcodeQuestion(')
  })
})
