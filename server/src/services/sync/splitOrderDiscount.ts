import { AppError } from '../../middleware/errorHandler.js'

function conflict(): never {
  throw new AppError('SYNC_ORDER_SPLIT_CONFLICT', 'Суми або знижка змінилися. Перевірте обидві частини замовлення.', 409)
}

type Snapshot = { total_amount:number; discount_amount:number; items:Array<{
  id:string; item_status:string; sell_price:number; qty:number; core_deposit_amount?:number
}> }

// Каса може розділити лише вже наявну знижку. Нова сума з клієнтського знімка не приймається.
export function splitOrderDiscount(original:{total_amount:unknown;discount_amount:unknown}, issued:Snapshot, rest:Snapshot) {
  const discount = Number(original.discount_amount)
  const seen = new Set<string>()
  function goods(part:Snapshot) {
    if (!Array.isArray(part.items) || !part.items.length) conflict()
    let value = 0, deposit = 0
    for (const item of part.items) {
      if (!item?.id || seen.has(item.id)) conflict()
      seen.add(item.id)
      if (item.item_status === 'canceled') continue
      const core = item.core_deposit_amount ?? 0
      if (!Number.isFinite(item.qty) || item.qty <= 0 || !Number.isSafeInteger(item.sell_price) || item.sell_price < 0 ||
          !Number.isSafeInteger(core) || core < 0) conflict()
      value += Math.round(item.qty * item.sell_price)
      deposit += Math.round(item.qty * core)
    }
    if (!Number.isSafeInteger(part.total_amount) || part.total_amount !== value + deposit) conflict()
    return value
  }
  const first = goods(issued)
  const all = first + goods(rest)
  if (!Number.isSafeInteger(all) || !Number.isSafeInteger(discount) || discount <= 0 || discount > all ||
      issued.total_amount + rest.total_amount !== Number(original.total_amount)) conflict()
  const share = Number((BigInt(first) * BigInt(discount) + BigInt(Math.floor(all / 2))) / BigInt(all))
  if (share !== issued.discount_amount || discount - share !== rest.discount_amount) conflict()
  return { issued:share, rest:discount-share }
}
