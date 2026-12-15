/* global fixture */
// The cash desk must keep its scroll position during slow background reads.
import assert from 'node:assert/strict'
import process from 'node:process'

export async function checkOrderScroll({ open, readyOrder }) {
  for (const mode of ['desktop', 'mobile']) {
    const page = await open('orders', { customer: {}, orders: [readyOrder] }, mode)
    if (mode === 'mobile') await page.setViewportSize({ width: 375, height: 720 })
    else await page.getByRole('button', { name: /Замовлення \/ передоплата/ }).click()
    const list = page.locator('[data-order-scroll-test] .overflow-y-auto').first()
    await list.waitFor()
    await page.evaluate(() => {
      const sample = fixture.orders[0]
      fixture.orders = Array.from({ length: 24 }, (_, i) => ({
        ...sample, id: 'ord-' + i, order_number: i + 100,
        customer: { ...sample.customer, full_name: 'Client ' + (i + 100) },
      }))
      window.dispatchEvent(new Event('forsage:desktop-sync-completed'))
    })
    await list.getByText('Client 123', { exact: false }).last().waitFor()
    const last = list.locator('[data-checkout-order="123"]')
    await last.locator('[aria-expanded="false"]').click()
    const payment = last.locator('[data-cashier-submit]')
    await payment.waitFor()
    const amount = last.getByLabel('Сума зараз')
    await amount.fill('175,50')
    const bottom = await list.evaluate(el => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop
    })
    assert.ok(bottom > 500)
    const timer = process.env.CHECK_ORDER_TIMER === '1'
    await page.evaluate(waitForTimer => {
      fixture.holdOrders = true
      if (!waitForTimer) window.dispatchEvent(new Event('forsage:desktop-sync-completed'))
    }, timer)
    await page.waitForFunction(() => !!window.finishRead, null, { timeout: timer ? 17000 : 5000 })
    const position = () => list.evaluate(el => el.scrollTop)
    const during = await position()
    assert.equal(await payment.isDisabled(), true, 'hold payments during a cashier list refresh')
    await page.evaluate(() => {
      fixture.holdOrders = false
      fixture.orders.at(-1).customer.full_name = 'Updated'
      window.finishRead()
    })
    await list.getByText('Updated', { exact: false }).last().waitFor()
    const after = await position()
    assert.equal(await payment.isEnabled(), true, 'enable payments after the list is current')
    assert.equal(await amount.inputValue(), '175,50', 'keep cashier input during a background read')
    console.log('Order scroll', mode, { timer, bottom, during, after })
    assert.equal(during, bottom)
    assert.equal(after, bottom)
    await list.evaluate(el => { el.scrollTop = Math.floor(el.scrollHeight / 2) })
    const anchor = list.getByText('Client 113', { exact: false }).last()
    const y = (await anchor.boundingBox()).y
    await page.evaluate(() => {
      fixture.orders.unshift({ ...fixture.orders[0], id: 'incoming', order_number: 99,
        customer: { ...fixture.orders[0].customer, full_name: 'Incoming' } })
      window.dispatchEvent(new Event('forsage:desktop-sync-completed'))
    })
    await list.getByText('Incoming', { exact: false }).last().waitFor()
    assert.ok(Math.abs((await anchor.boundingBox()).y - y) < 2, 'new order above the visible rows')
    await page.locator('[data-order-scroll-test] input').first().fill('ORD-103')
    await list.getByText('Client 103', { exact: false }).last().waitFor()
    await page.waitForFunction(() => !document.querySelector('[data-order-scroll-test]').textContent.includes('Incoming'))
    assert.equal(await position(), 0)
    assert.equal(await page.evaluate(() => fixture.orderPayments.length + fixture.completed.length + fixture.handOvers.length), 0)
    await page.close()
  }
}
