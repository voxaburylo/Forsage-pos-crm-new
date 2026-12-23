import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { orderStage } from './orderStage'
import { allItemsReadyToIssue, canIssueOrderFromPos } from './orderWorkflow'
import { handOverItemState, hasArrivedOpenItems, hasNoProductCard, readyToHandOverIds } from './HandOverOrderButton'
import { orderTabFromUrl } from './OrderStatusTabs'

const stock = { id: 's', name: 'Олива s', qty: 1, sell_price: 1000, item_status: 'pending', source_type: 'warehouse', product_id: 'oil' }
const toOrder = { id: 'p', name: 'Колодки s', qty: 1, sell_price: 2000, item_status: 'pending', source_type: 'supplier' }
const ordered = { ...toOrder, id: 'o', item_status: 'ordered' }
const arrived = { ...toOrder, id: 'a', item_status: 'arrived' }

// 30.11.2026 (план замовлень, пакет А) — тестова робота в меню замовлень.
describe('hand-over: a reserved stock item', () => {
  it('does not invite the customer to collect an unlinked delivery', () => {
    expect(orderStage({status:'ready',items:[{...arrived,product_id:null}]})).toMatchObject({label:'Звірити отримання',color:'orange'})
    expect(orderStage({status:'ready',items:[{...arrived,product_id:'linked'}]})?.color).toBe('green')
  })
  it('is ready together with arrived parts; before it was «ще не прибуло» with a disabled checkbox', () => {
    const order = { id: '1', status: 'ordered', total_amount: 5000, items: [stock, ordered, arrived] }
    expect(readyToHandOverIds(order)).toEqual(['s', 'a'])
    expect(handOverItemState(stock, 'ordered')).toEqual({ ready: true, label: 'на складі' })
    expect(handOverItemState(arrived, 'ordered')).toEqual({ ready: true, label: 'приїхало' })
    expect(handOverItemState(ordered, 'ordered')).toEqual({ ready: false, label: 'їде від постачальника' })
    expect(handOverItemState(toOrder, 'new')).toEqual({ ready: false, label: 'ще не замовлено' })
  })

  it('a manual line without a product card is flagged in the window instead of a refusal after «Видати»', () => {
    const manual = { ...arrived, id: 'm', product_id: null }
    expect(hasNoProductCard(manual)).toBe(true)
    expect(hasNoProductCard({ ...arrived, product_id: 'p1' })).toBe(false)
    // Поля немає в даних зовсім — не вгадуємо.
    expect(hasNoProductCard(arrived)).toBe(false)
    expect(handOverItemState(manual, 'ready')).toEqual({ ready: true, label: 'приїхало · без картки товару' })
    const button = readFileSync(new URL('./HandOverOrderButton.tsx', import.meta.url), 'utf8')
    expect(button).toContain('const noCard = openItems.filter(item => selected.has(item.id) && hasNoProductCard(item))')
    expect(button).toContain('arrivedIds.includes(item.id) && !hasNoProductCard(item)')
  })

  it('an order of stock goods only gets the «Видати клієнту» button; a draft does not (no reserve yet)', () => {
    expect(hasArrivedOpenItems({ id: '1', status: 'ready', total_amount: 1000, items: [stock] })).toBe(true)
    expect(hasArrivedOpenItems({ id: '1', status: 'lead', total_amount: 1000, items: [stock] })).toBe(false)
    expect(hasArrivedOpenItems({ id: '1', status: 'new', total_amount: 2000, items: [toOrder] })).toBe(false)
  })

  it('the till and the card use the same rule', () => {
    expect(allItemsReadyToIssue({ status: 'ready', items: [stock, { ...arrived, product_id: 'pads' }] })).toBe(true)
    expect(allItemsReadyToIssue({ status: 'ordered', items: [stock, ordered] })).toBe(false)
    expect(allItemsReadyToIssue({ status: 'ready', items: [] })).toBe(false)
    expect(canIssueOrderFromPos({ status: 'ready', items: [stock] })).toBe(true)
    expect(canIssueOrderFromPos({ status: 'new', items: [stock] })).toBe(false)
    const card = readFileSync(new URL('./OrderDetailPage.tsx', import.meta.url), 'utf8')
    // 10.12.2026: вбудований перегляд замовлення винесено з OrdersPage.tsx в OrderInlineView.tsx.
    const list = readFileSync(new URL('./OrderInlineView.tsx', import.meta.url), 'utf8')
    expect(card).toContain('const allArrived = allItemsReadyToIssue(order)')
    expect(list).toContain('const allArrived = allItemsReadyToIssue(order)')
    expect(card).toContain("'На складі · заброньовано'")
  })
})

