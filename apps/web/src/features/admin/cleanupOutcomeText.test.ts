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

  // 08.12.2026, власник: «Більша ціна, сума» — замінює правило 03.12 (стара дешева картка давала стару ціну).
  it('new rule (till 08.12+): the bigger sale price and the summed stock', () => {
    const text = cleanupOutcomeText({ quantity_before: [2, 3], quantity_after: 5,
      fresh: { product_id: 'a', name: 'Фільтр', label: 'останній рух 07.12.2026', retail_price: 31500, purchase_price: 15000, quantity: 5, price_product_id: 'b', price_name: 'Фільтр Mobis', rule: 'max_price_sum' } })
    expect(text.quantity).toBe('Кількість у картках: 2 + 3. Залишиться 5 — сума залишків.')
    expect(text.price).toMatch(/^Ціна продажу після обʼєднання — більша з карток \(«Фільтр Mobis»\): 315,00.*закупка 150,00/)
  })

  it('the screens describe the 08.12 rule: the bigger price and summed stock, no more «from the fresher card»', () => {
    expect(tidyStepText.duplicates.what).toContain('більша з карток')
    expect(tidyStepText.duplicates.what).toContain('сума залишків')
    expect(tidyStepText.duplicates.what).not.toContain('зі свіжішої картки')
    const page = readFileSync(path.join(__dirname, 'CatalogCleanupPage.tsx'), 'utf8')
    expect(page).toContain('ціна продажу — більша з карток, кількість — сума залишків')
    expect(readFileSync(path.join(__dirname, '../ai/AiAssistantPage.tsx'), 'utf8')).not.toContain('Ціна й кількість — зі свіжішої картки')
  })
})
