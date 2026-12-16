import { desktopBridge } from '@/lib/desktopBridge'
import { payer } from './settlementRevision'
import { orderDue, orderPaidAmount } from './orderMoney'

type Identity = {id:string; customer_id?:string|null; customer?:{id:string}|null}
export async function confirmedReceipt(saleId:string, customerId:string|null) {
  try {
    const sale=await desktopBridge()?.pos?.getSale?.(saleId)
    if (sale?.id!==saleId || sale.deleted_at || !sale.sale_number || sale.customer_id!==undefined && payer(sale)!==customerId) return ''
    return String(sale.sale_number)
  } catch { return '' }
}

// No writes or delayed automatic resubmission after an interrupted acknowledgement.
export async function readOrderResult(expected:Identity) {
  try {
    const order=await desktopBridge()?.orders?.get?.(expected.id)
    if (!order || order.id!==expected.id || order.lan_sync || !order.updated_at || payer(order)!==payer(expected) ||
      (order.customer?.id??null)!==payer(expected)) return null
    if (order.status==='completed' && order.sale_id) {
      const receipt=await confirmedReceipt(order.sale_id,payer(expected))
      return {order, issued:true, message:receipt?'Видано, чек №'+receipt+'.':'Видачу підтверджено на касі.'}
    }
    if (order.sale_id || !Number.isSafeInteger(order.total_amount) || !Number.isSafeInteger(order.total_paid) ||
      !['new','quoted','lead','ready','ordered','arrived','in_progress','called','no_answer'].includes(order.status)) return null
    const paid=orderPaidAmount(order)
    const message=paid && !orderDue(order) && order.total_amount>0 ? 'Оплачено повністю. Залишилося видати товар.' : ''
    return {order,issued:false,message}
  } catch { return null }
}
