import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isDraftOrder } from './orderQueues'

// 11.12.2026 (перевірка вкладки «Замовлення», помилка 5): список вважав чернеткою будь-яке неоформлене замовлення, а
// картка — лише нотатку з телефона; неоформлене замовлення з бланка мало в картці «Зібрати», «Видати клієнту» і
// «Замовлено постачальнику», хоча товар чернетка не бронює.
describe('order card: a draft is the same thing as in the list', () => {
  const card = readFileSync(new URL('./OrderDetailPage.tsx', import.meta.url), 'utf8')

  it('the rule: any order that is not registered yet', () => {
    expect(isDraftOrder({ status: 'lead', source: 'manual', items: [] })).toBe(true)
    expect(isDraftOrder({ status: 'quoted' })).toBe(true)
    expect(isDraftOrder({ status: 'new' })).toBe(false)
  })

  it('the card takes the rule of the list, not its own', () => {
    expect(card).toContain('const isDraft     = isDraftOrder(order)')
    expect(card).not.toContain("order.source === 'mobile_draft'")
  })

  it('a draft has no picking, hand-over or line state buttons', () => {
    expect(card).toContain('!terminal && !isDraft && <HandOverOrderButton')
    expect(card).toContain('hasPendingWarehouseItems && !terminal && !isDraft && (')
    expect(card).toContain('serverActionsReady && !isDraft ? (ITEM_STATUS_ACTIONS')
    expect(card).toContain('!terminal && !isDraftOrder(order)')
  })
})
