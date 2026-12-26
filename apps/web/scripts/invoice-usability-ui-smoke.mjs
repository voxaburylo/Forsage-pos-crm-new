// Real invoice UI; synthetic documents only. No shop database or external calls.
import assert from 'node:assert/strict'
import { startFixture, require } from './ai-invoice-ui-fixture.mjs'
const XLSX = require('xlsx')

const test = await startFixture()
const { page, reset, paste, openTable, getDraft, errors } = test
const selected = process.argv[2]
const cases = []
function scenario(name, run) { if (!selected || selected === name) cases.push([name, run]) }

scenario('draft', async () => {
  await reset()
  await page.evaluate(() => {
    const product = { id: 'p', name: 'Товар із чернетки', sku: 'OLD', barcode: '', unit: 'шт', retail_price: 15000, purchase_price: 10000, category_id: null }
    sessionStorage.setItem('invoice-test-record', JSON.stringify({ id: 'existing', supplier_id: 'supplier', invoice_number: 'DRAFT', status: 'draft', total: 20000, paid_amount: 5000, notes: '', edit_revision: 'r3', items: [{ id: 'line', product_id: 'p', qty: 2, purchase_price: 10000, total: 20000, product }] }))
    sessionStorage.setItem('start-route', '/suppliers/invoices/existing/edit')
  })
  await page.reload()
  await page.locator('input[data-invoice-quantity]:visible').waitFor()
  const sale = page.locator('input[data-invoice-price=retail]:visible').first()
  const purchase = page.locator('input[data-invoice-price=purchase]:visible').first()
  await sale.fill('125,50')
  await purchase.fill('95')
  await purchase.blur()
  await page.waitForFunction(() => document.querySelector('input[data-invoice-price=retail]').value === '125.50')
  assert.equal(await sale.inputValue(), '125.50', 'A cheaper delivery must not overwrite the manually lowered price')
  assert.equal(await page.getByRole('button', { name: '+ Новий рядок', exact: true }).count(), 1, 'Existing draft retains add-row control')
  assert.equal(await page.getByRole('button', { name: 'Файл', exact: true }).count(), 1)
  assert.equal(await page.getByText('Групова націнка:', { exact: true }).count(), 1)
  assert.equal(await page.getByText('💵 Оплата постачальнику', { exact: true }).count(), 0, 'Paid draft cannot repeat initial payment')
  await page.getByRole('button', { name: '+ Новий рядок', exact: true }).click()
  await page.getByPlaceholder('Назва товару', { exact: true }).filter({ visible: true }).nth(1).fill('Тимчасовий рядок')
  await page.getByRole('button', { name: 'Видалити рядок', exact: true }).filter({ visible: true }).nth(1).click()
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').count(), 1)
  await page.getByRole('button', { name: 'Буфер', exact: true }).click()
  await page.getByPlaceholder('Вставте скопійовану таблицю', { exact: false }).fill('NEW-1\tНовий товар\t3\t25')
  await page.getByRole('button', { name: 'Імпортувати дані', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('input[data-invoice-quantity]').length === 4)
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').first().inputValue(), '2')
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').last().inputValue(), '3')
  // 22.12.2026 (єдина сітка): імпортований рядок без ціни одразу отримує ціну за єдиним правилом — без рядка сітки +30% і вгору до 5 грн: 25 → 35.
  const importedSale = page.locator('input[data-invoice-price=retail]:visible').last()
  await page.waitForFunction(() => { const all = [...document.querySelectorAll('input[data-invoice-price=retail]')].filter(el => el.offsetParent); return Number(String(all.at(-1)?.value).replace(',', '.')) === 35 })
  // Ціну продажу зрівняли із закупкою — націнки немає: проведення питає підтвердження (правило 11.11.2026).
  await importedSale.fill('25')
  await importedSale.blur()
  let markupWarning = ''
  page.once('dialog', dialog => { markupWarning = dialog.message(); void dialog.accept() })
  await page.getByRole('button', { name: 'Провести', exact: true }).click()
  await page.waitForFunction(() => fixture.writes.length === 1)
  assert.match(markupWarning, /націнку не зроблено/, 'Posting without markup asks for confirmation')
  const body = await page.evaluate(() => fixture.writes[0])
  assert.equal(body.invoice_id, 'existing')
  assert.equal(body.expected_revision, 'r3')
  assert.equal(body.items.length, 2)
  assert.equal(body.items[0].product_id, 'p')
  assert.equal(body.items[0].purchase_price, 9500)
  assert.equal(body.items[0].retail_price, 12550)
  assert.deepEqual(body.items[0].manual_retail, { product_id: 'p', price: 12550 })
  assert.equal(body.items[1].purchase_price, 2500)
  assert.deepEqual(body.payments, [])
})

scenario('viewport', async () => {
  await reset()
  const rows = Array.from({ length: 35 }, (_, i) => ['Товар ' + i, 'VIEW-' + i, 1, 100])
  await paste('Назва\tАртикул\tКількість\tЦіна\n' + rows.map(row => row.join('\t')).join('\n'))
  await openTable()
  const post = page.getByRole('button', { name: 'Провести', exact: true })
  await post.waitFor()
  for (const zoom of [1, 1.25, 1.5]) {
    await page.setViewportSize({ width: Math.floor(1366 / zoom), height: Math.floor(768 / zoom) })
    for (const fraction of [0, 0.5, 1]) {
      await page.evaluate(f => { const pane = document.getElementById('test-scroll'); pane.scrollTop = (pane.scrollHeight - pane.clientHeight) * f }, fraction)
      const box = await post.boundingBox()
      assert.ok(box && box.y >= 0 && box.y + box.height <= 768 / zoom, `Existing invoice action stays visible at ${zoom * 100}% scroll ${fraction}`)
      assert.equal(await post.evaluate(button => { const r = button.getBoundingClientRect(); return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }), true)
    }
    await page.getByPlaceholder('Назва товару', { exact: true }).filter({ visible: true }).last().scrollIntoViewIfNeeded()
    assert.equal(await page.getByPlaceholder('Назва товару', { exact: true }).filter({ visible: true }).last().evaluate(input => { const r = input.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === input }), true, 'Footer does not hide the last editable line')
  }
  assert.equal(await page.evaluate(() => fixture.writes.length), 0)
  await page.setViewportSize({ width: 1366, height: 900 })
})

scenario('keyboard', async () => {
  await reset()
  await page.evaluate(() => sessionStorage.setItem('start-route', '/suppliers/invoices/new?fresh=keyboard'))
  await page.reload()
  const search = page.getByPlaceholder('Знайти існуючий товар за назвою, артикулом або штрихкодом...')
  await search.fill('WX WA9428'); await search.press('Enter'); await page.waitForTimeout(450)
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').count(), 0, 'Unresolved text Enter cannot create a new product line')
  assert.equal(await search.inputValue(), 'WX WA9428')
  await page.evaluate(() => { fixture.searchResults = [{ id: 'known', name: 'Точний товар', sku: 'WA9428', barcode: '2000177521924', unit: 'шт', retail_price: 15000, purchase_price: 10000 }] })
  await search.fill('2000177521924'); await page.waitForTimeout(400)
  await search.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true })
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').count(), 0, 'IME Enter is not a selection')
  await search.press('Enter'); await page.locator('input[data-invoice-quantity]:visible').waitFor()
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').count(), 1)
  await page.getByPlaceholder('Немає', { exact: true }).filter({ visible: true }).press('Enter')
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(() => fixture.writes.length), 0, 'Enter in a numeric/text field cannot post the invoice')
  await search.fill('немає'); await page.waitForTimeout(400); await search.press('ArrowDown')
  assert.match(await page.locator(':focus').innerText(), /^Точний товар\s+WA9428/)
  await page.locator(':focus').press('Enter')
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').inputValue(), '2', 'Explicit keyboard result choice increments the existing line once')
})

