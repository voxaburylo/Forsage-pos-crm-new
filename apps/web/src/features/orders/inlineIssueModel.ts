import type { EnrichedCustomerOrder as Order, EnrichedOrderItem as Item } from '@/features/inventory/pickingApi'
import type { PartialLines } from '@/features/pos/partialIssueApi'
import { itemReadyToHandOver } from './orderReadiness'
import { hasIssueProduct } from './orderWorkflow'
import { orderPaidAmount, orderPayable } from './orderMoney'
import { ACTIVE_ORDER_STATUSES } from './orderStatus'
import { receiptCheckKey, receiptLine, receivedUnits } from './receivedUnits'

export type IssueSelection = Record<string, string | null>

type Choice = ReturnType<typeof issueSelection>

export function allowIssueChoice(choice:Choice,sale:boolean) {
  const {available,lines}=choice
  return available.length>1 || lines.length!==available.length ||
    (sale && available.some(i=>i.qty>1 && Number.isInteger(i.qty)))
}

export function changeIssueLine(choice:Choice,lineId:string,value:string|null):IssueSelection {
  const key=(id:string)=>choice.receiptKeys.get(id)??id
  const picked = Object.fromEntries(choice.lines.map(i => [key(i.id),String(i.qty)]))
  return {...picked,[key(lineId)]:value}
}

export function issueCount({active,lines,error}:Choice) {
  return active.length===1 && !error && active[0].item_type!=='service'
    ? (lines[0]?.qty ?? 0)+' з '+active[0].qty+' шт.'
    : lines.length+' з '+active.length+' поз.'
}

/** A reservation is not a physical pick. Only non-stock services skip the shelf step. */
export function pickedForIssue(item: Item, status: string) {
  return hasIssueProduct(item) && (item.item_status === 'arrived' ||
    (item.item_type === 'service' && itemReadyToHandOver(item, status)))
}

export function issueSelection(order: Order, selected: IssueSelection = {}) {
  const active = order.items.filter(i => i.item_status !== 'canceled')
  const receiptKeys=new Map<string,string>()
  const available = active.filter(i => {
    if (!receivedUnits(i)) return pickedForIssue(i,order.status)
    const key=receiptCheckKey(i,order.updated_at,order.customer?.id)
    receiptKeys.set(i.id,key)
    return selected[key]!=null
  })
  const lines: PartialLines = []
  const custom = Object.keys(selected).length > 0
  let error = ''
  for (const item of available) {
    const requested = selected[receiptKeys.get(item.id)??item.id]
    if (requested === null || (custom && requested === undefined)) continue
    const qty = requested === undefined ? item.qty : Number(requested)
    if (!(qty > 0 && qty <= (receivedUnits(item)||item.qty)) || (qty !== item.qty && !(Number.isInteger(qty) && Number.isInteger(item.qty)))) {
      error = 'Перевірте кількість вибраних товарів.'
    }
    lines.push(receiptLine(item,qty))
  }
  if (!lines.length) error = 'Виберіть, що забирає клієнт.'
  const splitQty = available.some(i => {
    const value=selected[receiptKeys.get(i.id)??i.id]
    return value!=null && Number(value)!==i.qty
  })
  const partial = lines.length !== active.length || splitQty
  if (partial && !order.customer?.id) error = 'Для часткової видачі потрібен клієнт.'
  if (!order.updated_at || order.sale_id || order.lan_sync || !ACTIVE_ORDER_STATUSES.split(',').includes(order.status) ||
      active.some(i => ['handed','returned'].includes(i.item_status))) error = 'Перевірте стан замовлення на головному ПК.'
  if (orderPaidAmount(order) > orderPayable(order)) error = 'Внесено більше, ніж коштує замовлення. Звірте передоплату.'
  return { active, available, lines, partial, splitQty, error,receiptKeys }
}

/** Кількість виданих одиниць не завжди збігається з кількістю зібраних. */
export function issueRemainders({available,lines}:ReturnType<typeof issueSelection>) {
  const quantities = new Map(lines.map(line => [line.id,line.qty]))
  const result:Record<string,string> = {}
  for (const item of available) {
    const qty = quantities.get(item.id) ?? 0
    if (qty === item.qty) continue
    result[item.id] = !qty && !quantities.has(item.id) ? 'Не видаємо зараз'
      : !(qty > 0 && qty < item.qty && qty<=(receivedUnits(item)||item.qty) && Number.isInteger(qty) && Number.isInteger(item.qty))
        ? 'Перевірте кількість'
        : receivedUnits(item) ? 'Залишиться в замовленні '+(item.qty-qty)+' шт.'
          : 'Видаємо '+qty+' з '+item.qty+' шт. · залишиться '+(item.qty-qty)
  }
  return result
}

/** Excludes UI-only fields (storage bin, comments, supplier descriptions). */
export function issueContents(order: Order) {
  return JSON.stringify([order.id,order.customer_id ?? order.customer?.id ?? null,order.customer?.id ?? null,
    order.total_amount,order.discount_amount ?? 0,order.status,
    [...order.items].sort((a,b) => a.id.localeCompare(b.id)).map(i => [
      i.id,i.product_id,i.qty,i.sell_price,(i as Item & {core_deposit_amount?:number}).core_deposit_amount ?? 0,
      i.source_type,i.item_type,i.item_status,i.partial_received_qty??0,
    ])])
}

export function checkIssueSnapshot(expected: Order, current: Order | null, paidNow = 0): asserts current is Order {
  if (!current || !current.updated_at || current.sale_id || current.lan_sync || issueContents(current) !== issueContents(expected) ||
      (paidNow === 0 && current.updated_at !== expected.updated_at) ||
      orderPaidAmount(current) !== orderPaidAmount(expected) + paidNow) {
    throw Error('Замовлення, збірка або оплата змінилися. Звірте позиції та суму ще раз.')
  }
}

export function issueAmounts(due:number, received:number | null, credit:boolean, balance:number, limit:number | null) {
  const amount = credit ? received : due
  const valid = Number.isSafeInteger(amount) && amount != null && amount >= 0 && amount <= due && (!credit || amount < due)
  const debt = valid ? due - amount : 0
  const after = balance + debt
  const over = !!(debt && limit && limit > 0 && after > limit)
  const error = !valid ? 'Вкажіть від нуля до суми, меншої за залишок.'
    : debt && (!Number.isSafeInteger(after) || balance < 0 || limit == null || !Number.isSafeInteger(limit) || limit < 0)
      ? 'Не вдалося звірити борг і ліміт клієнта.' : ''
  return {amount:amount ?? 0,debt,after,over,error}
}
