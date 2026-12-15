import type { EnrichedCustomerOrder as Order } from '@/features/inventory/pickingApi'
import { posOrderApi } from '@/features/pos/posOrderApi'
import { readOrderDebtTerms } from '@/features/pos/orderDebtApproval'
import { partialIssueRequest, confirmPartialIssue, type PartialMethod } from '@/features/pos/partialIssueApi'
import { requestDesktopSync } from '@/features/products/productApi'
import { desktopBridge } from '@/lib/desktopBridge'
import { formatMoney } from '@/lib/utils'
import { useAuthStore } from '@/stores/authStore'
import { handOverPlan } from './HandOverOrderButton'
import { orderDue, orderPaidAmount } from './orderMoney'
import { settlementAccess } from './orderSettlementText'
import { issueAmounts, issueSelection, checkIssueSnapshot } from './inlineIssueModel'
import { issuePaymentRefusal, paymentIssueRights } from './orderPaymentPreflight'
import { allItemsReadyToIssue } from './orderWorkflow'

export type IssueActor = {id:string;role:string}
export type IssueResult = { message:string; rest?:{id:string;number:number} }
type Selection = ReturnType<typeof issueSelection>
type Terms = { currentDebt:number; debtLimit:number|null }
type Preview = Terms & { due:number;total:number;paid:number;surplus:number;rest:number;restCount:number;discount:number;token?:string }
export type InlineMethod = PartialMethod | 'bonus'

function assertActor(actor: IssueActor) {
  const current = useAuthStore.getState().session?.user
  if (!current || current.id !== actor.id || current.app_metadata?.role !== actor.role || !desktopBridge()?.orders?.get)
    throw Error('Перевірте вхід та зв’язок з головним ПК.')
}

export type DisplayRights = Parameters<typeof settlementAccess>[1]

// Лише для показу. Перед відкриттям зміни та записом права читаємо заново.
export async function inlineAccess(actor:IssueActor, customerId?:string, displayRights?:DisplayRights) {
  assertActor(actor)
  const pc = desktopBridge()!
  const rights = actor.role === 'manager' ? displayRights ?? await pc.staff?.myRights?.() : undefined
  const access = settlementAccess(actor.role,rights)
  if (!access.access || (actor.role === 'manager' && typeof rights?.order_issue !== 'boolean'))
    throw Error('Не вдалося підтвердити права на видачу.')
  const [shift,customer] = await Promise.all([
    access.issue ? pc.pos.getOpenShift(actor.id) : null,
    customerId && access.issue ? pc.pos.getCustomer?.(customerId).catch(() => null) : null,
  ])
  if (shift && (shift.status !== 'open' || shift.cashier_id !== actor.id || !shift.id))
    throw Error('Не вдалося підтвердити вашу зміну.')
  return { sale:access.issue, shift:shift?.id ?? '', account:customer?.id === customerId ? customer?.deposit_balance ?? 0 : 0,
    bonus:customer?.id === customerId ? customer?.bonus_balance ?? 0 : 0 }
}
export type IssueAccess = Awaited<ReturnType<typeof inlineAccess>>

export async function openIssueShift(actor:IssueActor, opening_cash:number) {
  const current = await inlineAccess(actor)
  if (!current.sale || !Number.isSafeInteger(opening_cash) || opening_cash < 0) throw Error('Перевірте права та початкову суму.')
  if (current.shift) return
  assertActor(actor)
  await desktopBridge()!.pos.openShift({cashier_id:actor.id, opening_cash})
  requestDesktopSync()
}

export async function quoteIssue(order:Order, choice:Selection, access:IssueAccess, credit:boolean):Promise<Preview> {
  if (choice.error) throw Error(choice.error)
  if (choice.partial && access.sale) {
    if (!access.shift) throw Error('Спочатку відкрийте власну зміну.')
    const {plan} = await partialIssueRequest(order.id,{action:'preview',updated_at:order.updated_at,expected_picked_at:order.updated_at,
      shift_id:access.shift,lines:choice.lines})
    if (!plan?.token || !Number.isSafeInteger(plan.due) || plan.due < 0) throw Error('Не вдалося отримати розрахунок від каси.')
    return plan
  }
  if (choice.partial && (order.discount_amount > 0 || choice.splitQty))
    throw Error('Часткову видачу зі знижкою або поділ кількості проводить працівник із правом продажу.')
  const plan = handOverPlan(order,new Set(choice.lines.map(i=>i.id)))
  const terms = credit && plan.debt ? await readOrderDebtTerms(order.customer?.id ?? null).catch(()=>null) : null
  return {due:plan.debt,total:plan.handed,paid:plan.paid,surplus:plan.toAccount,
    rest:order.total_amount-plan.handed-(order.discount_amount ?? 0),restCount:plan.restCount,discount:order.discount_amount ?? 0,
    currentDebt:terms?.balance ?? 0,debtLimit:terms?.limit ?? null}
}

type Submission = {
  order:Order; actor:IssueActor; choice:Selection; access:IssueAccess; plan:Preview
  method:InlineMethod; credit:boolean; amount:number; limitConfirmed:boolean; repeat:boolean
}

export class PaymentRecorded extends Error {
  constructor(message:string, readonly confirmed?:Order) { super(message) }
}

export class PaymentUnverified extends Error {}