// 24.12.2026, огляд приходу (пакет 253): два скани поспіль, ціна після Enter, набір кількості, повернення рядка, незнайдений код.
// 24.12.2026: оплата скасованої накладної лежить авансом — нова накладна закривається з нього, решта грошей окремо.
scenario('advance', async () => {
  await reset()
  await page.evaluate(() => { sessionStorage.setItem('advance', JSON.stringify([{ supplier_id: 'supplier', amount: 200000 }])); sessionStorage.setItem('start-route', '/suppliers/invoices/new?fresh=advance') })
  await page.reload()
  const search = page.getByPlaceholder('Знайти існуючий товар за назвою, артикулом або штрихкодом...')
  await search.waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Постачальник')
  await page.keyboard.type('тест'); await page.getByRole('option', { name: /Постачальник тест/ }).waitFor(); await page.keyboard.press('Enter')
  await page.evaluate(() => { fixture.searchResults = [{ id: 'a', name: 'Фільтр', sku: 'FS-1', barcode: '4820000000017', unit: 'шт', retail_price: 30000, purchase_price: 20000 }] })
  await search.focus(); await page.keyboard.type('4820000000017'); await page.keyboard.press('Enter')
  const qty = page.locator('input[data-invoice-quantity]:visible').first()
  await qty.waitFor(); await qty.focus(); await page.keyboard.type('8'); await page.keyboard.press('Enter')
  const bar = page.locator('[data-invoice-bar-total]'), tick = page.getByRole('checkbox', { name: /Зарахувати аванс/ })
  await page.waitForFunction(() => /з авансу/.test(document.querySelector('[data-invoice-bar-total]')?.innerText ?? ''))
  assert.doesNotMatch(await bar.innerText(), /у борг/)
  await tick.uncheck(); assert.match(await bar.innerText(), /у борг/); assert.doesNotMatch(await bar.innerText(), /з авансу/)
  await tick.check()
  await page.getByRole('button', { name: 'Провести', exact: true }).click()
  await page.waitForFunction(() => fixture.writes.length === 1)
  assert.deepEqual(await page.evaluate(() => fixture.writes[0].payments.map(({ amount, fund_source, payment_method, shift_id }) => ({ amount, fund_source, payment_method, shift_id }))),
    [{ amount: 160000, fund_source: 'supplier_advance', payment_method: 'transfer', shift_id: null }])
  await page.evaluate(() => sessionStorage.removeItem('advance'))
})
scenario('receiving', async () => {
  await reset()
  await page.evaluate(() => sessionStorage.setItem('start-route', '/suppliers/invoices/new?fresh=receiving'))
  await page.reload()
  const search = page.getByPlaceholder('Знайти існуючий товар за назвою, артикулом або штрихкодом...')
  const qty = page.locator('input[data-invoice-quantity]:visible')
  await search.waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Постачальник')
  assert.equal(await page.getByRole('listbox', { name: 'Постачальники' }).count(), 0, 'The supplier list does not cover the form by itself')
  await page.keyboard.type('тест'); await page.getByRole('option', { name: /Постачальник тест/ }).waitFor(); await page.keyboard.press('Enter')
  assert.equal(await page.getByRole('combobox', { name: 'Постачальник', exact: true }).inputValue(), 'Постачальник тест')
  await page.evaluate(() => { fixture.searchResults = [
    { id: 'a', name: 'Перший товар', sku: 'AUTO-1', barcode: '4820000000017', unit: 'шт', retail_price: 15000, purchase_price: 10000 },
    { id: 'b', name: 'Другий товар', sku: 'B-2', barcode: '4820000000024', unit: 'шт', retail_price: 25000, purchase_price: 20000 }] })
  await search.focus()
  for (const code of ['4820000000017', '4820000000024', '4820000000024']) {
    await page.keyboard.type(code); await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-invoice-search') && !document.activeElement.value)
  }
  assert.deepEqual(await qty.evaluateAll(inputs => inputs.map(input => input.value)), ['1', '2'], 'Scans go one after another, never into the quantity')
  assert.equal(await page.getByPlaceholder('Артикул', { exact: true }).filter({ visible: true }).first().inputValue(), '', 'The service code is not shown')
  // Сканер спрацював, коли курсор стояв у кількості.
  await qty.first().focus(); await page.keyboard.type('4820000000024'); await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-invoice-search'))
  assert.deepEqual(await qty.evaluateAll(inputs => inputs.map(input => input.value)), ['1', '3'])
  await qty.first().focus(); await page.keyboard.type('4')
  assert.equal(await qty.first().inputValue(), '4', 'Typing replaces the quantity')
  // Незнайдений код переходить у новий рядок; Enter після закупки приводить у «Продаж» уже з ціною.
  await page.evaluate(() => { fixture.searchResults = [] })
  await search.fill('NEW-77'); await search.press('Enter')
  await page.waitForFunction(() => fixture.warnings.some(text => text.includes('не знайдено')))
  await page.getByRole('button', { name: '+ Новий рядок', exact: true }).click()
  await qty.nth(2).waitFor()
  assert.equal(await page.getByPlaceholder('Артикул', { exact: true }).filter({ visible: true }).nth(2).inputValue(), 'NEW-77')
  await page.getByPlaceholder('Назва товару', { exact: true }).filter({ visible: true }).nth(2).fill('Новий товар')
  const purchase = page.locator('input[data-invoice-price=purchase]:visible').nth(2)
  await purchase.click(); await page.keyboard.type('200', { delay: 15 }); await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.activeElement?.dataset.invoicePrice === 'retail' && document.activeElement.value === '260.00')
  await page.keyboard.press('Enter')
  assert.equal(await qty.count(), 4, 'A finished new article continues with the next new row')
  await page.getByRole('button', { name: 'Видалити рядок', exact: true }).filter({ visible: true }).nth(1).click()
  assert.equal(await qty.count(), 3)
  await page.evaluate(() => fixture.toastAction.onClick())
  await page.waitForFunction(() => [...document.querySelectorAll('input[data-invoice-quantity]')].filter(input => input.offsetParent).length === 4)
  assert.equal(await qty.nth(1).inputValue(), '3', 'The removed row returns to its place')
  assert.match(await page.locator('[data-invoice-bar-total]').innerText(), /Разом.*у борг/s)
  assert.equal(await page.evaluate(() => fixture.writes.length), 0)
  // Кількість і ціни — на екрані без прокрутки вбік.
  await page.setViewportSize({ width: 1366, height: 900 })
  const sale = await page.locator('input[data-invoice-price=retail]:visible').first().boundingBox()
  assert.ok(sale && sale.x + sale.width <= 1366, 'The sale price fits a 1366 px screen')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, 'No sideways scroll on the phone')
  await page.setViewportSize({ width: 1366, height: 900 })
})

