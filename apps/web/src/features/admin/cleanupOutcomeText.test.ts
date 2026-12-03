import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanupOutcomeText } from './catalogCleanupModel'
import { tidyStepText } from './catalogTidyModel'

// 03.12.2026, власник: «обʼєднані задвоєння — ціну беремо з більш свіжої, кількість також; усе інше перевіримо інвентаризацією».
describe('merge confirmation says what will remain', () => {
  it('new till: stock and price of the fresher card, the rest is not added', () => {
    const text = cleanupOutcomeText({ quantity_before: [2, 3], quantity_after: 3,
      fresh: { product_id: 'b', name: 'Олива 1л', label: 'останній рух 02.12.2026', retail_price: 16000, purchase_price: 11000, quantity: 3, price_product_id: 'b', price_name: 'Олива 1л' } })
    expect(text.quantity).toBe('Кількість у картках: 2, 3. Залишиться 3 — як у свіжішій картці «Олива 1л» (останній рух 02.12.2026). Інші залишки не додаються; перевірте ревізією.')
    expect(text.price).toMatch(/^Ціна після обʼєднання — зі свіжішої картки: продаж 160,00.*закупка 110,00/)
  })

  it('names the card the price came from when the freshest card has no price', () => {
    const text = cleanupOutcomeText({ quantity_before: [2, 0.125], quantity_after: 0.125,
      fresh: { product_id: 'n', name: 'Нова', label: 'руху на складі не було', retail_price: 16000, purchase_price: 11000, quantity: 0.125, price_product_id: 'o', price_name: 'Стара' } })
    expect(text.price).toContain('де ціна вказана («Стара»)')
  })

  it('an older till (no «fresh» in the answer) keeps the old wording: the web can be newer than the till', () => {
    expect(cleanupOutcomeText({ quantity_before: [2, 3], quantity_after: 5 })).toEqual({ quantity: 'Облікова кількість: 2 + 3 = 5.', price: null })
  })

  it('the screens no longer promise summed stock or the higher price', () => {
    expect(tidyStepText.duplicates.what).toContain('зі свіжішої картки')
    expect(tidyStepText.duplicates.what).not.toMatch(/складаються|більша з карток/)
    const page = readFileSync(path.join(__dirname, 'CatalogCleanupPage.tsx'), 'utf8')
    expect(page).not.toContain('облікові залишки складаються')
    expect(readFileSync(path.join(__dirname, '../ai/AiAssistantPage.tsx'), 'utf8')).not.toContain('Облікова кількість — сума карток')
  })
})
