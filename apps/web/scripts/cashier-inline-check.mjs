/* global fixture */
import assert from 'node:assert/strict'
import path from 'node:path'

// The fixture supplies the real checkout UI with in-memory orders and refuses external requests.
export async function checkInlineCashier({ open, readyOrder, fx, shots }) {
  const item = readyOrder.items[0]
  const order = {
    ...readyOrder, updated_at: '2026-12-10T12:00:00Z',
    customer: { ...readyOrder.customer, full_name: 'СТО «Приклад»', phone: '0000000000', bonus_balance: 8000 },
    items: [{ ...item, name: 'Фільтр оливи', sku: 'W79', sell_price: 12000 },
      { ...item, id: 'i2', product_id: 'p-air', name: 'Фільтр повітряний', sku: 'C21014', sell_price: 18000 }],
  }
  const others = ['Клапан вентиляції', 'Колодки гальмівні'].map((name, i) => ({
    ...readyOrder, id: 'more-' + i, order_number: 78 + i, items: [{ ...item, name, sell_price: 20000 }],
    customer: { id: 'more-' + i, full_name: 'Майстерня «Зразок ' + (i + 1) + '»', phone: '000000000' + (i + 1) },
    total_paid: 0, prepayment: 0, total_amount: 20000,
  }))
  async function enter(state = {}, mode = 'desktop') {
    const page = await open('orders', { customer: { debt_balance: 0, deposit_balance: 7000 }, orders: [order, ...others], split: true, ...state }, mode)
    if (mode === 'desktop') await page.getByRole('button', { name: /Замовлення \/ передоплата/ }).click()
    else await page.setViewportSize({ width: 375, height: 812 })
    const row = page.locator('[data-checkout-order="' + (state.orders?.[0]?.order_number ?? 77) + '"]')
    await row.locator('[aria-expanded=false]').click()
    const amount = row.getByLabel('Сума зараз')
    const submit = row.locator('[data-cashier-submit]')
    const method = row.getByLabel('Спосіб оплати')
    const issue = row.getByRole('checkbox', { name: /Видати товар/ })
    // 26.12.2026: типово переказ — ним платять найчастіше; далі сценарії рахують готівку.
    await method.or(row.getByText('Сплачено повністю')).first().waitFor()
    if (await method.count()) {
      assert.equal(await method.inputValue(), 'transfer')
      await method.selectOption('cash')
    }
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready)
      assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1), name + ' overflow')
      if (shots) await page.screenshot({ path: path.join(shots, name + '.png') })
    }
    return { page, row, submit, amount, method, issue, shot }
  }
  {
    const { page, submit, amount, issue, shot } = await enter({ delayPayment: true, afterPayment: '2026-12-10T12:00:01Z' }, 'mobile')
    assert.equal(await amount.inputValue(), '200')
    assert.equal(await issue.isChecked(), true)
    assert.equal(await submit.innerText(), 'Прийняти 200 ₴ і видати')
    const given = page.getByLabel('Отримано готівкою')
    const change = page.locator('[data-order-change]')
    await given.fill('199,99')
    assert.match(await change.innerText(), /Бракує\s*0,01/)
    assert.ok(await submit.isDisabled())
    for (const invalid of ['200.001','-10','1e3','0']) {
      await given.fill(invalid)
      assert.ok(await submit.isDisabled())
    }
    await given.fill('200')
    assert.match(await change.innerText(), /Решта\s*0,00/)
    assert.ok(await submit.isEnabled())
    await given.fill('500,50')
    assert.match(await change.innerText(), /Решта\s*300,50/)
    await shot('cash-375')
    await page.setViewportSize({ width: 320, height: 680 })
    await shot('cash-320')
    await page.setViewportSize({ width: 375, height: 812 })
    await submit.evaluate(el => { el.click(); el.click() })
    await page.waitForFunction(() => !!window.finishPayment)
    assert.ok(await submit.isDisabled())
    const scanBlocked = await page.evaluate(() => !window.dispatchEvent(new CustomEvent('forsage:pos-scanner-stage', {
      detail: { stage: 'captured', code: 'ORD-79' }, cancelable: true,
    })))
    assert.ok(scanBlocked)
    assert.equal(await page.getByLabel('Пошук замовлення').inputValue(), '')
    await page.evaluate(() => window.finishPayment())
    await page.waitForFunction(() => fixture.completed.length === 1)
    const state = await fx(page)
    assert.equal(state.orderPayments.length, 1)
    assert.equal(state.orderPayments[0].amount, 20000)
    assert.equal(state.orderPayments[0].shift_id, 'shift-test')
    assert.equal(state.orderPayments[0].is_fiscal, false)
    assert.equal(state.orderPayments[0].expected_order.paid, 10000)
    assert.equal(state.orderPayments[0].issue_after_payment, true)
    assert.equal(state.completed[0].cash_amount, 0)
    assert.equal(state.completed[0].expected_updated_at, '2026-12-10T12:00:01Z')
    await page.close()
  }
  {
    const { page, submit, amount, issue, method, shot } = await enter()
    await shot('cash-pc')
    await amount.fill('200,01')
    assert.ok(await submit.isDisabled())
    await amount.fill('50,555')
    assert.ok(await submit.isDisabled())
    await amount.fill('50,55')
    assert.equal(await issue.isChecked(), false)
    // Та сама повна сума, набрана руками, лишається з видачею; знята касиром галочка — ні.
    await amount.fill('200')
    assert.equal(await issue.isChecked(), true)
    await issue.uncheck()
    await amount.fill('20')
    await amount.fill('200')
    assert.equal(await issue.isChecked(), false)
    await amount.fill('50,55')
    const given = page.getByLabel('Отримано готівкою')
    await given.fill('100')
    assert.match(await page.locator('[data-order-change]').innerText(), /Решта\s*49,45/)
    await amount.fill('51')
    assert.match(await page.locator('[data-order-change]').innerText(), /Решта\s*49,00/)
    await amount.fill('50,55')
    await shot('cash-change-advance')
    await method.selectOption('card')
    assert.equal(await given.count(), 0)
    await method.selectOption('cash')
    assert.equal(await given.inputValue(), '')
    await method.selectOption('card')
    await shot('cash-deposit')
    await submit.click()
    await page.waitForFunction(() => fixture.orderPayments.length === 1)
    const state = await fx(page)
    assert.equal(state.orderPayments[0].amount, 5055)
    assert.equal(state.orderPayments[0].issue_after_payment, undefined)
    assert.equal(state.orderPayments[0].method, 'card')
    assert.equal(state.handOvers.length + state.completed.length, 0)
    await page.close()
  }
  {
    const { page, row, submit, issue, method } = await enter({ repeat: true })
    await issue.uncheck()
    await method.selectOption('transfer')
    page.once('dialog', dialog => dialog.dismiss())
    await submit.click()
    await row.locator('[data-cashier-submit]:enabled').waitFor()
    assert.equal((await fx(page)).orderPayments.length, 0)
    page.once('dialog', dialog => dialog.accept())
    await submit.click()
    await page.waitForFunction(() => fixture.orderPayments.length === 1)
    const state = await fx(page)
    assert.equal(state.completed.length + state.handOvers.length, 0)
    assert.equal(state.orderPayments[0].confirm_repeat, true)
    assert.equal(state.orderPayments[0].issue_after_payment, undefined)
    assert.equal(state.orderPayments[0].method, 'transfer')
    await row.getByText('Сплачено повністю').waitFor()
    await row.getByText('Продовжити розрахунок').click()
    await row.getByRole('button', { name: 'Видати товар', exact: true }).click()
    await page.waitForFunction(() => fixture.completed.length === 1)
    assert.equal((await fx(page)).completed[0].expected_updated_at, order.updated_at)
    assert.equal((await fx(page)).orderPayments.length, 1)
    await page.close()
  }
  for (const received of [0, 50]) {
    const afterPayment = '2026-12-10T12:00:01Z'
    const { page, row, amount, submit, issue, shot } = await enter({ limit: 12000, afterPayment }, 'mobile')
    await amount.fill(String(received))
    assert.equal(await issue.isChecked(), false)
    if (!received) assert.ok(await submit.isDisabled())
    await issue.check()
    if (received) await shot('cash-credit')
    let prompt = ''
    page.once('dialog', async dialog => { prompt = dialog.message(); await dialog.dismiss() })
    await submit.click()
    await row.locator('[data-cashier-submit]:enabled').waitFor()
    assert.match(prompt, /понад ліміт/)
    assert.equal(await page.evaluate(() => fixture.orderPayments.length + fixture.handOvers.length), 0)
    page.once('dialog', dialog => dialog.accept())
    await submit.click()
    await page.waitForFunction(() => fixture.handOvers.length === 1)
    const state = await fx(page)
    assert.equal(state.approval.confirmed, true)
    assert.equal(state.approval.amount, (200 - received) * 100)
    assert.equal(state.orderPayments.length, received ? 1 : 0)
    if (received) {
      assert.equal(state.orderPayments[0].issue_after_payment, true)
      assert.equal(state.orderPayments[0].expected_order.updated_at, order.updated_at)
      assert.deepEqual(state.approval, { ...state.orderPayments[0].debt_approval, expected_updated_at: afterPayment })
    } else {
      assert.equal(state.approval.expected_updated_at, order.updated_at)
    }
    assert.equal(state.customer.debt_balance, (200 - received) * 100)
    await page.close()
  }
  {
    const { page, submit, amount, method, row, issue, shot } = await enter()
    await method.selectOption('account')
    assert.ok(await submit.isDisabled())
    await method.selectOption('bonus')
    assert.ok(await submit.isDisabled())
    await amount.fill('44')
    await issue.check()
    await page.evaluate(() => {
      fixture.orders[0].total_paid += 6000
      window.dispatchEvent(new Event('forsage:desktop-sync-completed'))
    })
    await row.getByText(/Дані змінилися/).waitFor()
    assert.match(await row.locator('[data-cashier-difference]').innerText(), /прийняла ще 60.*було 200.*зараз 140/s)
    assert.equal(await submit.count(), 0)
    await row.getByText('Продовжити розрахунок').click()
    assert.equal(await amount.inputValue(), '44')
    assert.equal(await method.inputValue(), 'bonus')
    assert.equal(await issue.isChecked(), false)
    assert.ok(await submit.isEnabled())
    await shot('cash-reconciled')
    await page.evaluate(() => {
      fixture.orders[0].total_paid += 12000
      window.dispatchEvent(new Event('forsage:desktop-sync-completed'))
    })
    await row.getByText('Продовжити розрахунок').click()
    assert.equal(await amount.inputValue(), '44')
    assert.equal(await method.inputValue(), 'bonus')
    assert.ok(await submit.isDisabled())
    await row.getByText(/Сума перевищує залишок/).waitFor()
    await shot('cash-over-limit')
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('forsage:pos-scanner-stage', { detail: { stage:'captured', code:'ORD-78' } })))
    await page.locator('[data-checkout-order="78"] [data-cashier-submit]').waitFor()
    assert.equal((await fx(page)).orderPayments.length, 0)
    await page.close()
  }
  for (const change of ['customer', 'shift']) {
    const { page, amount, method, row, submit, issue } = await enter()
    await amount.fill('44')
    await method.selectOption('bonus')
    await issue.check()
    await page.evaluate(kind => {
      if (kind === 'shift') window.changeShift()
      else fixture.orders[0].customer.id = 'other-customer'
      window.dispatchEvent(new Event('forsage:desktop-sync-completed'))
    }, change)
    await row.getByText('Продовжити розрахунок').click()
    assert.equal(await amount.inputValue(), '')
    assert.equal(await method.inputValue(), 'transfer')
    assert.equal(await issue.isChecked(), false)
    assert.ok(await submit.isDisabled())
    await page.close()
  }
  for (const paid of ['44', '200']) {
    const { page, amount, method, row, submit, issue } = await enter({ lostReply: true }, 'mobile')
    await amount.fill(paid)
    await method.selectOption('card')
    await submit.click()
    await row.getByText('Продовжити розрахунок').click()
    if (paid === '44') {
      assert.equal(await amount.inputValue(), '')
      assert.ok(await submit.isDisabled())
      assert.equal(await issue.isChecked(), false)
    } else {
      assert.equal(await amount.count(), 0)
      await row.getByRole('button', { name: 'Видати товар', exact: true }).click()
      await page.waitForFunction(() => fixture.completed.length === 1)
    }
    assert.equal((await fx(page)).orderPayments.length, 1)
    await page.close()
  }
  {
    const { page, submit } = await enter({ noShift: true })
    assert.ok(await submit.isDisabled())
    await page.close()
  }
  const unlinked = { ...order, items: order.items.map(i=>({...i, product_id:null})) }
  for (const mode of ['desktop','mobile']) {
    const { page, row, submit, issue, amount, shot } = await enter({ orders: [unlinked] }, mode)
    assert.equal(await issue.count(), 0)
    assert.equal(await row.locator('[data-issue-part]').count(), 0)
    assert.equal(await row.getByRole('link',{name:'Пов’язати товар у замовленні'}).getAttribute('href'), '/orders/order-1')
    assert.equal(await row.getByText('Без картки товару · 2 поз.').count(), 1)
    assert.equal(await submit.isDisabled(), true)
    await shot('cash-no-card-' + mode)
    if (mode === 'desktop') await row.getByLabel('Лише оплата без видачі').check()
    else await amount.fill('40')
    await submit.click()
    await page.waitForFunction(() => fixture.orderPayments.length === 1)
    const state = await fx(page)
    assert.equal(state.orderPayments[0].amount, mode === 'desktop' ? 20000 : 4000)
    assert.equal(state.orderPayments[0].issue_after_payment, undefined)
    assert.equal(state.completed.length + state.handOvers.length, 0)
    await page.close()
  }
  {
    const { page, row, submit, issue, amount, shot } = await enter({ orders: [{...unlinked,total_paid:30000}] }, 'mobile')
    await row.getByText('Сплачено повністю').waitFor()
    assert.equal(await submit.count()+await issue.count()+await amount.count(),0)
    await shot('cash-paid-no-card')
    await row.getByRole('link',{name:'Пов’язати товар у замовленні'}).click()
    assert.equal((await fx(page)).orderPayments.length, 0)
    await page.close()
  }
  {
    const { page, row, submit, issue } = await enter({ orders:[order] })
    assert.equal(await issue.isChecked(),true)
    await page.evaluate(()=>{
      fixture.orders[0].items[1].product_id=null
      window.dispatchEvent(new Event('forsage:desktop-sync-completed'))
    })
    await row.getByText('Продовжити розрахунок').click()
    assert.equal(await issue.count(),0)
    assert.equal(await submit.isDisabled(),true)
    await row.locator('[data-issue-part]').click()
    await page.locator('[data-partial-issue]').waitFor()
    assert.ok(await page.getByLabel('Фільтр повітряний').isDisabled())
    assert.ok(await page.getByLabel('Фільтр оливи').isChecked())
    const state=await fx(page)
    assert.equal(state.completed.length+state.handOvers.length+state.orderPayments.length,0)
    await page.close()
  }
  {
    const partial = { ...order, order_number: 438, status: 'ordered', total_amount: 205000, prepayment: 20000,
      total_paid: 20000, items: [{ ...order.items[0], sell_price: 100000 },
        { ...order.items[1], sell_price: 105000, item_status: 'ordered' }] }
    const plan = { total: 100000, paid: 20000, due: 80000, currentDebt: 0, debtLimit: 0, rest: 105000,
      restCount: 1, token: 'approved-preview' }
    const { page, row, issue } = await enter({ orders: [partial], plan }, 'mobile')
    assert.equal(await issue.count(), 0)
    await row.locator('[data-issue-part]').click()
    await page.locator('[data-partial-issue]').waitFor()
    assert.ok(await page.getByLabel('Фільтр повітряний').isDisabled())
    await page.getByLabel(/Залишок за видане/).check()
    assert.equal(await page.locator('[data-partial-issue] [data-order-change]').count(), 0)
    await page.getByLabel('Прийняти зараз, грн').fill('300')
    await page.getByText('У борг 500,00 ₴').waitFor()
    const dialog = page.locator('[data-partial-issue]')
    // 23.12.2026: спершу вибрано «Переказ»; про борг, який видно у вікні, вдруге не питаємо.
    await dialog.getByLabel('Спосіб оплати').selectOption('cash')
    await dialog.getByLabel('Отримано готівкою').fill('500')
    assert.match(await dialog.locator('[data-order-change]').innerText(), /Решта\s*200,00/)
    if (shots) await page.screenshot({ path: path.join(shots, 'cash-partial-438.png') })
    await page.locator('[data-issue-part-confirm]').click()
    await page.waitForFunction(() => !!fixture.issuedPart)
    const { issuedPart } = await fx(page)
    assert.deepEqual(issuedPart.lines, [{ id: 'i1', qty: 1 }])
    assert.equal(issuedPart.shift_id, 'shift-test')
    assert.equal(issuedPart.token, plan.token)
    assert.equal(issuedPart.amount, 30000)
    assert.equal(issuedPart.on_debt, true)
    assert.equal((await fx(page)).orderPayments.length, 0)
    await page.close()
  }
  {
    const { page, row, amount, issue, submit } = await enter({ failIssue: true })
    await amount.fill('50')
    await issue.check()
    page.once('dialog', dialog => dialog.accept())
    await submit.click()
    await page.getByText(/Оплату збережено.*Не повторюйте/).waitFor()
    await row.getByText(/Дані змінилися/).waitFor()
    assert.equal(await submit.count(), 0)
    const state = await fx(page)
    assert.equal(state.orderPayments.length, 1)
    assert.equal(state.customer.debt_balance, 0)
    assert.equal(state.orders[0].total_paid, 15000)
    await row.getByText('Продовжити розрахунок').click()
    assert.equal(await amount.inputValue(), '')
    assert.ok(await submit.isDisabled())
    await page.close()
  }
  {
    const draft = { ...order, status: 'lead', items: [], total_amount: 0, total_paid: 0, prepayment: 0 }
    const { page, amount, issue, submit } = await enter({ orders: [draft] })
    assert.equal(await issue.count(), 0)
    assert.ok(await submit.isDisabled())
    await amount.fill('123,45')
    await submit.click()
    await page.waitForFunction(() => fixture.orderPayments.length === 1)
    assert.equal((await fx(page)).orderPayments[0].amount, 12345)
    await page.close()
  }
  for (const source of ['account', 'bonus']) {
    const { page, amount, method, submit } = await enter()
    await method.selectOption(source)
    await amount.fill('60')
    await submit.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => fixture.orderPayments.length === 1)
    const state = await fx(page)
    assert.equal(state.orderPayments[0].method, source)
    assert.equal(state.orderPayments[0].amount, 6000)
    assert.equal(state.completed.length + state.handOvers.length, 0)
    await page.close()
  }
  {
    const shelf = { ...order, items: [{ ...item, source_type:'warehouse', item_status:'pending' }] }
    const { page, submit } = await enter({ orders: [shelf] })
    let prompt = ''
    page.once('dialog', async dialog => { prompt = dialog.message(); await dialog.dismiss() })
    await submit.click()
    assert.match(prompt, /з полиці/)
    const state = await fx(page)
    assert.equal(state.orderPayments.length + state.completed.length, 0)
    await page.close()
  }
  console.log('Inline cashier passed: amount, issue, deposits, repeat, scanner, debt, shift, stale amounts, partial issue, recovery, account, bonus, shelf')
}