// 26.12.2026 (власник: «скануємо, і в Autotechnics є штрих-код — назву і ціну підтягує»).
scenario('barcode', async () => {
  await reset()
  await page.evaluate(() => sessionStorage.setItem('start-route', '/suppliers/invoices/new?fresh=barcode'))
  await page.reload()
  const search = page.locator('input[data-invoice-search]')
  await search.waitFor()
  await page.evaluate(() => {
    const article = (number, brand, name) => ({ number, number_code: number.replace(/[^A-Z0-9]/g, ''), brand, name, supplier: 'Автотехнікс' })
    const known = {
      '4041248999844': { articles: [article('218.580', 'ELRING', 'Кільце гумове')], product_ids: [] },
      '4059923115243': { articles: [article('802 462', 'SACHS', 'Опора амортизатора')], product_ids: ['card'] },
      '0001107077': { articles: [article('A0001107077', 'ADE', 'Стартер'), article('R0001107077', 'ADE', 'Стартер')], product_ids: [] },
      '5012759380048': { articles: [article('TA2092', 'DELPHI', 'Тяга рульова')], product_ids: [] },
    }
    fixture.cards = [{ id: 'card', name: 'Опора SACHS 802462', sku: '802462', barcode: '', unit: 'шт', retail_price: 90000, purchase_price: 80000, category_id: null, additional_barcodes: [] }]
    fixture.apiGet = async path => {
      const [, kind, code] = /supplier-offers\/([a-z-]+)\?q=(\d+)/.exec(path)
      if (kind === 'by-barcode') { await new Promise(r => setTimeout(r, fixture.slow || 0)); return { data: known[code] ? { barcode: code, ...known[code] } : null } }
      await new Promise(r => setTimeout(r, 150))
      return { data: { barcode: code, offers: [code === '4041248999844' ? { purchase_price: 15920, retail_price: 22000 } : { retail_price: 5 }] } }
    }
  })
  const scan = async code => { await search.focus(); await page.keyboard.type(code, { delay: 5 }); await page.keyboard.press('Enter') }
  const rows = page.locator('tbody [data-invoice-row]')
  const value = (row, selector) => rows.nth(row).locator(selector).first().inputValue()
  const qty = () => rows.locator('input[data-invoice-quantity]').evaluateAll(inputs => inputs.map(input => input.value))
  const count = number => page.waitForFunction(n => document.querySelectorAll('tbody [data-invoice-row]').length === n, number)
  const warned = text => page.waitForFunction(t => fixture.warnings.some(message => message.includes(t)), text)
  await scan('4041248999844')
  await page.waitForFunction(() => document.querySelector('tbody input[data-invoice-price=purchase]')?.value === '159.20')
  assert.equal(await value(0, '[placeholder="Назва товару"]'), 'Кільце гумове ELRING 218.580')
  assert.equal(await value(0, '[placeholder="Артикул"]'), '218.580')
  assert.equal(await value(0, 'input[data-invoice-price=retail]'), '220.00')
  assert.equal(await search.inputValue(), '', 'The field is ready for the next scan')
  assert.equal(await search.evaluate(input => input === document.activeElement), true, 'The cursor stays in the search')
  // Друга така сама коробка — кількість, а не другий рядок.
  await scan('4041248999844')
  await page.waitForFunction(() => document.querySelector('tbody input[data-invoice-quantity]').value === '2')
  assert.equal(await rows.count(), 1)
  // Товар уже є в нас (з іншим штрихкодом) — береться наша картка, другої такої самої не буде.
  await scan('4059923115243')
  await count(2)
  assert.equal(await value(1, '[placeholder="Назва товару"]'), 'Опора SACHS 802462')
  assert.equal(await value(1, 'input[data-invoice-price=purchase]'), '800.00')
  // Один код у двох товарів і невідомий код — рядка не додаємо, пояснюємо.
  await scan('0001107077')
  await warned('A0001107077, R0001107077')
  await scan('9999999999994')
  await warned('9999999999994» не знайдено')
  await page.waitForFunction(() => document.querySelector('input[data-invoice-search]').value === '9999999999994') // набране перейде в новий рядок
  assert.equal(await rows.count(), 2)
  // Поки чекаємо відповідь, сканують далі: жоден скан не губиться, а однакові складаються.
  await page.evaluate(() => { fixture.slow = 400 })
  await scan('5012759380048')
  await scan('4041248999844')
  await scan('5012759380048')
  await count(3)
  const quantities = expected => page.waitForFunction(want => JSON.stringify([...document.querySelectorAll('tbody [data-invoice-row] input[data-invoice-quantity]')].map(input => input.value)) === want, JSON.stringify(expected))
  await quantities(['3', '1', '2'])
  assert.deepEqual(await qty(), ['3', '1', '2'])
  // Повільний пошук і сканер без пауз: код забирається з поля одразу, кількість не губиться.
  await page.evaluate(() => { fixture.slowSearch = 250 })
  for (const code of ['4041248999844', '4059923115243', '4041248999844', '5012759380048', '4059923115243']) await scan(code)
  await quantities(['5', '3', '3'])
  assert.equal(await rows.count(), 3)
  assert.equal(await search.inputValue(), '')
  await page.evaluate(() => { fixture.slowSearch = 0 })
  // Закупку цьому працівникові не показують — рядок є, ціну вписують з накладної.
  await warned('впишіть закупку')
  assert.equal(await value(2, '[placeholder="Назва товару"]'), 'Тяга рульова DELPHI TA2092')
  // Штрихкод у порожньому рядку заповнює його.
  await search.fill('')
  await page.evaluate(() => { fixture.slow = 0 })
  await page.getByRole('button', { name: '+ Новий рядок', exact: true }).click()
  await count(4)
  const barcode = rows.nth(3).locator('input[aria-label="Штрихкод"]')
  await page.waitForFunction(() => document.querySelectorAll('tbody [data-invoice-row]')[3].contains(document.activeElement)) // курсор уже в новому рядку
  // Код набирають із паузою: програма вже шукає неповний — повний код усе одно має спрацювати.
  await page.evaluate(() => { fixture.slow = 500 })
  await barcode.focus(); await page.keyboard.type('404124899984'); await page.waitForTimeout(400)
  await page.keyboard.type('4'); await page.keyboard.press('Enter')
  await page.waitForFunction(() => { const row = document.querySelectorAll('tbody [data-invoice-row]')[3]
    return row.querySelector('[placeholder="Назва товару"]').value === 'Кільце гумове ELRING 218.580' && row.querySelector('input[data-invoice-price=purchase]').value === '159.20' })
  // Рядок, у якому вже є назва, штрихкод не перейменовує.
  await page.getByRole('button', { name: '+ Новий рядок', exact: true }).click()
  await count(5)
  await rows.nth(4).locator('[placeholder="Назва товару"]').fill('Своя назва')
  await rows.nth(4).locator('input[aria-label="Штрихкод"]').fill('5012759380048')
  await page.waitForTimeout(700)
  assert.equal(await value(4, '[placeholder="Назва товару"]'), 'Своя назва')
  assert.equal(await value(4, '[placeholder="Артикул"]'), '')
  if (process.env.FORSAGE_SHOT) await page.screenshot({ path: process.env.FORSAGE_SHOT })
})

