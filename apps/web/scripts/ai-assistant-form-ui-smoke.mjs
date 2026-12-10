// 10.12.2026, власник: «зрозумілі кнопки під чатом» і «відповідь бланком, а внизу підтвердити». Справжній екран
// помічника на вигаданих даних (мережу закрито): кнопка «Порядок у назвах» → бланк з усіма рядками й галочками →
// зняти галочку → «Підтвердити (2)» записує лише 2 картки → «Наступні ▸» просить наступну сторінку.
// AI_FORM_SHOTS=<тека> — ще й знімки ПК і телефона.
import assert from 'node:assert/strict'
import path from 'node:path'
import { startFixture } from './ai-invoice-ui-fixture.mjs'
const shots = process.env.AI_FORM_SHOTS || ''
const test = await startFixture(), { page, reset, errors } = test
const response = rows => ({
  reply: 'Підготував бланк: ' + rows.length + ' назви.', usage: { cost_usd: 0.01234 }, provider: 'deepseek',
  actions: [{
    id: 'form-' + rows.length, tool: 'update_products_bulk', title: 'Змінити товари: ' + rows.length, changes: [], count: rows.length,
    columns: ['Артикул', 'Було', 'Стане', 'Категорія'],
    items: rows.map(row => ({ 'Артикул': row.sku, 'Було': row.old, 'Стане': row.next, 'Категорія': row.category })),
    payload: { updates: rows.map(row => ({ product_id: row.id, new_name: row.next })) },
  }],
})
const rows = [
  { id: 'p1', sku: 'W79', old: 'фильтр масл MANN W79 !!! 2шт', next: 'Фільтр масляний MANN W79', category: 'Фільтри' },
  { id: 'p2', sku: 'K503', old: 'щетка стеклоочист 50см Bosch', next: 'Щітка склоочисника Bosch 50 см', category: 'Щітки' },
  { id: 'p3', sku: 'HX5', old: 'масло Shell Helix 5w30 4л.', next: 'Олива Shell Helix 5W-30 4 л', category: 'Оливи' },
]
try {
  await reset()
  await page.evaluate(data => {
    fixture.online = true
    fixture.authState.session.user.app_metadata.role = 'owner'
    fixture.response = data
    fixture.applied = []
    fixture.bridge.catalog.agentFingerprints = async ids => ids.map(id => ({ product_id: id, fingerprint: 'f-' + id, name: 'стара назва ' + id, sku: id, category_id: null }))
    fixture.bridge.catalog.agentApply = async input => { fixture.applied.push(structuredClone(input)); return { updated: input.items.length, skipped: [] } }
  }, response(rows))
  const retry = page.getByRole('button', { name: 'Повторити', exact: true })
  if (await retry.count()) await retry.click()
  await page.locator('[data-ai-quick-actions] button:not([disabled])').first().waitFor()

  // Пʼять кнопок під чатом; «Порядок у назвах» одразу надсилає готове завдання.
  assert.deepEqual(await page.locator('[data-ai-quick-actions] button').allTextContents(),
    ['Розклади по категоріях', 'Порядок у назвах', 'Знайди дублі', 'Назви українською', 'Опис і характеристики'])
  assert.equal(await page.locator('[data-ai-provider-switch] button').count(), 2, 'Власник бачить вибір Claude / DeepSeek')
  await page.getByRole('button', { name: 'Порядок у назвах', exact: true }).click()
  await page.locator('[data-ai-bulk-form]').waitFor()
  assert.match((await page.evaluate(() => fixture.aiCalls[0].message)), /messy_names/)
  // Власник бачить у своїй репліці назву кнопки, а не службове завдання.
  assert.equal(await page.getByText('messy_names').count(), 0)
  await page.locator('.bg-gray-800', { hasText: 'Порядок у назвах' }).waitFor()

  // Бланк: усі рядки, галочки, «Обрано 3 з 3», велика «Підтвердити (3)»; під відповіддю — хто відповів і ціна.
  const form = page.locator('[data-ai-bulk-form]')
  assert.equal(await form.locator('table tbody tr').count(), 3)
  assert.match(await form.locator('[data-ai-bulk-chosen]').textContent(), /Обрано 3 з 3/)
  assert.match(await form.locator('[data-ai-action-primary]').textContent(), /Підтвердити \(3\)/)
  assert.match(await page.locator('[data-ai-reply-meta]').last().textContent(), /DeepSeek · ≈ \$0\.01234/)
  assert.equal(await page.locator('[data-ai-action-view-all]').count(), 0, 'Без окремого вікна «усі рядки»')
  if (shots) await page.screenshot({ path: path.join(shots, '02-form-pc.png') })

  // Зняти галочку з другого рядка — записуються лише 1-й і 3-й.
  await form.locator('table input[aria-label="Рядок 2"]').uncheck()
  assert.match(await form.locator('[data-ai-bulk-chosen]').textContent(), /Обрано 2 з 3/)
  await form.locator('[data-ai-action-primary]').click()
  await page.getByText(/Змінено товарів: 2/).waitFor()
  const applied = await page.evaluate(() => fixture.applied)
  assert.deepEqual(applied.flatMap(call => call.items.map(item => item.product_id)), ['p1', 'p3'])
  assert.equal(await page.locator('[data-ai-bulk-form]').count(), 0, 'Після запису бланк закривається')
  assert.equal(await page.getByText('щетка стеклоочист 50см Bosch').count(), 0, 'Невідмічений рядок не лишається в підсумку')

  // «Наступні ▸» — наступна сторінка тим самим бланком.
  await page.evaluate(data => { fixture.response = data }, response(rows.slice(0, 2)))
  if (shots) await page.screenshot({ path: path.join(shots, '03-applied-next-pc.png') })
  await page.locator('[data-ai-next-page]').click()
  await page.waitForFunction(() => fixture.aiCalls.length === 2)
  assert.equal(await page.evaluate(() => fixture.aiCalls[1].message), 'Далі: наступні товари, так само бланком.')
  // Помічник і далі знає повне завдання першої кнопки (який фільтр брати).
  assert.match(JSON.stringify(await page.evaluate(() => fixture.aiCalls[1].history)), /messy_names/)
  await page.locator('[data-ai-bulk-form]').waitFor()

  // Телефон: картки з галочкою, кнопка «Підтвердити» видна.
  await page.setViewportSize({ width: 390, height: 844 })
  const phone = page.locator('[data-ai-bulk-form]')
  assert.equal(await phone.locator('ol li input[type=checkbox]').count(), 2)
  assert.ok(await phone.locator('[data-ai-action-primary]').isVisible())
  if (shots) {
    await phone.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(shots, '04-form-phone.png') })
  }
  assert.deepEqual(errors, [])
  console.log('AI_FORM_OK: five quick buttons, full form with ticks, unticked row not written, «Наступні ▸» asks the next page, phone cards')
} finally { await test.close() }