describe('order stage in words, from its lines', () => {
  const stage = (status: string, items: unknown[]) => orderStage({ status, items: items as never })?.label ?? null
  it('tells what to do next', () => {
    expect(stage('new', [toOrder, toOrder])).toBe('Замовити постачальнику')
    expect(stage('new', [ordered, toOrder])).toBe('Замовлено 1 з 2')
    expect(stage('ordered', [ordered, ordered, stock])).toBe('Замовлено — чекаємо')
    expect(stage('ordered', [arrived, ordered])).toBe('Приїхало 1 з 2')
    expect(stage('new', [arrived, toOrder, stock])).toBe('Приїхало 1 з 2')
    // 05.12.2026 (огляд зручності): товар зі складу ще не зібрано — не «До видачі», а «Зібрати зі складу».
    expect(stage('ready', [arrived, arrived, stock])).toBe('Зібрати зі складу')
    expect(stage('ready', [stock])).toBe('Зібрати зі складу')
    expect(stage('ready', [stock, { ...stock, id: 's2', item_status: 'arrived' }])).toBe('Зібрати зі складу: 1')
    const picked = { ...stock, item_status: 'arrived' }
    expect(stage('ready', [arrived, arrived, picked])).toBe('Приїхало — подзвонити')
    expect(stage('ready', [picked])).toBe('Зібрано — до видачі')
    expect(stage('ready', [{ ...stock, item_type: 'service' }])).toBe('До видачі')
    // Зібране зі складу не рахується як «прибуло від постачальника».
    expect(stage('ordered', [picked, ordered])).toBe('Замовлено — чекаємо')
  })
  it('keeps the statuses a person sets and closed orders', () => {
    for (const status of ['lead', 'quoted', 'called', 'no_answer', 'arrived', 'completed', 'canceled', 'archived']) {
      expect(stage(status, [arrived])).toBeNull()
    }
    expect(stage('in_progress', [toOrder])).toBeNull()
    expect(stage('in_progress', [arrived, toOrder])).toBe('Приїхало 1 з 2')
    expect(stage('new', [])).toBeNull()
  })
  it('is shown in the list and in the card', () => {
    const card = readFileSync(new URL('./OrderDetailPage.tsx', import.meta.url), 'utf8')
    // 12.12.2026: таблицю списку винесено з OrdersPage.tsx в OrdersTable.tsx.
    const list = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8') + readFileSync(new URL('./OrdersTable.tsx', import.meta.url), 'utf8')
    expect(card).toContain('const summary = orderStage(order)')
    expect(card).toContain('const progress = mixedOrderProgress(order)')
    // 06.12.2026: список на ПК винесено в OrdersDesktopList.tsx — підпис стану йому передає OrdersPage.tsx (stageOf).
    // 11.12.2026: картка телефона — у OrderPhoneCard.tsx.
    expect(readFileSync(new URL('./OrderPhoneCard.tsx', import.meta.url), 'utf8').match(/orderStageOr\(o,/g)?.length).toBe(1)
    expect(list).toContain('stageOf={order => orderStageOr(order,')
    expect(readFileSync(new URL('./OrdersDesktopList.tsx', import.meta.url), 'utf8')).toContain('const stage = stageOf(order)')
  })
})

describe('orders list tabs', () => {
  it('the menu item «Замовлення» (no tab in the address) always opens the list, old links still work', () => {
    expect(orderTabFromUrl(null)).toBe('open')
    expect(orderTabFromUrl('drafts')).toBe('drafts')
    expect(orderTabFromUrl('leads')).toBe('drafts')
    expect(orderTabFromUrl('ready')).toBe('ready')
    expect(orderTabFromUrl('bots')).toBe('open')
    expect(orderTabFromUrl('nonsense')).toBe('open')
  })
  it('the same tabs stand above the table and above the drafts', () => {
    // 12.12.2026: таблицю списку винесено з OrdersPage.tsx в OrdersTable.tsx.
    const list = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8') + readFileSync(new URL('./OrdersTable.tsx', import.meta.url), 'utf8')
    const drafts = readFileSync(new URL('./DraftsGrid.tsx', import.meta.url), 'utf8')
    expect(list).toContain('<OrderStatusTabs value={statusTab} onChange={onStatusTab}')
    expect(drafts).toContain('<OrderStatusTabs value={statusTab} onChange={onStatusTab}')
    expect(list).toContain("const urlTab: Tab = orderTabFromUrl(searchParams.get('tab'))")
    // На порожньому екрані чернеток більше немає трьох кнопок «Нове замовлення».
    expect(drafts).not.toContain('Нове замовлення')
    expect(list).toContain('data-order-new-draft')
  })
})