scenario('retry', async () => {
  await reset()
  await paste('Назва\tАртикул\tКількість\tЦіна\nТовар повтору\tTRY\t2\t100')
  await openTable()
  await page.waitForFunction(() => !document.querySelector('button[type=submit]').disabled)
  await page.evaluate(() => { fixture.failPreview = true })
  await page.locator('input[data-invoice-quantity]:visible').fill('3')
  await page.getByRole('alert').filter({ hasText: 'Preview unavailable' }).waitFor()
  const retry = page.getByRole('button', { name: 'Повторити перевірку', exact: true })
  assert.equal(await retry.count(), 1, 'Failed match exposes existing-action retry without editing a row')
  assert.equal(await retry.isEnabled(), true)
  assert.equal(await page.getByRole('status').count(), 0, 'Failure is not endless pending')
  const before = await page.evaluate(() => fixture.previewCalls.length)
  await retry.evaluate(button => { button.click(); button.click() })
  await page.waitForFunction(n => fixture.previewCalls.length === n + 1, before)
  await page.getByRole('alert').filter({ hasText: 'Preview unavailable' }).waitFor()
  await page.waitForTimeout(700)
  assert.equal(await page.evaluate(() => fixture.previewCalls.length), before + 1, 'No automatic retry storm or double-click duplicate')
  await page.evaluate(() => { fixture.failPreview = false })
  await retry.click()
  await page.waitForFunction(() => document.querySelector('button[type=submit]').textContent === 'Провести' && !document.querySelector('button[type=submit]').disabled)
  assert.equal((await getDraft()).items[0].qty, 3)
  assert.equal((await getDraft()).items[0].purchase_price, 10000)
  assert.equal(await page.evaluate(() => fixture.writes.length), 0, 'Successful retry does not auto-post')
})

