import { PrintService } from '@/lib/printService'
import { itemReadyToHandOver } from './orderReadiness'
import { orderLineAmounts, orderPaidAmount, type MoneyOrder } from './orderMoney'
import { orderContact } from './quickDraft'
import { isTerminalOrderStatus } from './orderStatus'
import { customerName } from './customerLabel'

/**
 * 23.11.2026 (план C3): повідомлення клієнту «замовлення прибуло» і наклейка на товар.
 * Повідомлення не відправляється саме: касир копіює текст або відкриває Viber/SMS з номером клієнта.
 */

/** Український номер у вигляді +380XXXXXXXXX; інше (короткий, чужий, порожній) — null, щоб не писати не туди. */
export function ukrainianPhone(raw: string | null | undefined): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '')
  const full = digits.length === 12 && digits.startsWith('380') ? digits
    : digits.length === 10 && digits.startsWith('0') ? '38' + digits
      : digits.length === 9 ? '380' + digits
        : null
  return full ? '+' + full : null
}

export function arrivalMessage(input: { order_number: number | null; customer_name?: string | null; complete: boolean }, shopName = 'Форсаж'): string {
  const name = input.customer_name?.trim()
  const greeting = name ? `Добрий день, ${name}!` : 'Добрий день!'
  const number = input.order_number == null ? '' : ' № ' + input.order_number
  return input.complete
    ? `${greeting} Ваше замовлення${number} прибуло в магазин «${shopName}». Можна забирати.`
    : `${greeting} Частина вашого замовлення${number} прибула в магазин «${shopName}». Решту чекаємо — повідомимо.`
}

type NoticeItem = {
  item_status: string; product_id?: string|null; source_type?: string | null; item_type?: string; is_draft_note?: boolean
  sell_price?: number; qty?: number; core_deposit_amount?: number | null; partial_received_qty?: number | null
}
type NoticeOrder = Partial<MoneyOrder> & {
  status: string; order_number: number | null; lan_sync?: unknown
  customer_id?:string|null; customer?: { full_name?: string | null } | null; vehicle_info?:unknown
  items: NoticeItem[]
}
const ready = (i:NoticeItem,status:string) => Boolean(i.product_id?.trim()) &&
  (i.item_status === 'arrived' || (i.item_type === 'service' && itemReadyToHandOver(i,status)))
const hryvnias = (kop:number) => (kop/100).toLocaleString('uk-UA',{minimumFractionDigits:kop%100 ? 2 : 0})
  .replace(/[\u00a0\u202f]/g,' ')+' грн'

// Match partialPlan in the till: discount applies to goods, the core charge stays intact.
// Never quote the full balance for just the ready part, or publish a sum from inconsistent lines.
function arrivalAmounts(order:NoticeOrder,items:NoticeItem[],complete:boolean) {
  let goods=0, deposits=0, selected=0, security=0
  for (const item of items) {
    const price=Number(item.sell_price), qty=Number(item.qty), core=Number(item.core_deposit_amount??0)
    if (item.sell_price==null || !Number.isSafeInteger(price) || price<0 || !Number.isSafeInteger(core) || core<0 || !(qty>0)) return []
    const row=orderLineAmounts(price,qty,core)
    goods+=row.goods
    deposits+=row.deposit
    if (ready(item,order.status)) { selected+=row.goods; security+=row.deposit }
  }
  const discount=Number(order.discount_amount??0)
  const total=Number(order.total_amount)
  if (!Number.isSafeInteger(total) || total!==goods+deposits || !Number.isSafeInteger(discount) || discount<0 || discount>goods) return []
  if (![order.total_paid??0,order.prepayment??0].every(n=>Number.isSafeInteger(Number(n)) && Number(n)>=0)) return []
  const paid=orderPaidAmount({...order,total_amount:total})
  if (paid>total-discount) return []
  const share=goods ? Number((BigInt(discount)*BigInt(selected)+BigInt(Math.floor(goods/2)))/BigInt(goods)) : 0
  const amount=selected+security-share
  return [
    (complete ? 'Сума' : 'За готові позиції')+' — '+hryvnias(amount),
    ...(paid ? ['Внесено за замовлення — '+hryvnias(paid)] : []),
    'До сплати зараз — '+hryvnias(Math.max(0,amount-paid)),
  ]
}

