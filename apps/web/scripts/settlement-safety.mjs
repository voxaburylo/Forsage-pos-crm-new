/* global fixture */
import assert from 'node:assert/strict'
import path from 'node:path'

// Сценарії з аудиту 204. Знімки з каси передаються за значенням, окремо від записаних даних.
export async function checkSettlements({ open, readyOrder, shots }) {
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const shot = async (page, file) => { if (shots) await page.screenshot({ path: path.join(shots, file + '.png') }) }
  const orders = options => open('settlements', {
    customer: { debt_balance: 0, deposit_balance: 0 }, orders: [readyOrder], ...options,
  }, 'orders')
  const cash = options => open('payment', {
    customer: { debt_balance: 50000, deposit_balance: 0 }, orders: [], ...options,
  })
  const scan = page => page.evaluate(() => window.dispatchEvent(new CustomEvent('forsage:pos-customer-scanned', {
    cancelable: true, detail: { id: 'client-2', full_name: 'Інший клієнт', phone: '0670000002', debt_balance: 0 },
  })))
  for (const issue of ['normal', 'read-error', 'stale']) {
    const p = await orders({ failIssue: true, failReadAfterIssue: issue === 'read-error',
      staleAfterIssue: issue === 'stale' ? [readyOrder] : null })
    await button(p, 'Оплата й видача').click()
    await p.getByRole('button',{name:/Оплатити і видати товар.*200,00/}).click()
    await p.getByText('Оплату збережено, але замовлення НЕ видано', { exact: false }).waitFor()
    await p.getByText('Сплачено повністю', { exact: false }).waitFor()
    assert.doesNotMatch(await p.locator('[data-settlement-summary]').innerText(), /доплатити/)
    if (issue !== 'normal') {
      await p.getByText('Звіряємо замовлення', { exact: false }).waitFor()
      assert.equal(await button(p, 'Видати товар').count(), 0)
      await p.evaluate(() => {
        fixture.failReadAfterIssue = false
        fixture.staleAfterIssue = null
        window.dispatchEvent(new Event('forsage:desktop-sync-completed'))
      })
    }
    await button(p, 'Видати товар').waitFor()
    assert.equal(await button(p, 'Лише оплата').count(), 0)
    assert.equal(await button(p, 'Оплата й видача').count(), 0)
    assert.equal(await button(p, 'Передоплата').count(), 0)
    assert.equal(await button(p, 'Видати, решта в борг').count(), 0)
    if (issue === 'normal') await shot(p, 'paid-issue-retry')
    await p.evaluate(() => { fixture.failIssue = false })
    await button(p, 'Видати товар').click()
    await p.waitForFunction(() => fixture.completed.length === 2)
    assert.deepEqual(await p.evaluate(() => fixture.orderPayments.map(x => x.amount)), [20000])
    await p.close()
  }

  {
    const p = await orders({ delayPayment: true })
    await button(p, 'Передоплата').click()
    await button(p, 'Внести передоплату').waitFor()
    assert.equal(await button(p, 'Змінити').isDisabled(), true)
    assert.equal(await scan(p), false)
    await p.getByText('Спочатку завершіть поточну операцію', { exact: false }).waitFor()
    assert.equal(await p.getByText('Інший клієнт', { exact: true }).count(), 0)
    await p.keyboard.press('Escape')
    await button(p, 'Внести передоплату').waitFor({ state: 'detached' })
    assert.equal(await p.evaluate(() => fixture.closes), 0)
    await button(p, 'Передоплата').click()
    const input = p.locator('input[type=number]').last()
    await input.fill('40.50')
    assert.match(await p.locator('[data-deposit-balance]').innerText(),/159,50/)
    await p.getByRole('button',{name:/Внести передоплату.*40,50/}).click()
    await p.waitForFunction(() => Boolean(window.finishPayment))
    await p.keyboard.press('Escape')
    assert.equal(await scan(p), false)
    assert.equal(await input.isEditable(), false)
    assert.equal(await p.evaluate(() => fixture.closes), 0)
    await p.evaluate(() => window.finishPayment())
    await p.locator('[data-settlement-summary]').getByText('доплатити 159,50', { exact: false }).waitFor()
    assert.deepEqual(await p.evaluate(() => fixture.orderPayments.map(x => [x.id, x.amount])), [['order-1', 4050]])
    await p.keyboard.press('Escape')
    await p.waitForFunction(() => fixture.closes === 1)
    await p.close()
  }

  {
    const p = await orders({})
    await button(p, 'Лише оплата').click()
    await p.getByRole('dialog',{name:/Лише оплата · №77/}).waitFor()
    await p.getByRole('button',{name:/Прийняти оплату.*200,00/}).waitFor()
    await p.locator('[data-without-issue]').waitFor()
    const instant=p.getByRole('checkbox',{name:/одразу видати/})
    await instant.check()
    await p.getByRole('dialog',{name:/Оплата й видача · №77/}).waitFor()
    await p.getByRole('button',{name:/Оплатити і видати товар.*200,00/}).waitFor()
    await instant.uncheck()
    await p.getByRole('dialog',{name:/Лише оплата · №77/}).waitFor()
    await p.evaluate(() => {
      fixture.orders[0].total_paid = 30000
      window.dispatchEvent(new Event('forsage:desktop-sync-completed'))
    })
    await p.locator('[data-confirm-order-payment]').waitFor({ state: 'detached' })
    assert.equal(await p.evaluate(() => fixture.orderPayments.length), 0)
    await p.close()
  }
  // Повний розрахунок можна провести окремо від видачі, не зачіпаючи попередній борг.
  {
    const p = await orders({customer:{debt_balance:50000,deposit_balance:0}})
    await button(p,'Лише оплата').click()
    await p.getByRole('dialog',{name:/Лише оплата · №77/}).waitFor()
    await p.getByRole('button',{name:/Прийняти оплату.*200,00/}).click()
    await button(p,'Видати товар').waitFor()
    assert.deepEqual(await p.evaluate(()=>[fixture.orderPayments.map(x=>x.amount),fixture.completed.length,fixture.customer.debt_balance]),[[20000],0,50000])
    await button(p,'Видати товар').click()
    await p.waitForFunction(()=>fixture.completed.length===1)
    assert.deepEqual(await p.evaluate(()=>[fixture.orderPayments.length,fixture.customer.debt_balance]),[1,50000])
    await p.close()
  }
  // Актуальний борг і ліміт включно з нулем, точною межею та затримкою читання.
  for (const [cachedDebt, actual] of [[0, 50000], [50000, 10000], [50000, 0], [0, 45000]]) {
    const p = await cash({ cachedDebt, customer: { debt_balance: actual }, limit: 55000, delayDebt: true })
    const warnings = []
    p.on('dialog', async dlg => { warnings.push(dlg.message()); await dlg.dismiss() })
    await button(p, 'Борг').click()
    assert.equal(await button(p, 'ОПЛАТИТИ').isDisabled(), true)
    await p.waitForFunction(() => window.pendingReads?.length)
    await p.evaluate(() => { fixture.delayDebt = false; window.pendingReads.forEach(done => done()) })
    await button(p, 'ОПЛАТИТИ').click()
    assert.equal(warnings.length, actual > 45000 ? 1 : 0)
    assert.equal(await p.evaluate(() => fixture.sales.length), actual > 45000 ? 0 : 1)
    await p.close()
  }
  {
    const p = await cash({ limit: 55000, readError: true })
    await button(p, 'Борг').click()
    await p.getByText('Не вдалося звірити борг', { exact: false }).waitFor()
    assert.equal(await button(p, 'ОПЛАТИТИ').isDisabled(), true)
    await button(p, 'Готівка').click()
    await button(p, 'Без решти').click()
    assert.equal(await button(p, 'ОПЛАТИТИ').isEnabled(), true)
    await p.close()
  }

  {
    const p = await cash({ delayPayment: true })
    await p.locator('[data-payment-close-debt]').check()
    await button(p, 'Без решти').click()
    for (const [width, height] of [[320, 568], [360, 740], [390, 844], [1280, 720], [1366, 640], [1366, 768], [1536, 864], [1920, 1080]]) {
      await p.setViewportSize({ width, height })
      for (const name of ['ОПЛАТИТИ', 'ОПЛАТИТИ Й НАДРУКУВАТИ ЧЕК']) {
        const visible = await button(p, name).evaluate(el => {
          const r = el.getBoundingClientRect()
          return r.bottom <= innerHeight && r.top >= 0 && r.left >= 0 && r.right <= innerWidth
            && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        })
        assert.ok(visible, name + ' ' + width + 'x' + height)
      }
      const note = await p.getByText('Без ПРРО · Кашалот вимкнено').boundingBox()
      assert.ok(note && note.y >= 0 && note.y + note.height <= height)
      if (width === 360 || height === 768) await shot(p, 'checkout-' + width)
    }
    await button(p, 'ОПЛАТИТИ').click()
    await p.waitForFunction(() => Boolean(window.finishPayment))
    assert.equal(await button(p, 'Термінал').isDisabled(), true)
    assert.equal(await p.getByPlaceholder('0.00').last().isEditable(), false)
    await p.keyboard.press('Escape')
    assert.equal(await p.evaluate(() => fixture.closes), 0)
    await p.evaluate(() => window.finishPayment())
    await p.waitForFunction(() => fixture.debtPayments.length === 1)
    assert.equal(await p.evaluate(() => fixture.sales.length), 1)
    await p.close()
  }
  {
    const p = await orders({})
    await button(p, 'Передоплата').waitFor()
    for (const width of [320, 360, 375, 390, 412, 430, 450, 480, 768, 1366]) {
      await p.setViewportSize({ width, height: 740 })
      const tabs = await p.locator('[data-settlement-tab]').evaluateAll(list => list.map(el => el.scrollWidth - el.clientWidth))
      assert.equal(tabs.length, 4)
      assert.ok(tabs.every(n => n <= 1), width + 'px ' + tabs.join(','))
      if (width === 360) await shot(p, 'settlements-360')
    }
    await p.close()
  }
}