scenario('clipboard', async () => {
  await reset()
  await page.evaluate(() => sessionStorage.setItem('start-route', '/suppliers/invoices/new?fresh=clipboard'))
  await page.reload()
  await page.getByRole('button', { name: 'Буфер', exact: true }).click()
  await page.getByPlaceholder('Вставте скопійовану таблицю', { exact: false }).fill('Закупівля\tНазва\tКількість\tАртикул\tЦіна продажу\tКомірка\n125,50\tТовар тест\t1,250\t00012\t190,00\tA-3')
  await page.getByRole('button', { name: 'Імпортувати дані', exact: true }).click()
  await page.locator('input[data-invoice-quantity]:visible').first().waitFor()
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').count(), 1, 'Column headings are not products')
  assert.equal(await page.getByPlaceholder('Назва товару', { exact: true }).filter({ visible: true }).inputValue(), 'Товар тест')
  assert.equal(await page.getByPlaceholder('Артикул', { exact: true }).filter({ visible: true }).inputValue(), '00012')
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').inputValue(), '1.25')
  assert.equal(await page.locator('input[data-invoice-price=purchase]:visible').inputValue(), '125.50')
  assert.equal(await page.locator('input[data-invoice-price=retail]:visible').inputValue(), '190.00')
  // 24.11.2026: поле «Розн. ціна» стислося до нуля від загального правила оболонки — ціну не можна було ввести.
  // У програмі накладна живе в робочій області оболонки (.app-main) — тут її немає, тож ставимо клас самі.
  await page.evaluate(() => document.getElementById('root').classList.add('app-main'))
  for (const [field, min] of [['purchase', 50], ['retail', 80]]) {
    const box = await page.locator('input[data-invoice-price=' + field + ']:visible').boundingBox()
    assert.ok(box && box.width >= min, 'Поле ціни (' + field + ') має бути достатньо широким, а воно ' + Math.round(box?.width ?? 0) + 'px')
  }
  await page.evaluate(() => document.getElementById('root').classList.remove('app-main'))
  assert.equal(await page.getByPlaceholder('Немає', { exact: true }).filter({ visible: true }).inputValue(), 'A-3')
  const bad = 'Назва\tКількість\tЗакупівля\nКлюч\tпомилка\t120'
  await page.getByPlaceholder('Вставте скопійовану таблицю', { exact: false }).fill(bad)
  await page.getByRole('button', { name: 'Імпортувати дані', exact: true }).click()
  await page.waitForFunction(() => fixture.errors.some(error => error.includes('кількість')))
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').count(), 1, 'Bad input does not append a partial/default row')
  assert.equal(await page.getByPlaceholder('Вставте скопійовану таблицю', { exact: false }).inputValue(), bad)
})