export async function submitIssue(input:Submission):Promise<IssueResult> {
  const {actor,order,choice,access,plan,method,credit,amount,limitConfirmed,repeat} = input
  const {debt,over,error} = issueAmounts(plan.due,amount,credit,plan.currentDebt,plan.debtLimit)
  if (error || choice.error || (over && !limitConfirmed) || amount + debt !== plan.due || (debt && !order.customer?.id))
    throw Error(error || choice.error || 'Перевірте суму та підтвердження боргу.')
  const balanceOwner = amount>0 && (method==='account' || method==='bonus') ? order.customer?.id : undefined
  const payingForFullIssue = !choice.partial && amount > 0
  if (payingForFullIssue && !allItemsReadyToIssue(order)) throw Error('Для видачі звірте картки та готовність товарів.')
  const [current,row] = await Promise.all([
    payingForFullIssue ? paymentIssueRights().then(rights => inlineAccess(actor,balanceOwner,rights)) : inlineAccess(actor,balanceOwner),
    desktopBridge()?.orders?.get(order.id),
  ])
  checkIssueSnapshot(order,row)
  const partial = choice.partial && access.sale
  if (access.sale !== current.sale || ((partial || amount > 0) && (!current.sale || !current.shift || current.shift !== access.shift)))
    throw Error('Змінилися права або касова зміна. Звірте замовлення.')
  const id = row.customer?.id ?? null
  if (id !== (row.customer_id ?? null) || (method === 'account' && !(amount <= current.account)) || (method === 'bonus' && !(amount <= current.bonus)))
    throw Error('Звірте клієнта та доступний баланс.')
  assertActor(actor)
  if (partial) {
    if (!plan.token || method === 'bonus') throw Error('Звірте суму часткової видачі.')
    const {receipt} = await confirmPartialIssue(order.id,{updated_at:order.updated_at,expected_picked_at:order.updated_at,shift_id:access.shift,lines:choice.lines,
      action:'issue',token:plan.token,amount,method,on_debt:debt > 0,confirm_limit:over && limitConfirmed},repeat)
    if (!receipt?.sale_id || !receipt.rest_order_id) throw Error('Перевірте результат видачі на головному ПК.')
    requestDesktopSync()
    return issued(order,plan,debt,{id:receipt.rest_order_id,number:receipt.rest_order_number})
  }
  if (debt) {
    const terms = await readOrderDebtTerms(id)
    if (terms.balance !== plan.currentDebt || terms.limit !== plan.debtLimit) throw Error('Борг або ліміт змінився. Звірте розрахунок.')
  }
  let paid = false
  let attempted = false
  let confirmed:Order|undefined
  try {
    let fresh = row
    if (amount > 0) {
      assertActor(actor)
      attempted = true
      const result = await posOrderApi.addPayment(order.id,{
        amount,method,is_fiscal:false,shift_id:access.shift,
        issue_after_payment:true,expected_picked_at:order.updated_at,
        ...(debt ? {debt_approval:{customerId:id,amount:debt,balance:plan.currentDebt,limit:plan.debtLimit!,confirmed:over && limitConfirmed}} : {}),
        expected_order:{customer_id:id,updated_at:order.updated_at,due:orderDue(order),paid:orderPaidAmount(order)},
        notes:debt ? 'Касова передоплата замовлення' : 'Касова повна оплата замовлення',
        ...(repeat ? {confirm_repeat:true} : {}),
      })
      paid = true
      checkIssueSnapshot(order,result?.order,amount)
      confirmed = result.order
      window.dispatchEvent(new CustomEvent('forsage:order-payment-saved',{detail:{id:order.id,paid:orderPaidAmount(order)+amount}}))
      fresh = await desktopBridge()?.orders?.get(order.id)
      checkIssueSnapshot(result.order,fresh)
    }
    assertActor(actor)
    const result = debt || !amount
      ? await posOrderApi.handOver(order.id,choice.partial ? choice.lines.map(i=>i.id) : undefined,{
          customerId:id,amount:debt,expected_picked_at:fresh.updated_at,
          ...(debt ? {balance:plan.currentDebt,limit:plan.debtLimit!,confirmed:over && limitConfirmed} : {}),
        })
      : await posOrderApi.complete(order.id,{payment_method:method==='card'?'card':'cash',shift_id:access.shift,
          cash_amount:0,card_amount:0,is_fiscal:false,expected_picked_at:fresh.updated_at})
    const resultData = result?.data
    if (!resultData?.sale_id) throw Error('Перевірте результат видачі на головному ПК.')
    return issued(order,plan,debt,resultData.rest_order_id ? {id:resultData.rest_order_id,number:resultData.rest_order_number} : undefined)
  } catch (e) {
    if (paid) throw new PaymentRecorded('Оплату ' + formatMoney(amount) + ' збережено. Видачу не підтверджено. Повторюйте лише видачу. ' + (e instanceof Error ? e.message : ''), confirmed)
    if (attempted) {
      const message = e instanceof Error ? e.message : 'Не отримано відповіді на оплату.'
      const refusal = issuePaymentRefusal(message)
      if (refusal) throw Error(refusal)
      throw new PaymentUnverified(message)
    }
    throw e
  }
}

function issued(order:Order,plan:Preview,debt:number,rest?:IssueResult['rest']):IssueResult {
  window.dispatchEvent(new CustomEvent('forsage:order-issued',{detail:{id:order.id}}))
  const message = 'Видано №' + (order.order_number ?? order.id.slice(0,8)) + ' на ' + formatMoney(plan.total) +
    (debt ? ' · у борг ' + formatMoney(debt) : '') + (plan.surplus ? ' · на рахунок клієнта ' + formatMoney(plan.surplus) : '') +
    (rest ? ' · решта у №' + rest.number + ' на ' + formatMoney(plan.rest) : '')
  return {message,rest}
}