/** A warehouse reservation alone does not mean the item is in the pickup bag. */
export function orderArrivalNotice(order: NoticeOrder) {
  if (order.lan_sync || ['lead', 'quoted'].includes(order.status) || isTerminalOrderStatus(order.status)) return null
  const items = order.items.filter(item => !item.is_draft_note && !['canceled', 'returned', 'handed'].includes(item.item_status))
  const goods = items.filter(item => item.item_type !== 'service')
  if (!goods.length || goods.some(i => i.item_status==='arrived' && !i.product_id?.trim())) return null
  const complete = items.every(i=>ready(i,order.status))
  const name=customerName({full_name:orderContact(order).name},'')
  if (!complete && !goods.some(item => ready(item,order.status))) {
    // A posted invoice may cover only some units. Do not promise issue or quote the whole line.
    const line=goods[0]
    const received=Number(line.partial_received_qty), qty=Number(line.qty)
    if (goods.length!==1 || line.source_type!=='supplier' || !['ordered','pending'].includes(line.item_status) ||
      !Number.isFinite(qty) || !(received>0 && received<qty)) return null
    const intro=arrivalMessage({order_number:order.order_number,customer_name:name,complete:false})
    return {complete:false,message:intro+'\nОтримали '+received.toLocaleString('uk-UA')+' з '+qty.toLocaleString('uk-UA')+'.'}
  }
  const supplierArrived=goods.some(item=>item.item_status==='arrived' && item.source_type!=='warehouse')
  const intro=supplierArrived ? arrivalMessage({order_number:order.order_number,customer_name:name,complete})
    : 'Добрий день'+(name?', '+name:'')+'! '+(complete?'Ваше замовлення':'Частина вашого замовлення')+
      (order.order_number==null?'':' № '+order.order_number)+(complete?' готове':' готова')+' в магазині «Форсаж».'
  const count=goods.filter(i=>ready(i,order.status)).length
  const message=[intro,'Готово '+count+' з '+goods.length+' поз.',...arrivalAmounts(order,items,complete)]
  return { complete, message:message.join('\n') }
}

/** Посилання для Viber (відкриває чат із номером) і SMS (на телефоні — з готовим текстом). */
export function arrivalLinks(phone: string | null | undefined, message: string): { viber: string; sms: string } | null {
  const number = ukrainianPhone(phone)
  if (!number) return null
  return {
    viber: 'viber://chat?number=' + encodeURIComponent(number),
    sms: 'sms:' + number + '?body=' + encodeURIComponent(message),
  }
}

export interface OrderLabel {
  order_number: number
  customer_name: string | null
  customer_phone: string | null
  items: Array<{ name: string; qty: number }>
}

const quantity = (value: number) => Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)))

/**
 * Наклейка на пришедший товар: номер замовлення, імʼя, телефон і що це — щоб на полиці було видно, чий товар.
 * Розмір — як у цінника з налаштувань етикеток; друкується тим самим шляхом (printLabelDocument).
 */
export function buildOrderLabelDocument(labels: readonly OrderLabel[], size: { width_mm?: number; height_mm?: number } = {}) {
  if (!labels.length) throw new Error('Немає наклейок для друку.')
  const w = Math.max(30, Math.min(120, Number(size.width_mm) || 58))
  const h = Math.max(20, Math.min(100, Number(size.height_mm) || 40))
  const esc = PrintService.escapeHtml
  const pages = labels.map((label, index) => {
    const items = label.items.map(item => `${item.name} × ${quantity(item.qty)}`).join('; ')
    return `<section class="label-page${index < labels.length - 1 ? ' has-next' : ''}"><div class="label-content">
      <div class="no">Замовлення № ${esc(String(label.order_number))}</div>
      <div class="name">${esc(label.customer_name?.trim() || 'Клієнт без імені')}</div>
      <div class="phone">${esc(label.customer_phone?.trim() || '')}</div>
      <div class="items">${esc(items)}</div>
    </div></section>`
  }).join('')
  const html = `<!DOCTYPE html>
<html lang="uk"><head><meta charset="utf-8"><title>Наклейки замовлень ${w}×${h} мм</title><style>
  @page { margin: 0; size: ${w}mm ${h}mm; }
  html, body { margin: 0 !important; padding: 0 !important; width: ${w}mm; background: #fff; }
  *, *::before, *::after { box-sizing: border-box; }
  body { font-family: Arial, sans-serif; color: #000; }
  .label-page { display: block; position: relative; width: ${w}mm; height: ${h}mm; padding: 1.5mm; overflow: hidden; break-inside: avoid; page-break-inside: avoid; }
  .label-page.has-next { break-after: page; page-break-after: always; }
  .label-content { width: 100%; height: 100%; overflow: hidden; display: flex; flex-direction: column; gap: .6mm; }
  .no { font-size: 9pt; font-weight: 700; }
  .name { font-size: 13pt; font-weight: 700; line-height: 1.05; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .phone { font-size: 11pt; font-weight: 700; font-family: 'Courier New', monospace; }
  .items { font-size: 7pt; line-height: 1.1; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
</style></head><body>${pages}</body></html>`
  return { html, title: `Наклейки замовлень ${w}×${h} мм`, widthMm: w, heightMm: h, count: labels.length }
}
