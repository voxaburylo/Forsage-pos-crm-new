import type { LocalDatabase } from '../../db/localDatabase'
import { checkDebt, type DebtApproval } from '../pos/debtGuard'
import { reserveHolders, reservedStockProblem } from '../pos/reservedStock'
import { addStockQuantity, stockQuantity } from '../stockQuantity'
import { assertHandOverNotBelowCost, handOverUnitCost } from './orderHandOverCost'
import { assertBonusFitsGoods, discountedGoods } from './orderBonusPayment'
import { itemReadyToHandOver } from './orderItemReadiness'
import { assertPickedForIssue, assertPickingVersion, type PickLine } from './orderPicking'

type Line = PickLine & {
  name: string; sku: string | null; qty: number; sell_price: number; buy_price: number
  core_deposit_amount: number; core_return_status: string | null
}

type Order = {
  id: string; status: string; customer_id: string | null; updated_at: string; sale_id?: string | null
  items: Line[]; total_amount: number; discount_amount: number
  prepayment: number; prepayment_method: string | null; total_paid: number
}

type Payment = { amount: number; method: string }
type Settlement = { payment_method?: string; on_debt?: boolean; debt_approval?: DebtApproval; issue_after_payment?: boolean }

function num(value: unknown) {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

export function issueItems(order: Order) {
  const activeItems = order.items.filter(item => item.item_status !== 'canceled')
  if (activeItems.length === 0) {
    throw new Error('У замовленні немає активних позицій для видачі')
  }
  if (!activeItems.every(item => item.item_status === 'handed' || itemReadyToHandOver(item, String(order.status)))) {
    throw new Error('Не всі позиції готові до видачі: деталі під замовлення спершу позначте «Приїхало». Видача неготового замовлення заблокована.')
  }

  const unlinkedItems = activeItems.filter(item => !item.product_id)
  if (unlinkedItems.length > 0) {
    const names = unlinkedItems.slice(0, 3).map(item => `«${item.name || 'Без назви'}»`).join(', ')
    const suffix = unlinkedItems.length > 3 ? ` та ще ${unlinkedItems.length - 3}` : ''
    throw new Error(`Не можна видати замовлення. Не прив'язано до картки товару: ${names}${suffix}. Виберіть товар у кожній позиції.`)
  }
  return activeItems
}

function issuePayments(db: LocalDatabase, tenantId: string, order: Order, orderPayments: Payment[], input: Settlement) {
  const orderId = order.id
  const paymentTotals = { cash: 0, card: 0, transfer: 0, bonus: 0 }
  for (const payment of orderPayments) {
    const amount = Math.max(0, Math.round(num(payment.amount)))
    if (payment.method === 'bonus') paymentTotals.bonus += amount
    else if (payment.method === 'card') paymentTotals.card += amount
    else if (payment.method === 'transfer' || payment.method === 'account') paymentTotals.transfer += amount
    else paymentTotals.cash += amount
  }
  // 25.11.2026: при частковій видачі надлишок передоплати переведено на рахунок клієнта (handOverItems) —
  // ці гроші вже не належать замовленню. Знімаємо їх із готівки, потім переказу, потім картки.
  let movedOut = Math.max(0, Math.round(num((db.prepare(`SELECT COALESCE(SUM(amount), 0) AS amount FROM customer_deposit_transactions
    WHERE tenant_id = ? AND order_id = ? AND amount > 0 AND id <> ? AND deleted_at IS NULL`).get(tenantId, orderId, orderId) as { amount: number }).amount)))
  for (const kind of ['cash', 'transfer', 'card'] as const) {
    const take = Math.min(paymentTotals[kind], movedOut)
    paymentTotals[kind] -= take
    movedOut -= take
  }
  const listedPaid = paymentTotals.cash + paymentTotals.card + paymentTotals.transfer + paymentTotals.bonus
  const legacyPaid = Math.max(0, Math.round(Math.max(num(order.total_paid), num(order.prepayment))) - listedPaid)
  if (legacyPaid > 0) {
    const legacyMethod = order.prepayment_method ?? input.payment_method
    if (legacyMethod === 'card') paymentTotals.card += legacyPaid
    else if (legacyMethod === 'transfer' || legacyMethod === 'account') paymentTotals.transfer += legacyPaid
    else paymentTotals.cash += legacyPaid
  }
  const usedMethods = [
    paymentTotals.cash > 0 ? 'cash' : null,
    paymentTotals.card > 0 ? 'card' : null,
    paymentTotals.transfer > 0 ? 'transfer' : null,
  ].filter(Boolean) as Array<'cash' | 'card' | 'transfer'>
  const paymentMethod: 'cash' | 'card' | 'mixed' | 'transfer' = usedMethods.length > 1
    ? 'mixed'
    : usedMethods[0] ?? (input.payment_method === 'card' || input.payment_method === 'mixed' ? input.payment_method : 'cash')
  return { paymentTotals, paymentMethod }
}

type Product = {
  id: string; sku: string; name: string; purchase_price: number; qty_on_hand: number
  is_service: number; requires_core_return: number; core_deposit_amount: number
}

/** Власну бронь не віднімаємо двічі, а кількість у кількох рядках одного товару підсумовуємо. */
export function orderIssueStock(db: LocalDatabase, tenantId: string, orderId: string, requireOnHand = false) {
  const settingsRow = db.prepare(
    "SELECT value_json FROM app_meta WHERE key = 'shop_settings' LIMIT 1",
  ).get() as { value_json: string } | undefined
  let allowNegativeQty = false
  if (settingsRow?.value_json) {
    try {
      allowNegativeQty = JSON.parse(settingsRow.value_json)?.allow_negative_qty === true
    } catch {
      allowNegativeQty = false
    }
  }

  const requested = new Map<string, number>()
  const query = db.prepare(`SELECT id, sku, name, purchase_price, qty_on_hand, is_service,
      requires_core_return, core_deposit_amount FROM products
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL LIMIT 1`)
  function check(product: Product, qty: number) {
    if (product.is_service === 1) return
    const combinedQty = addStockQuantity(requested.get(product.id) ?? 0, qty)
    requested.set(product.id, combinedQty)
    const problem = reservedStockProblem({
      name: product.name, qtyOnHand: Number(product.qty_on_hand), requested: combinedQty, allowNegative: allowNegativeQty && !requireOnHand,
      holders: reserveHolders(db, tenantId, product.id, orderId),
    })
    if (problem) throw problem
  }
  return { check, lookup: (id: string | null) => id ? query.get(id, tenantId) as Product | undefined : undefined }
}

function issueGoods(db: LocalDatabase, tenantId: string, orderId: string, activeItems: Line[], orderDiscount: number) {
  const stock = orderIssueStock(db, tenantId, orderId)
  let subtotal = 0
  const preparedItems = activeItems.map(item => {
    const product = stock.lookup(item.product_id)
    if (!product) {
      throw new Error(`Не можна видати замовлення: товар «${item.name || item.product_id}» не знайдено в локальній базі`)
    }

    const qty = stockQuantity(item.qty)
    if (qty <= 0) throw new Error(`Некоректна кількість у позиції «${item.name || product.name}»`)
    const unitPrice = Math.round(num(item.sell_price))
    const savedCoreDeposit = Math.max(0, Math.round(num(item.core_deposit_amount)))
    const coreDepositAmount = savedCoreDeposit > 0
      ? savedCoreDeposit
      : product.requires_core_return === 1
        ? Math.max(0, Math.round(num(product.core_deposit_amount)))
        : 0
    const lineAmount = Math.round(unitPrice * qty) + Math.round(coreDepositAmount * qty)
    subtotal += lineAmount
    stock.check(product, qty)

    return {
      order_item_id: item.id,
      product_id: product.id,
      description: item.name || product.name,
      sku: item.sku || product.sku,
      qty,
      unit_price: unitPrice,
      // 11.12.2026: закупка рядка, а коли її немає (0) — закупка картки (orders/orderHandOverCost.ts).
      purchase_price: handOverUnitCost(item.buy_price, product.purchase_price),
      discount: 0,
      total: lineAmount,
      core_deposit_amount: coreDepositAmount,
      core_return_status: item.core_return_status
        && item.core_return_status !== 'none'
        ? item.core_return_status
        : coreDepositAmount > 0 ? 'pending' : 'none',
      is_service: product.is_service === 1,
      qty_on_hand: num(product.qty_on_hand),
    }
  })

  // 05.12.2026: правило каси «не нижче закупки» діє й на видачу замовлення (orders/orderHandOverCost.ts).
  assertHandOverNotBelowCost(preparedItems.map(item => ({
    name: item.description, qty: item.qty, unitPrice: item.unit_price, unitCost: item.purchase_price,
  })), orderDiscount)
  return { subtotal, preparedItems }
}

/** Один розрахунок для попередньої перевірки та фактичного чека. Не змінює залишків чи оплат. */
export function planOrderIssue(db: LocalDatabase, tenantId: string, order: Order, activeItems: Line[],
  orderPayments: Payment[], input: Settlement) {
  const onDebt = input.on_debt === true
  const { paymentTotals, paymentMethod } = issuePayments(db, tenantId, order, orderPayments, input)
  const { subtotal, preparedItems } = issueGoods(db, tenantId, order.id, activeItems, order.discount_amount)
  if (input.issue_after_payment && subtotal !== order.total_amount)
    throw Error('Сума замовлення змінилася. Перевірте позиції та заставу.')
  // Бонуси в чеку — як на касі: входять у знижку, гроші — лише готівка/картка/переказ.
  const bonusesSpent = paymentTotals.bonus
  if (bonusesSpent > 0) assertBonusFitsGoods(bonusesSpent, discountedGoods(activeItems, order.discount_amount))
  const discount = Math.max(0, Math.round(num(order.discount_amount))) + bonusesSpent
  const total = Math.max(0, subtotal - discount)
  const paidForOrder = paymentTotals.cash + paymentTotals.card + paymentTotals.transfer
  // Неоплачена частина при видачі в борг (рішення власника 25.11.2026: одразу борг клієнта).
  let debtAmount = 0
  if (paidForOrder !== total) {
    const difference = Math.abs(paidForOrder - total)
    if (paidForOrder > total) {
      throw new Error(`Передоплата перевищує суму замовлення на ${(difference / 100).toFixed(2)} грн. Поверніть надлишок або зарахуйте його на рахунок клієнта.`)
    }
    if (!onDebt || !order.customer_id) throw new Error(`Не всі оплати проведено. Залишилось ${(difference / 100).toFixed(2)} грн.`)
    debtAmount = difference
  }
  checkDebt(db, tenantId, order.customer_id, debtAmount, input.debt_approval)
  const salePaymentMethod: 'cash' | 'card' | 'mixed' | 'transfer' | 'debt' = debtAmount === 0
    ? paymentMethod
    : paidForOrder === 0 ? 'debt' : 'mixed'
  return { preparedItems, paymentTotals, salePaymentMethod, subtotal, discount, total, bonusesSpent, debtAmount }
}

/** До списання готівки, бонусів або коштів із рахунку звіряємо, чи зможемо видати замовлення повністю. */
export function checkIssuePayment(db: LocalDatabase, tenantId: string, order: Order, previous: Payment[],
  payment: Payment & { expected_picked_at?: string; debt_approval?: DebtApproval }) {
  try {
    assertPickingVersion(order, order.updated_at)
    const activeItems = issueItems(order)
    if (payment.expected_picked_at !== undefined) assertPickedForIssue(order, payment.expected_picked_at)
    const total_paid = Math.max(order.total_paid, order.prepayment) + payment.amount
    const remaining = order.total_amount - order.discount_amount - total_paid
    if (remaining > 0 && !payment.debt_approval) throw Error('Підтвердьте видачу в борг.')
    const plan = planOrderIssue(db, tenantId, { ...order, total_paid }, activeItems, [...previous, payment],
      { issue_after_payment: true, on_debt: remaining > 0, debt_approval: payment.debt_approval })
    if (plan.debtAmount !== remaining)
      throw Error('Сума замовлення змінилася. Перевірте позиції та заставу.')
  } catch (error) {
    throw Error('Оплату не записано. ' + (error instanceof Error ? error.message : 'Звірте замовлення перед видачею.'))
  }
}