scenario('timeout', async () => {
  await reset()
  await paste('Назва\tАртикул\tКількість\tЦіна\nТовар очікування\tWAIT\t2\t100')
  await openTable()
  await page.waitForFunction(() => !document.querySelector('button[type=submit]').disabled)
  await page.clock.install()
  try {
    await page.evaluate(() => {
      fixture.normalPreview = fixture.bridge.supply.previewInvoiceFromAi
      fixture.bridge.supply.previewInvoiceFromAi = async ({ rows }) => {
        fixture.hangingRows = rows
        return new Promise(resolve => { fixture.finishLatePreview = resolve })
      }
    })
    await page.locator('input[data-invoice-quantity]:visible').fill('4')
    await page.clock.runFor(250)
    await page.clock.runFor(30_001)
    const retry = page.getByRole('button', { name: 'Повторити перевірку', exact: true })
    assert.equal(await retry.isEnabled(), true)
    assert.equal(await page.getByRole('status').count(), 0)
    await page.evaluate(() => { fixture.bridge.supply.previewInvoiceFromAi = fixture.normalPreview })
    await retry.click()
    await page.clock.runFor(500)
    await page.getByRole('button', { name: 'Провести', exact: true }).waitFor()
    await page.evaluate(() => fixture.finishLatePreview(fixture.hangingRows.map(row => ({ name: row.name, source_name: row.name, brand: '', product_id: null, status: 'review', reason: 'Застаріла відповідь', candidates: [], validation_errors: ['Застаріла відповідь'] }))))
    await page.clock.runFor(500)
    assert.equal(await page.locator('[data-ai-issue]').count(), 0, 'Late timed-out answer cannot override successful retry')
    assert.equal(await page.locator('input[data-invoice-quantity]:visible').inputValue(), '4')
    assert.equal(await page.evaluate(() => fixture.writes.length), 0)
  } finally { await page.clock.resume() }
})

