import { createHash, randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../../db/localDatabase'
import { assertOrderItemAmounts, assertOrderTotal } from '../orderValidation'
import { subtractStockQuantity } from '../stockQuantity'
import { readDebtTerms } from '../pos/debtGuard'
import { itemReadyToHandOver } from './orderItemReadiness'
import { assertPickedForIssue } from './orderPicking'
import { assertHandOverNotBelowCost, handOverUnitCost } from './orderHandOverCost'
import { assertBonusFitsGoods } from './orderBonusPayment'
import { orderIssueStock } from './orderIssuePlan'
import { rememberExistingStock } from './orderPackages'
import { copySplitCar, splitReceipt, verifiedPicks } from './issueReceiptQuantity'

type Line = {
  id: string; qty: number; item_status: string; source_type: string; product_id: string | null
  sell_price: number; buy_price: number; core_deposit_amount: number; name: string
}
type Order = {
  id: string; customer_id: string; status: string; updated_at: string; items: Line[]
  total_paid: number; prepayment: number; total_amount: number; discount_amount: number
}
export type PartialRequest = {
  action: 'preview' | 'issue'
  updated_at: string
  expected_picked_at?: string
  lines: { id: string; qty: number; verified_received?:number }[]
  shift_id: string
  operation_id?: string
  token?: string
  amount?: number
  method?: 'cash' | 'card' | 'transfer' | 'account'
  on_debt?: boolean
  confirm_repeat?: boolean
  confirm_limit?: boolean
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function partialPlan(db: LocalDatabase, tenant: string, user: string, order: Order, req: PartialRequest) {
  if (!['new','in_progress','ordered','arrived','ready','called','no_answer'].includes(order.status))
    throw Error('Видача можлива тільки для відкритого оформленого замовлення.')
  if (!order.customer_id)
    throw Error('Для часткової видачі потрібна картка клієнта.')
  if (!req.shift_id || !db.prepare("SELECT 1 FROM shifts WHERE id=? AND cashier_id=? AND tenant_id=? AND status='open' AND deleted_at IS NULL").get(req.shift_id, user, tenant))
    throw Error('Спочатку відкрийте власну касову зміну.')
  if (!req.updated_at || order.updated_at !== req.updated_at) throw Error('Замовлення змінилось. Закрийте вікно і звірте позиції ще раз.')
  if (!Array.isArray(req.lines) || !req.lines.length || req.lines.length > 500) throw Error('Виберіть позиції для видачі.')
  const picks = new Map<string,number>()
  for (const line of req.lines) {
    if (!line || typeof line.id !== 'string' || picks.has(line.id) || !Number.isFinite(line.qty) || line.qty <= 0)
      throw Error('Перевірте позиції та кількість для видачі.')
    picks.set(line.id, line.qty)
  }
  const verified=verifiedPicks(db,tenant,order,req.lines)
  if (req.expected_picked_at !== undefined) {
    const picking=verified.size ? {...order,items:order.items.map(item=>verified.has(item.id)
      ? {...item,item_status:'arrived'} : item)} : order
    assertPickedForIssue(picking,req.expected_picked_at,new Set(picks.keys()))
  }
  let goods = 0, deposit = 0, issuing = 0, security = 0, restCount = 0
  const costs = [[], []] as Array<Array<{name:string; qty:number; unitPrice:number; unitCost:number}>>
  const stock = orderIssueStock(db, tenant, order.id, verified.size > 0)
  for (const line of order.items) {
    if (line.item_status === 'canceled') continue
    if (['returned','handed'].includes(line.item_status)) throw Error('Звірте раніше видані позиції цього замовлення.')
    assertOrderItemAmounts(line)
    const qty = picks.get(line.id) ?? 0
    if (qty > line.qty || (qty !== line.qty && (!Number.isInteger(qty) || (qty && !Number.isInteger(line.qty)))))
      throw Error('Перевірте кількість. Розділяти можна цілі одиниці.')
    if (qty && !verified.has(line.id) && !itemReadyToHandOver(line, order.status)) throw Error('Можна видати тільки отримані або зарезервовані на складі позиції.')
    const product = stock.lookup(line.product_id)
    if (qty && !product) throw Error('Прив’яжіть позицію до картки товару: ' + line.name)
    // За рештою вже отриманих деталей після поділу зберігається окрема бронь.
    if (product && verified.has(line.id)) stock.check(product,qty)
    else if (product && itemReadyToHandOver(line, order.status)) stock.check(product, line.qty)
    if (qty && !line.core_deposit_amount && product?.requires_core_return && product.core_deposit_amount > 0)
      throw Error('Змінилася застава. Перевірте замовлення до оплати.')
    const remaining = subtractStockQuantity(line.qty, qty)
    if (remaining > 0) restCount++
    const unitCost = handOverUnitCost(line.buy_price, product?.purchase_price)
    for (const [index, count] of [qty,remaining].entries()) {
      if (count > 0) costs[index].push({ name: line.name, qty: count, unitPrice: line.sell_price, unitCost })
    }
    goods += Math.round(line.sell_price * line.qty)
    deposit += Math.round(line.core_deposit_amount * line.qty)
    issuing += Math.round(line.sell_price * qty)
    security += Math.round(line.core_deposit_amount * qty)
    picks.delete(line.id)
  }
  if (picks.size) throw Error('Позицію не знайдено у відкритому замовленні.')
  if (!restCount) throw Error('Для часткової видачі залиште хоча б одну одиницю або скористайтеся повною видачею.')
  const discount = order.discount_amount
  assertOrderTotal(goods + deposit)
  if (!Number.isSafeInteger(discount) || discount < 0 || discount > goods || goods + deposit !== order.total_amount)
    throw Error('Суми позицій і замовлення не збігаються. Перевірте ціни й знижку.')
  // Цілі копійки, без знижки на заставу. Залишок отримує точну різницю.
  const share = goods ? Number((BigInt(discount) * BigInt(issuing) + BigInt(Math.floor(goods / 2))) / BigInt(goods)) : 0
  assertHandOverNotBelowCost(costs[0], share)
  assertHandOverNotBelowCost(costs[1], discount - share)
  const total = issuing + security - share
  const rest = goods + deposit - discount - total
  const payments = db.prepare('SELECT id,amount,method FROM order_payments WHERE tenant_id=? AND order_id=? AND deleted_at IS NULL ORDER BY id').all(tenant, order.id) as Array<{id:string;amount:number;method:string}>
  const paid = Math.max(order.total_paid, order.prepayment)
  const bonus = payments.reduce((sum,p) => sum + (p.method === 'bonus' ? p.amount : 0), 0)
  if (payments.reduce((sum,p) => sum + p.amount, 0) > paid || paid > order.total_amount - discount)
    throw Error('Звірте попередні оплати замовлення перед видачею.')
  assertBonusFitsGoods(bonus, issuing - share, true)
  const { balance:currentDebt, limit:debtLimit } = readDebtTerms(db, tenant, order.customer_id)
  const summary = { total, rest, restCount, currentDebt, debtLimit, discount: share, restDiscount: discount - share, deposit: security,
    paid, bonus, due: Math.max(0, total - paid), surplus: Math.max(0, paid - total) }
  const token = hash([tenant, user, req.shift_id, order.id, order.updated_at, order.customer_id, order.status,
    [...order.items].sort((a,b) => a.id.localeCompare(b.id)), payments, req.lines, summary])
  return { ...summary, token }
}
export type PartialPlan = ReturnType<typeof partialPlan>

// Кількість ділимо лише у відкритій транзакції. Старий ID залишається у виданій позиції.
export function splitQuantities(db: LocalDatabase, tenant: string, order: Order, lines: PartialRequest['lines'], at: string) {
  for (const pick of lines) {
    const line = order.items.find(i => i.id === pick.id)!
    if (line.qty === pick.qty) continue
    const id = randomUUID()
    const remaining = subtractStockQuantity(line.qty, pick.qty)
    const clone = db.prepare(`INSERT INTO customer_order_items (id, tenant_id, order_id, name, sku, product_id, supplier_id,
      source_type, item_type, item_status, buy_price, sell_price, qty, expected_date, core_deposit_amount, core_return_status,
      dirty_at, created_at, updated_at)
      SELECT ?, tenant_id, order_id, name, sku, product_id, supplier_id, source_type, item_type, item_status, buy_price,
      sell_price, ?, expected_date, core_deposit_amount, core_return_status, ?, ?, ?
      FROM customer_order_items WHERE id=? AND tenant_id=? AND order_id=? AND deleted_at IS NULL`)
      .run(id, remaining, at, at, at, line.id, tenant, order.id)
    if (Number(clone.changes) !== 1) throw Error('Не вдалося поділити позицію.')
    copySplitCar(db,tenant,order.id,line.id,id)
    if (pick.verified_received!==undefined) splitReceipt(db,tenant,order.id,line,pick,id,at)
    // Решта фізично отримана разом із виданою частиною, повторно її не оприбутковуємо.
    if (line.source_type==='supplier' && line.item_status==='arrived' && line.product_id)
      rememberExistingStock(db,tenant,id,line.product_id,at)
    db.prepare('UPDATE customer_order_items SET qty=?, dirty_at=?, updated_at=? WHERE id=? AND tenant_id=? AND order_id=?')
      .run(pick.qty, at, at, line.id, tenant, order.id)
    db.prepare('INSERT INTO app_meta(key,value_json,updated_at) SELECT ?,value_json,? FROM app_meta WHERE key=?')
      .run('order-item-photo:' + tenant + ':' + id, at, 'order-item-photo:' + tenant + ':' + line.id)
  }
}

type Receipt = { sale_id: string; sale_number: string; debt_amount?: number; moved_to_account?: number; rest_order_id?: string; rest_order_number?: number }

// Викликається всередині транзакції каси. Клієнт не задає ціну, знижку чи суму боргу.
export function runPartialIssue(db: LocalDatabase, tenant: string, user: string, id: string, req: PartialRequest,
  read: () => Order | null, apply: (plan: PartialPlan, order: Order) => Receipt): { plan: PartialPlan; receipt?: Receipt } {
  if (!req || !['preview','issue'].includes(req.action) || !id || !user) throw Error('Некоректний запит видачі.')
  const key = 'partial-issue:' + tenant + ':' + req.operation_id
  const fingerprint = hash([user, id, req.token, req.amount, req.method, req.shift_id, req.on_debt,
    req.lines?.map(line => [line.id, line.qty])])
  if (req.action === 'issue') {
    if (!req.operation_id || !/^[0-9a-f-]{36}$/i.test(req.operation_id)) throw Error('Відсутній номер операції.')
    const row = db.prepare('SELECT value_json FROM app_meta WHERE key=?').get(key) as {value_json:string} | undefined
    if (row) {
      const saved = JSON.parse(row.value_json)
      if (saved.fingerprint !== fingerprint) throw Error('Номер операції вже використано для іншої видачі.')
      return saved.result as {plan:PartialPlan; receipt:Receipt}
    }
  }
  const order = read()
  if (!order) throw Error('Замовлення не знайдено.')
  const plan = partialPlan(db, tenant, user, order, req)
  if (req.action === 'preview') return { plan }
  if (req.token !== plan.token) throw Error('Розрахунок змінився. Заново виберіть позиції.')
  if (typeof req.amount !== 'number' || !Number.isSafeInteger(req.amount) || req.amount < 0 || req.amount > plan.due
    || (req.amount < plan.due) !== (req.on_debt === true)
    || !['cash','card','transfer','account'].includes(req.method ?? ''))
    throw Error('Звірте суму оплати та підтвердження боргу.')
  if (req.on_debt && plan.debtLimit === null) throw Error('Не вдалося звірити борг або ліміт.')
  if (req.on_debt && plan.debtLimit && plan.currentDebt + plan.due - req.amount > plan.debtLimit && req.confirm_limit !== true)
    throw Error('Підтвердьте перевищення ліміту боргу.')
  const receipt = apply(plan, order)
  if (!receipt.rest_order_id || (receipt.debt_amount ?? 0) !== plan.due - req.amount || receipt.moved_to_account !== plan.surplus)
    throw Error('Змінився результат видачі. Операцію скасовано.')
  const result = { plan, receipt }
  db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES (?,?,?)').run(key, JSON.stringify({ fingerprint, result }), new Date().toISOString())
  return result
}
