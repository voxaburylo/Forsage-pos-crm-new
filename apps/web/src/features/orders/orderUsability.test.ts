import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// 05.12.2026: огляд зручності замовлень і збірки на копії каси (слово власника «Роби все»).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('order and picking usability review', () => {
  it('the order card shows a picked stock item as «Зібрано» and does not repeat the same status twice', () => {
    const card = read('./OrderDetailPage.tsx')
    expect(card).toContain("if (isPickedStock(item)) return 'Зібрано'")
    expect(card).toContain('{stage && stage.label !== conf.label && <span title={stage.hint} data-order-stage>')
  })

  it('a customer without cars takes one line in the order form on a PC; the phone does not scold an empty form', () => {
    const form = read('./OrderFormPage.tsx')
    expect(form).toContain('<OrderNoVehicleRow onAdd={() => setShowAddVehicle(true)} onSkip={() => handleVehicleSelect(null)} />')
    expect(form).toContain('{!isDesktop && !hasValidItems && items.length > 0 && (')
  })

  it('picking: no red «Комірка не вказана», explanations folded on the phone', () => {
    expect(read('../inventory/PickingWarehouseItems.tsx')).not.toContain('Комірка не вказана')
    const picking = read('../inventory/WarehousePicking.tsx')
    expect(picking).toContain('<PickingIntro>')
    expect(picking).toContain('<div className="max-sm:hidden"><PickingSteps active={isFinished ? 3 : 2} /></div>')
    expect(read('../inventory/PickingIntro.tsx')).toContain('Як працює збірка')
  })
})
