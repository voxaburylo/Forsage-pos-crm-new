type ReceiptItem = {item_status?:string|null;item_type?:string|null;source_type?:string|null;product_id?:string|null;qty?:number;partial_received_qty?:number}

/** Do not turn stock, a supplier promise or a SKU-only match into a physical count. */
export function receivedUnits(item:ReceiptItem) {
  const count=item.partial_received_qty
  return item.source_type==='supplier' && item.item_type!=='service' && !!item.product_id?.trim() &&
    (item.item_status==='ordered' || item.item_status==='pending') && Number.isSafeInteger(item.qty) &&
    typeof count==='number' && Number.isSafeInteger(count) && count>0 && count<(item.qty??0) ? count : 0
}

export function receiptCheckKey(item:ReceiptItem & {id:string},version:string,customer?:string) {
  return JSON.stringify([item.id,item.product_id,item.qty,receivedUnits(item),version,customer])
}

export function receiptLine(item:ReceiptItem & {id:string},qty:number) {
  const count=receivedUnits(item)
  return count ? {id:item.id,qty,verified_received:count} : {id:item.id,qty}
}