scenario('workbook', async () => {
  await reset()
  await page.evaluate(() => sessionStorage.setItem('start-route', '/suppliers/invoices/new?fresh=workbook'))
  await page.reload()
  await page.getByRole('button', { name: 'Файл', exact: true }).click()
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Накладна № TEST'], ['Постачальник', 'Тест']]), 'Титул')
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Назва', 'Кількість', 'Ціна'], ['Ключ другий аркуш', 2, 10]]), 'Товари')
  async function upload() { await page.locator('#file-import').setInputFiles({ name: 'test.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) }) }
  await upload()
  await page.getByRole('dialog').waitFor()
  assert.equal(await page.getByRole('dialog').getByRole('alert').count(), 0)
  await page.getByRole('button', { name: 'Додати 1 позицій у накладну', exact: true }).click()
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').count(), 1)
  assert.equal(await page.getByPlaceholder('Назва товару', { exact: true }).filter({ visible: true }).inputValue(), 'Ключ другий аркуш')
  assert.equal(await page.evaluate(() => fixture.writes.length), 0)
  // 01.12.2026: незнайомий другий аркуш більше не зупиняє файл — у вікні видно всі аркуші вкладками, нічого не зникає мовчки.
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Без шапки', 1, 12]]), 'Інше')
  await upload()
  await page.getByRole('dialog').waitFor()
  const tabs = page.getByRole('dialog').getByRole('tab')
  assert.deepEqual(await tabs.allInnerTexts(), ['Товари · 2', 'Інше · 1'], 'Every data sheet is offered; the cover is not')
  assert.equal(await tabs.first().getAttribute('aria-selected'), 'true', 'The goods sheet opens first')
  await page.getByRole('dialog').getByRole('button', { name: 'Скасувати', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').count(), 1, 'Cancel adds nothing')
})

scenario('mapping', async () => {
  await reset()
  await page.evaluate(() => sessionStorage.setItem('start-route', '/suppliers/invoices/new?fresh=mapping'))
  await page.reload()
  await page.getByRole('button', { name: 'Файл', exact: true }).click()
  async function upload(headers, values) {
    const book = XLSX.utils.book_new()
    const sheet = XLSX.utils.aoa_to_sheet([headers, values])
    sheet.A2.z = '00000'; sheet.C2.z = '0'
    XLSX.utils.book_append_sheet(book, sheet, 'Товари')
    await page.locator('#file-import').setInputFiles({ name: 'custom.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) })
    await page.getByRole('dialog').waitFor()
  }
  const headers = ['Артикул', 'Модель', 'Отримано', 'Собівартість']
  await upload(headers, [12, 'Ключ власний формат', 1.25, 10.49])
  await page.getByRole('dialog').getByRole('alert').waitFor()
  await page.getByRole('dialog').locator('thead select').nth(2).selectOption('qty')
  await page.getByRole('button', { name: 'Додати 1 позицій у накладну', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').first().inputValue(), '1.25')
  assert.equal(await page.getByPlaceholder('Артикул', { exact: true }).filter({ visible: true }).first().inputValue(), '00012')
  await upload(headers, [13, 'Другий файл', 2, 20])
  assert.equal(await page.getByRole('dialog').locator('thead select').nth(2).inputValue(), 'qty', 'Confirmed layout is reused for exact same headers')
  assert.equal(await page.getByRole('dialog').getByRole('alert').count(), 0)
  await page.getByRole('button', { name: 'Додати 1 позицій у накладну', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await upload(['Артикул', 'Модель', 'Собівартість', 'Отримано'], [14, 'Інший порядок', 100, 3])
  assert.notEqual(await page.getByRole('dialog').locator('thead select').nth(2).inputValue(), 'qty', 'Changed format cannot inherit old quantity column')
  await page.getByRole('dialog').getByRole('alert').waitFor()
  assert.equal(await page.locator('input[data-invoice-quantity]:visible').count(), 2)
})

// 01.12.2026 (власник: «хороший інструмент для PDF і Excel»): справжні розкладки постачальників — «Код» і «Артикул» разом,
// ціни в доларах із курсом у шапці, «Разом» і підписи внизу — та текстовий PDF.
function textPdf(cells) {
  const content = cells.map(([x, y, text]) => `BT /F1 9 Tf ${x} ${y} Td (${text}) Tj ET`).join('\n')
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => { const at = body.length; body += `${index + 1} 0 obj\n${object}\nendobj\n`; return at })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(at => String(at).padStart(10, '0') + ' 00000 n \n').join('')
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}
scenario('documents', async () => {
  await reset()
  await page.evaluate(() => sessionStorage.setItem('start-route', '/suppliers/invoices/new?fresh=documents'))
  await page.reload()
  await page.getByRole('button', { name: 'Файл', exact: true }).click()
  assert.equal(await page.locator('#file-import').getAttribute('accept'), '.xlsx,.xls,.csv,.txt,.pdf')
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['Видаткова накладна № 7', '', 'Курс', 46.4], ['№', 'Код', 'Артикул', 'Товар', 'Кількість', 'Од.', 'Ціна, $', 'Сума, $'],
    [1, '00000069087', 'GCH-065 (2/102)', 'Омивач скла зимовий', 5, 'шт', 3.28, 16.4],
    [2, '00000062143', 'VWC-5007 (12)', 'Очищувач дисків 500 мл', 1, 'шт', 1.8, 1.8],
    ['', '', '', '', '', '', 'Разом:', 18.2], ['Відвантажив', '', '', 'Отримав'],
  ]), 'Накладна')
  await page.locator('#file-import').setInputFiles({ name: 'vitol.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) })
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  assert.equal(await dialog.getByPlaceholder('напр. 46,40').inputValue(), '46.4', 'The rate printed in the file is offered')
  assert.equal(await dialog.getByRole('alert').count(), 0, 'Код next to Артикул and the footer no longer stop the file')
  await dialog.getByRole('button', { name: 'Додати 2 позицій у накладну', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.getByPlaceholder('Артикул', { exact: true }).filter({ visible: true }).evaluateAll(inputs => inputs.map(input => input.value)), ['GCH-065', 'VWC-5007'])
  assert.equal(await page.locator('input[data-invoice-price=purchase]:visible').first().inputValue(), '152.19', '3.28 $ × 46.4')

  await page.locator('#file-import').setInputFiles({ name: 'rahunok.pdf', mimeType: 'application/pdf', buffer: textPdf([
    [40, 700, '1'], [70, 700, 'OC 47'], [140, 700, 'Filter MAHLE'], [300, 700, '2'], [350, 700, '150.00'], [420, 700, '300.00'],
    [40, 680, '2'], [70, 680, 'W 79'], [140, 680, 'Filter MANN'], [300, 680, '1'], [350, 680, '200.00'], [420, 680, '200.00'],
  ]) })
  await dialog.waitFor()
  const selects = dialog.locator('thead select')
  assert.equal(await selects.count(), 6, 'Six PDF columns')
  for (const [column, field] of [[1, 'sku'], [2, 'name'], [3, 'qty'], [4, 'purchase'], [5, 'total']]) await selects.nth(column).selectOption(field)
  assert.equal(await dialog.getByRole('alert').count(), 0)
  await dialog.getByRole('button', { name: 'Додати 2 позицій у накладну', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.getByPlaceholder('Артикул', { exact: true }).filter({ visible: true }).evaluateAll(inputs => inputs.map(input => input.value)), ['GCH-065', 'VWC-5007', 'OC 47', 'W 79'])
  assert.equal(await page.evaluate(() => fixture.writes.length), 0, 'Reading a file writes nothing')
})

scenario('focus', async () => {
  await reset()
  await page.evaluate(() => {
    fixture.mode = 'mixed'
    fixture.catalog = [
      { id: 'known', name: 'Наявний', sku: 'OUR44', unit: 'шт', retail_price: 15000 },
      { id: 'one', name: 'Варіант один', sku: 'A1', unit: 'шт', retail_price: 15000 },
      { id: 'two', name: 'Варіант два', sku: 'A2', unit: 'шт', retail_price: 15000 },
    ]
  })
  const rows = Array.from({ length: 80 }, (_, i) => [i === 1 || i === 79 ? 'Спірний товар ' + (i + 1) : 'Товар ' + (i + 1), i === 29 ? 'ARCHIVED' : 'SKU-' + i, 1, 100])
  await paste('Назва\tАртикул\tКількість\tЦіна\n' + rows.map(row => row.join('\t')).join('\n'))
  await openTable()
  const problemButton = page.getByRole('button', { name: /^Перевірити рядки/ })
  await problemButton.waitFor()
  await page.waitForFunction(() => !document.querySelector('button[type=submit]').disabled)
  await problemButton.click()
  await page.waitForFunction(() => document.activeElement?.closest('[data-invoice-row]') === document.querySelectorAll('tbody [data-invoice-row]')[1])
  await page.locator('[data-ai-issue]:visible select').first().selectOption('one')
  await page.waitForFunction(() => !document.querySelector('button[type=submit]').disabled)
  await problemButton.click()
  await page.waitForFunction(() => document.activeElement?.closest('[data-invoice-row]') === document.querySelectorAll('tbody [data-invoice-row]')[29])
  assert.equal(await page.locator(':focus').getAttribute('placeholder'), 'Артикул')
  await page.locator(':focus').fill('CORRECTED')
  await page.waitForFunction(() => !document.querySelector('button[type=submit]').disabled)
  await page.setViewportSize({ width: 390, height: 844 })
  await problemButton.click()
  await page.waitForFunction(() => document.activeElement?.closest('[data-invoice-row]')?.querySelector('[placeholder="Назва товару"]')?.value === 'Спірний товар 80')
  assert.equal(await page.locator(':focus').isVisible(), true, 'Mobile focus uses visible card rather than hidden desktop twin')
  const focused = await page.locator(':focus').boundingBox()
  assert.ok(focused && focused.y >= 0 && focused.y < 844)
  await page.locator(':focus').selectOption('two')
  await page.getByRole('button', { name: 'Провести', exact: true }).waitFor()
  assert.equal(await page.locator('[data-ai-issue]:visible').count(), 0)
  assert.equal(await page.evaluate(() => fixture.writes.length), 0)
  assert.equal((await getDraft()).items.length, 80)
  await page.setViewportSize({ width: 1366, height: 900 })
})

let failures = 0
try {
  // Clock instrumentation lasts for the page lifetime; keep that case isolated at the end.
  for (const [name, run] of cases.sort(([a], [b]) => Number(a === 'timeout') - Number(b === 'timeout'))) {
    try { await run(); console.log('INVOICE_USABILITY_' + name.toUpperCase() + '_OK') }
    catch (error) { failures += 1; console.error(name, error); console.error(await page.evaluate(() => fixture.errors)) }
  }
  assert.deepEqual(errors, [])
  assert.equal(failures, 0, `${failures} invoice usability scenario(s) failed`)
} finally { await test.close() }
