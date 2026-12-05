import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Supplier } from './SupplierQuickPicker'
import { linesWithKnownSuppliers, missingSupplierHints } from './useLineSupplierHints'

// 05.12.2026 (пакет 167): підключення постачальників не прив'язані до карток — поле «Постачальник» лишалось порожнім.
describe('the supplier of an order line is set by the program', () => {
  const suppliers = [{ id: 's-gpl', name: 'Гпл' }, { id: 's-vitol', name: 'Vitol s' }] as Supplier[]
  const line = (over: { supplier_id?: string; supplier_hint?: string }) => ({ supplier_id: '', supplier_hint: '', ...over })

  it('a line with the name from the connection gets the card with the same name («GPL» is «Гпл»)', () => {
    const rows = [line({ supplier_hint: 'GPL' }), line({ supplier_hint: 'Омега' }), line({ supplier_id: 's-vitol', supplier_hint: 'GPL' }), line({})]
    expect(linesWithKnownSuppliers(rows, suppliers)).toEqual([
      { supplier_id: 's-gpl', supplier_hint: '' }, { supplier_id: '', supplier_hint: 'Омега' },
      // Постачальника, якого вибрала людина, не замінюємо.
      { supplier_id: 's-vitol', supplier_hint: 'GPL' }, { supplier_id: '', supplier_hint: '' }])
    // Нічого проставляти — нічого й не міняємо (інакше бланк перемальовувався б по колу).
    expect(linesWithKnownSuppliers([line({ supplier_hint: 'Омега' }), line({})], suppliers)).toBeNull()
  })

  it('names without a card are listed once each — the form creates the card the usual way', () => {
    const rows = [line({ supplier_hint: 'Омега' }), line({ supplier_hint: 'Омега' }), line({ supplier_hint: 'Автотехнікс' }), line({ supplier_hint: 'GPL' }), line({ supplier_id: 'x', supplier_hint: 'Elit s' })]
    expect(missingSupplierHints(rows, suppliers)).toEqual(['Омега', 'Автотехнікс'])
    expect(missingSupplierHints(rows, [...suppliers, { id: 's-o', name: 'OMEGA' }, { id: 's-a', name: 'Автотехникс' }] as Supplier[])).toEqual([])
  })

  it('wiring: the form waits for the supplier list before creating a card, and creates it once per name', () => {
    const form = readFileSync(new URL('./OrderFormPage.tsx', import.meta.url), 'utf8')
    expect(form).toContain('useLineSupplierHints<ItemRow>({ items, setItems, suppliers, ready: suppliersReady, create: createSupplierFromName })')
    const hook = readFileSync(new URL('./useLineSupplierHints.ts', import.meta.url), 'utf8')
    expect(hook).toContain('if (!ready) return')
    expect(hook).toContain('if (tried.current.has(hint)) continue')
  })
})
