import { randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../../db/localDatabase'
import { LocalCatalogRepository } from '../catalogRepository'
import { queueProductCatalogSnapshot } from '../productCatalogSnapshot'
import { addStockQuantity, stockQuantity, subtractStockQuantity } from '../stockQuantity'
import { assertPickingVersion, recordArrivalSource, type PickLine, type PickOrder } from './orderPicking'
import { arrivalPrefix, carryPartialArrival } from './partialReceipt'

type Line = PickLine & {
  name:string; sku?:string|null; supplier_id?:string|null; qty:number; buy_price:number; sell_price:number; core_deposit_amount?:number
}
type Order = Omit<PickOrder,'items'> & { id:string; order_number:number; created_at:string; items: Line[] }
type Card = {
  id:string; name:string; sku:string; qty_on_hand:number; updated_at:string; is_service:number; is_active:number
  requires_core_return:number; core_deposit_amount:number
}
export type LinkProduct = {
  expected_updated_at:string; product_id?:string; expected_product_updated_at?:string
  create?:boolean; sku?:string; allow_waiting?:boolean
}

const compact = (value?:string|null) => (value ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu,'')
const nameKey = (value:string) => value.normalize('NFKC').trim().replace(/\s+/gu,' ').toUpperCase()
const direct = (line:PickLine) => line.source_type === 'supplier' && line.item_type !== 'service'
// Після часткової видачі змінюється замовлення, але ідентифікатор рядка лишається.
const stockLink = (tenant:string,id:string) => 'order-existing-stock:'+tenant+':'+id

export function rememberExistingStock(db:LocalDatabase,tenant:string,id:string,productId:string,at:string) {
  db.prepare('INSERT OR REPLACE INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)')
    .run(stockLink(tenant,id),JSON.stringify(productId),at)
}

function product(db:LocalDatabase, tenant:string, id:string, line:Line) {
  const row = db.prepare('SELECT * FROM products WHERE tenant_id=? AND id=? AND deleted_at IS NULL')
    .get(tenant,id) as Card|undefined
  if (!row || !row.is_active || row.is_service) throw Error('Виберіть активну картку товару.')
  if (row.requires_core_return && row.core_deposit_amount > 0 && row.core_deposit_amount !== line.core_deposit_amount)
    throw Error('Застава не збігається. Перевірте картку та замовлення.')
  return row
}

function free(db:LocalDatabase, tenant:string, card:Card) {
  const row = db.prepare('SELECT COALESCE(SUM(qty),0) qty FROM stock_reserves WHERE tenant_id=? AND product_id=? AND deleted_at IS NULL AND released_at IS NULL AND (expires_at IS NULL OR expires_at>?)')
    .get(tenant,card.id,new Date().toISOString()) as {qty:number}
  return subtractStockQuantity(card.qty_on_hand,row.qty)
}

// У межах однієї транзакції каталог читаємо один раз навіть для повної пачки.
// Аналог, приблизна назва та перший результат пошуку не доводять ідентичність товару.
function lookup(db:LocalDatabase, tenant:string) {
  const byCode = new Map<string,string|null>(), byName = new Map<string,string|null>()
  const add = (key:string,id:string,index:Map<string,string|null>) => {
    if (key) index.set(key,index.has(key) && index.get(key)!==id ? null : id)
  }
  const index = (row:{id:string;sku:string;name:string}) => {
    add(compact(row.sku),row.id,byCode)
    add(nameKey(row.name),row.id,byName)
  }
  for (const row of db.prepare('SELECT id,sku,name FROM products WHERE tenant_id=? AND deleted_at IS NULL').iterate(tenant))
    index(row as unknown as Card)
  return (line:Line, createOnly=false, code?:string) => {
    const sku = (code ?? line.sku ?? '').trim()
    const key = compact(sku)
    if (!line.name.trim() || sku.length>100 || /[\x00-\x1f\x7f]/.test(sku) || (sku && !key))
      throw Error('Звірте назву та артикул товару.')
    const found = key ? byCode.get(key) : byName.get(nameKey(line.name))
    if (found === null || (found && createOnly))
      throw Error('Знайдено картку з таким артикулом або назвою. Виберіть «Пов’язати товар».')
    if (found) {
      const card = product(db,tenant,found,line)
      const previousPackage=!key && card.sku.startsWith('AUTO-') && line.name.trim().length>=12 &&
        db.prepare("SELECT 1 FROM inventory_movements WHERE tenant_id=? AND product_id=? AND source_type='order_arrival' AND deleted_at IS NULL LIMIT 1").get(tenant,card.id)
      if ((!key && !previousPackage) || (key && (key.length<4 || nameKey(card.sku)!==nameKey(sku)) && nameKey(card.name)!==nameKey(line.name)))
        throw Error('Звірте товар і виберіть «Пов’язати товар».')
      return card
    }
    const id=randomUUID()
    const saved = new LocalCatalogRepository(db).saveProduct({
      tenant_id:tenant, id, sku:sku || 'AUTO-'+id.replace(/-/g,'').toUpperCase(), name:line.name.trim(),
      purchase_price:line.buy_price, retail_price:line.sell_price, qty_on_hand:0,
      requires_core_return:!!line.core_deposit_amount, core_deposit_amount:line.core_deposit_amount ?? 0,
    },{ restoreArchivedSku:false })
    index(saved)
    return product(db,tenant,saved.id,line)
  }
}

function bind(db:LocalDatabase,tenant:string,order:Order,line:Line,id:string,at:string,waiting=false) {
  const r=db.prepare('UPDATE customer_order_items SET product_id=?,item_status=?,updated_at=?,dirty_at=? WHERE tenant_id=? AND id=? AND order_id=? AND deleted_at IS NULL AND (product_id IS NULL OR product_id=\'\')')
    .run(id,waiting?'ordered':line.item_status,at,at,tenant,line.id,order.id)
  if (r.changes!==1) throw Error('Позицію вже змінено. Оновіть замовлення.')
}

// Ручна прив’язка до картки, зокрема вже оприбуткованої накладною. Не додає залишок.
export function bindOrderProduct(db:LocalDatabase,tenant:string,order:Order,itemId:string,input:LinkProduct,canCreate:boolean,at:string) {
  assertPickingVersion(order,input?.expected_updated_at)
  const line=order.items.find(i=>i.id===itemId)
  if (!line || line.product_id || !direct(line) || !['pending','ordered','arrived'].includes(line.item_status))
    throw Error('Можна прив’язати лише відкриту позицію постачальника без картки.')
  const create=input.create===true
  if (create && !canCreate) throw Error('Недостатньо прав для створення товару.')
  if (create ? input.product_id!=null || (input.sku!=null && typeof input.sku!=='string')
    : typeof input.product_id!=='string' || !input.product_id) throw Error('Виберіть одну картку товару.')
  const card=create ? lookup(db,tenant)(line,true,input.sku) : product(db,tenant,input.product_id!,line)
  if (!create && (!input.expected_product_updated_at || input.expected_product_updated_at!==card.updated_at))
    throw Error('Картка змінилася. Знайдіть і звірте товар ще раз.')
  const enough=free(db,tenant,card)>=line.qty
  const waiting=line.item_status==='arrived' && !enough
  if (waiting && input.allow_waiting!==true) throw Error('Недостатньо вільного залишку. Підтвердьте очікування накладної.')
  if (line.partial_received_qty) {
    const key=arrivalPrefix(tenant,order.id,line.id)+JSON.stringify(card.id)+']'
    if (create || !db.prepare(`SELECT 1 FROM app_meta WHERE key=? AND json_extract(value_json,'$.version')=(
      SELECT updated_at FROM customer_order_items WHERE tenant_id=? AND order_id=? AND id=?)`).get(key,tenant,order.id,line.id))
      throw Error('Картка не збігається з частковим приходом. Звірте накладну.')
    carryPartialArrival(db,tenant,order.id,line.id,at)
  }
  bind(db,tenant,order,line,card.id,at,waiting)
  // Вибрано вже наявний товар або явно погоджено очікування накладної.
  // Повторна відмітка в замовленні не повинна створити ще один прихід.
  if (waiting || (enough && line.item_status!=='arrived')) {
    rememberExistingStock(db,tenant,line.id,card.id,at)
  }
  if (line.item_status==='arrived') recordArrivalSource(db,tenant,order.id,line,waiting?'ordered':'arrived',at,'invoice')
  return {created:create,awaiting_invoice:waiting}
}

function packageBalance(db:LocalDatabase,tenant:string,id:string,productId:string) {
  const row=db.prepare("SELECT COALESCE(SUM(qty_delta),0) qty FROM inventory_movements WHERE tenant_id=? AND source_id=? AND product_id=? AND source_type IN ('order_arrival','order_arrival_undo') AND deleted_at IS NULL")
    .get(tenant,id,productId) as {qty:number}
  return stockQuantity(row.qty)
}

// Рух надходження прив’язано до рядка. Це фізично отриманий товар, а не платіж чи друга накладна.
// Зміна кількості та бронь у тій самій транзакції. Копія сервера отримує абсолютний залишок.
function movement(db:LocalDatabase,tenant:string,order:Order,line:Line,card:Card,qty:number,at:string) {
  const after=addStockQuantity(card.qty_on_hand,qty)
  if (after<0) throw Error('Недостатньо товару. Звірте залишок перед зміною приймання.')
  const stamp=new Date(Math.max(Date.parse(at),Date.parse(card.updated_at)+1 || 0)).toISOString()
  db.prepare('UPDATE products SET qty_on_hand=?,updated_at=?,dirty_at=? WHERE tenant_id=? AND id=?')
    .run(after,stamp,stamp,tenant,card.id)
  db.prepare('INSERT INTO inventory_movements(id,tenant_id,product_id,source_type,source_id,qty_delta,qty_after,unit_cost,notes,dirty_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(randomUUID(),tenant,card.id,qty>0?'order_arrival':'order_arrival_undo',line.id,qty,after,line.buy_price,
      (qty>0?'Прийнято':'Скасовано приймання')+' для замовлення №'+order.order_number,null,stamp,stamp)
  // Підписаний знімок передасть актуальний залишок, а звичайна картка зможе
  // пройти раніше за бронь, якщо чергу було стиснуто після роботи офлайн.
  queueProductCatalogSnapshot(db,card.id,tenant,stamp)
}

export function receivePackages(db:LocalDatabase,tenant:string,order:Order,ids:Set<string>,at:string,confirmOld=false) {
  let find:ReturnType<typeof lookup>|undefined
  const existing=new Set<string>()
  for(const line of order.items) {
    if (!ids.has(line.id)) continue
    if (line.partial_received_qty && line.partial_received_qty<line.qty)
      throw Error('За накладною надійшла лише частина. Звірте кількість для часткової видачі.')
    if (!direct(line) || !['ordered','pending','arrived'].includes(line.item_status) || !(stockQuantity(line.qty)>0))
      throw Error('Звірте вибрані позиції перед прийманням.')
    const card=line.product_id ? product(db,tenant,line.product_id,line) : (find??=lookup(db,tenant))(line)
    if (packageBalance(db,tenant,line.id,card.id)!==0) throw Error('Цю позицію вже оприбутковано. Оновіть замовлення.')
    const invoice=db.prepare(`SELECT 1 FROM supply_invoice_items i
      JOIN supply_invoices s ON s.id=i.invoice_id AND s.tenant_id=i.tenant_id
      JOIN customer_order_items l ON l.tenant_id=i.tenant_id AND l.id=?
      WHERE i.tenant_id=? AND i.product_id=? AND i.deleted_at IS NULL AND s.status='posted' AND s.deleted_at IS NULL
        AND (s.supplier_id IS NULL OR l.supplier_id IS NULL OR s.supplier_id=l.supplier_id)
        AND coalesce(s.posted_at,s.created_at)>=min(?,l.created_at) LIMIT 1`).get(line.id,tenant,card.id,order.created_at)
    const linked=line.product_id && db.prepare('SELECT 1 FROM app_meta WHERE key=? AND value_json=?')
      .get(stockLink(tenant,line.id),JSON.stringify(card.id))
    if (invoice && (confirmOld || !line.product_id))
      throw Error('Є проведена накладна на «'+line.name+'». Звірте прихід та виберіть «Пов’язати товар».')
    if (invoice || linked) {
      if (free(db,tenant,card)<line.qty)
        throw Error('Недостатньо вільного товару «'+line.name+'». Звірте накладну й бронь.')
      existing.add(line.id)
    }
    if (!line.product_id) bind(db,tenant,order,line,card.id,at)
    if (!existing.has(line.id)) movement(db,tenant,order,line,card,line.qty,at)
    if (confirmOld) recordArrivalSource(db,tenant,order.id,{...line,item_status:'ordered'},'arrived',at,'manual')
  }
  return existing
}

export function undoPackage(db:LocalDatabase,tenant:string,order:Order,item:PickLine,at:string,canReceive:boolean) {
  if (!direct(item) || !item.product_id || item.item_status!=='arrived') return
  const qty=packageBalance(db,tenant,item.id,item.product_id)
  if (!qty) return
  const line=item as Line
  const card=product(db,tenant,item.product_id,line)
  const own=db.prepare("SELECT COALESCE(SUM(qty),0) qty FROM stock_reserves WHERE order_id=? AND tenant_id=? AND product_id=? AND deleted_at IS NULL AND released_at IS NULL AND (expires_at IS NULL OR expires_at>?)")
    .get(order.id,tenant,card.id,new Date().toISOString()) as {qty:number}
  const needed=order.items.reduce((sum,i)=>i.product_id===card.id && i.item_type!=='service' &&
    i.item_status!=='canceled' && (i.source_type==='warehouse'||i.item_status==='arrived') ? addStockQuantity(sum,i.qty) : sum,0)
  if (!canReceive || qty!==line.qty || addStockQuantity(free(db,tenant,card),own.qty)<needed)
    throw Error('Звірте кількість і право на приймання. Залишок не змінено.')
  movement(db,tenant,order,line,card,-qty,at)
}

// Редактор може змінити коментар і ціну, але не замінити вже прийнятий пакет.
export function protectReceivedLines(db:LocalDatabase,tenant:string,prior:Order,next:Line[]) {
  const incoming=new Map(next.map(i=>[i.id,i]))
  for(const line of prior.items) {
    if (!direct(line) || !line.product_id || line.item_status!=='arrived') continue
    if (packageBalance(db,tenant,line.id,line.product_id)<=0) continue
    const row=incoming.get(line.id)
    if (!row || !direct(row) || row.product_id!==line.product_id || row.item_status!=='arrived' || row.qty!==line.qty ||
        (row.supplier_id ?? null)!==(line.supplier_id ?? null) || compact(row.sku)!==compact(line.sku))
      throw Error('Спочатку скасуйте приймання цієї позиції або звірте її з коміркою.')
  }
}
