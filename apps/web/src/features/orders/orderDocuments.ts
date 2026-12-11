import { PrintService } from '@/lib/printService'
import { formatDate } from '@/lib/utils'
import type { CustomerOrder } from './orderApi'
import { itemsByCar, visibleOrderCars } from './orderCars'
import { orderDiscount, orderPaidAmount, orderLineAmounts } from './orderMoney'

// ─────────────────────────────────────────────────────────────
// Реквізити продавця (зберігаються локально на пристрої).
// Редагуються в Налаштуваннях → «Магазин» → «Реквізити продавця».
// ─────────────────────────────────────────────────────────────
export interface SellerRequisites {
  name: string      // ФОП Прізвище І.Б. / ТОВ «Назва»
  edrpou: string    // ЄДРПОУ або ІПН
  iban: string      // UA...
  bank: string      // Назва банку
  address: string   // Адреса
  phone: string     // Телефон
  director: string  // ПІБ, хто підписує (директор / ФОП)
}

const SELLER_KEY = 'forsage_seller_requisites'

export const EMPTY_SELLER: SellerRequisites = {
  name: '', edrpou: '', iban: '', bank: '', address: '', phone: '', director: '',
}

export function loadSellerRequisites(): SellerRequisites {
  try {
    const raw = localStorage.getItem(SELLER_KEY)
    if (!raw) return { ...EMPTY_SELLER }
    return { ...EMPTY_SELLER, ...JSON.parse(raw) }
  } catch {
    return { ...EMPTY_SELLER }
  }
}

export function saveSellerRequisites(value: SellerRequisites): void {
  localStorage.setItem(SELLER_KEY, JSON.stringify(value))
}

export function hasSellerRequisites(r: SellerRequisites): boolean {
  return !!(r.name.trim() || r.edrpou.trim() || r.iban.trim())
}

// ─────────────────────────────────────────────────────────────
// Грошові хелпери
// ─────────────────────────────────────────────────────────────
/** Гривні (число) → "1 234,56". Без символу валюти. */
function money(hrn: number): string {
  return hrn.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// ─── Сума прописом (гривні + копійки) українською ───
const ONES = ['', 'один', 'два', 'три', 'чотири', 'п’ять', 'шість', 'сім', 'вісім', 'дев’ять']
const ONES_F = ['', 'одна', 'дві', 'три', 'чотири', 'п’ять', 'шість', 'сім', 'вісім', 'дев’ять']
const TEENS = ['десять', 'одинадцять', 'дванадцять', 'тринадцять', 'чотирнадцять', 'п’ятнадцять', 'шістнадцять', 'сімнадцять', 'вісімнадцять', 'дев’ятнадцять']
const TENS = ['', '', 'двадцять', 'тридцять', 'сорок', 'п’ятдесят', 'шістдесят', 'сімдесят', 'вісімдесят', 'дев’яносто']
const HUNDREDS = ['', 'сто', 'двісті', 'триста', 'чотириста', 'п’ятсот', 'шістсот', 'сімсот', 'вісімсот', 'дев’ятсот']

function tripletToWords(n: number, feminine: boolean): string {
  const words: string[] = []
  const h = Math.floor(n / 100)
  const t = Math.floor((n % 100) / 10)
  const o = n % 10
  if (h) words.push(HUNDREDS[h])
  if (t === 1) {
    words.push(TEENS[o])
  } else {
    if (t) words.push(TENS[t])
    if (o) words.push((feminine ? ONES_F : ONES)[o])
  }
  return words.join(' ')
}

function plural(n: number, forms: [string, string, string]): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1]
  return forms[2]
}

/** 6280.50 → "Шість тисяч двісті вісімдесят гривень 50 копійок" */
export function hryvniaToWords(hrn: number): string {
  const whole = Math.floor(hrn)
  const kop = Math.round((hrn - whole) * 100)
  if (whole === 0) return `Нуль гривень ${String(kop).padStart(2, '0')} коп.`

  const parts: string[] = []
  const millions = Math.floor(whole / 1_000_000)
  const thousands = Math.floor((whole % 1_000_000) / 1000)
  const rest = whole % 1000

  if (millions) parts.push(`${tripletToWords(millions, false)} ${plural(millions, ['мільйон', 'мільйони', 'мільйонів'])}`)
  if (thousands) parts.push(`${tripletToWords(thousands, true)} ${plural(thousands, ['тисяча', 'тисячі', 'тисяч'])}`)
  if (rest) parts.push(tripletToWords(rest, false))

  let text = parts.join(' ').trim()
  text = text.charAt(0).toUpperCase() + text.slice(1)
  const hrnWord = plural(whole, ['гривня', 'гривні', 'гривень'])
  return `${text} ${hrnWord} ${String(kop).padStart(2, '0')} коп.`
}

// ─────────────────────────────────────────────────────────────
// Текст для месенджера (підтвердження клієнту)
// ─────────────────────────────────────────────────────────────
// 05.12.2026 (пакет 170): текст клієнту на узгодження — orderViberText.ts (кнопка «Для Вайбера», без артикулів).

// ─────────────────────────────────────────────────────────────
// Документи A4: рахунок-фактура і видаткова накладна
// ─────────────────────────────────────────────────────────────
const esc = PrintService.escapeHtml

function docNumber(order: CustomerOrder): string {
  return order.order_number != null ? String(order.order_number) : order.id.slice(0, 8)
}

function buyerName(order: CustomerOrder): string {
  const c = order.customer
  if (c?.full_name) return c.full_name
  if (c?.phone) return c.phone
  return 'Приватна особа'
}

function sellerBlock(s: SellerRequisites): string {
  const rows: string[] = []
  if (s.name) rows.push(`<div class="strong">${esc(s.name)}</div>`)
  if (s.edrpou) rows.push(`<div>Код ЄДРПОУ/ІПН: ${esc(s.edrpou)}</div>`)
  if (s.iban) rows.push(`<div>IBAN: ${esc(s.iban)}</div>`)
  if (s.bank) rows.push(`<div>Банк: ${esc(s.bank)}</div>`)
  if (s.address) rows.push(`<div>Адреса: ${esc(s.address)}</div>`)
  if (s.phone) rows.push(`<div>Тел.: ${esc(s.phone)}</div>`)
  if (!rows.length) rows.push('<div class="muted">Реквізити продавця не заповнені (Налаштування → Магазин → Реквізити продавця)</div>')
  return rows.join('')
}

/**
 * Позиції, за які клієнт платить. 07.12.2026 (перевірка власника): у рахунку й накладній «Разом до сплати» і сума
 * прописом враховували СКАСОВАНІ позиції — клієнт отримував документ на більшу суму. Скасовані й повернуті сюди не йдуть.
 */
function payableItems(order: CustomerOrder) {
  return order.items.filter((i) => !(i as { is_draft_note?: boolean }).is_draft_note && i.item_status !== 'canceled' && i.item_status !== 'returned')
}

/** Рядки «Знижка» й «До сплати» під таблицею, коли замовлення має знижку (ставить каса). */
function discountFoot(order: CustomerOrder, total: number): { discount: number; due: number; html: string } {
  const discount = Math.min(orderDiscount(order) / 100, total)
  if (discount <= 0) return { discount: 0, due: total, html: '' }
  const due = total - discount
  return { discount, due, html: `<tr><td colspan="5" class="r">Знижка:</td><td class="r">−${money(discount)}</td></tr><tr><td colspan="5" class="r">До сплати зі знижкою:</td><td class="r">${money(due)}</td></tr>` }
}

function itemsTable(order: CustomerOrder): { html: string; total: number } {
  let total = 0
  const rows = payableItems(order)
    .map((item, i) => {
      const unit = item.sell_price / 100
      const { goods, deposit, total: amount } = orderLineAmounts(item.sell_price, item.qty, item.core_deposit_amount)
      const sum = goods / 100
      total += amount / 100
      return `
        <tr>
          <td class="c">${i + 1}</td>
          <td>${esc(item.name)}${item.sku ? ` <span class="muted">(${esc(item.sku)})</span>` : ''}</td>
          <td class="c">${item.qty}</td>
          <td class="c">шт</td>
          <td class="r">${money(unit)}</td>
          <td class="r">${money(sum)}</td>
        </tr>${deposit > 0 ? `<tr><td></td><td>Застава за ${esc(item.name)}</td><td class="c">${item.qty}</td><td class="c">шт</td><td class="r">${money((item.core_deposit_amount ?? 0) / 100)}</td><td class="r">${money(deposit / 100)}</td></tr>` : ''}`
    })
    .join('')
  return { html: rows, total }
}

function baseStyles(): string {
  return `
    @page { size: A4; margin: 14mm 12mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Times New Roman', Georgia, serif; font-size: 12px; color: #000; margin: 0; }
    .doc { width: 100%; }
    h1 { font-size: 16px; margin: 0 0 2px; }
    .head { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 10px; }
    .party { width: 48%; font-size: 11px; line-height: 1.35; }
    .party .cap { font-weight: bold; text-transform: uppercase; font-size: 10px; color: #444; margin-bottom: 2px; }
    .strong { font-weight: bold; }
    .muted { color: #666; }
    .title { text-align: center; margin: 12px 0; border-bottom: 2px solid #000; padding-bottom: 6px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11px; }
    th, td { border: 1px solid #000; padding: 4px 6px; vertical-align: top; }
    th { background: #f0f0f0; font-size: 10px; text-transform: uppercase; }
    td.c, th.c { text-align: center; }
    td.r, th.r { text-align: right; white-space: nowrap; }
    tfoot td { font-weight: bold; }
    .totalWords { margin-top: 8px; font-size: 11px; }
    .signs { display: flex; justify-content: space-between; margin-top: 34px; font-size: 11px; }
    .sign { width: 45%; }
    .sign .line { border-top: 1px solid #000; margin-top: 26px; padding-top: 3px; text-align: center; color: #444; font-size: 10px; }
    @media print { body { -webkit-print-color-adjust: exact; } }
  `
}

function printDoc(title: string, bodyHtml: string) {
  const html = `<html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${baseStyles()}</style></head><body>${bodyHtml}</body></html>`
  PrintService.printHtml(html, { mode: 'window', width: 800, height: 1000 })
}

/** Рахунок-фактура на оплату. */
export function printInvoice(order: CustomerOrder, seller: SellerRequisites) {
  const { html: rows, total } = itemsTable(order)
  const foot = discountFoot(order, total)
  const body = `
    <div class="doc">
      <div class="head">
        <div class="party">
          <div class="cap">Постачальник</div>
          ${sellerBlock(seller)}
        </div>
        <div class="party">
          <div class="cap">Покупець</div>
          <div class="strong">${esc(buyerName(order))}</div>
          ${order.customer?.phone ? `<div>Тел.: ${esc(order.customer.phone)}</div>` : ''}
        </div>
      </div>
      <div class="title">
        <h1>Рахунок-фактура № ${esc(docNumber(order))}</h1>
        <div>від ${formatDate(order.created_at)}</div>
      </div>
      <table>
        <thead>
          <tr><th class="c">№</th><th>Найменування</th><th class="c">К-сть</th><th class="c">Од.</th><th class="r">Ціна, грн</th><th class="r">Сума, грн</th></tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr><td colspan="5" class="r">${foot.discount ? 'Разом:' : 'Разом до сплати:'}</td><td class="r">${money(total)}</td></tr>${foot.html}
        </tfoot>
      </table>
      <div class="totalWords">Усього до сплати: <span class="strong">${esc(hryvniaToWords(foot.due))}</span></div>
      <div class="signs">
        <div class="sign">Виписав(ла): <div class="line">${esc(seller.director || seller.name || '')}</div></div>
        <div class="sign">Отримав(ла): <div class="line">підпис покупця</div></div>
      </div>
    </div>`
  printDoc(`Рахунок-фактура №${docNumber(order)}`, body)
}

/** Видаткова накладна. */
export function printDeliveryNote(order: CustomerOrder, seller: SellerRequisites) {
  const { html: rows, total } = itemsTable(order)
  const foot = discountFoot(order, total)
  const itemCount = payableItems(order).length
  const body = `
    <div class="doc">
      <div class="head">
        <div class="party">
          <div class="cap">Постачальник</div>
          ${sellerBlock(seller)}
        </div>
        <div class="party">
          <div class="cap">Одержувач</div>
          <div class="strong">${esc(buyerName(order))}</div>
          ${order.customer?.phone ? `<div>Тел.: ${esc(order.customer.phone)}</div>` : ''}
        </div>
      </div>
      <div class="title">
        <h1>Видаткова накладна № ${esc(docNumber(order))}</h1>
        <div>від ${formatDate(order.created_at)}</div>
      </div>
      <table>
        <thead>
          <tr><th class="c">№</th><th>Найменування</th><th class="c">К-сть</th><th class="c">Од.</th><th class="r">Ціна, грн</th><th class="r">Сума, грн</th></tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr><td colspan="5" class="r">Разом:</td><td class="r">${money(total)}</td></tr>${foot.html}
        </tfoot>
      </table>
      <div class="totalWords">Усього найменувань ${itemCount}, на суму <span class="strong">${esc(hryvniaToWords(foot.due))}</span></div>
      <div class="signs">
        <div class="sign">Відпустив(ла): <div class="line">${esc(seller.director || seller.name || '')}</div></div>
        <div class="sign">Отримав(ла): <div class="line">підпис одержувача</div></div>
      </div>
    </div>`
  printDoc(`Видаткова накладна №${docNumber(order)}`, body)
}

// ─────────────────────────────────────────────────────────────
// Бланк замовлення (23.11.2026, план 4.3 / етап 4): читабельний, з мініатюрами позицій.
// Клієнт і авто зверху, позиції таблицею, підсумок і внесене внизу — як і на екрані.
// ─────────────────────────────────────────────────────────────
const ITEM_STATE_LABEL: Record<string, string> = {
  ordered: 'Замовлено', arrived: 'Прибуло', handed: 'Видано', canceled: 'Скасовано', returned: 'Повернено',
}

/** Стан позиції людською мовою: склад / під замовлення / замовлено (з датою) / прибуло / видано. */
export function orderItemStateText(item: { item_status?: string | null; source_type?: string | null; expected_date?: string | null }): string {
  const status = item.item_status ?? 'pending'
  const expected = item.expected_date ? ` · очікуємо ${formatDate(item.expected_date)}` : ''
  if (status !== 'pending') return (ITEM_STATE_LABEL[status] ?? status) + (status === 'ordered' ? expected : '')
  return item.source_type === 'supplier' ? 'Під замовлення' + expected : 'Є на складі'
}

/** Мініатюра: лише data: (з головного ПК) чи https:; решту адрес у бланк не вставляємо. */
function thumbHtml(src: string | undefined): string {
  if (!src || !(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src) || /^https:\/\/[^\s"'<>]+$/.test(src))) return '<div class="noimg"></div>'
  return `<img class="thumb" src="${esc(src)}" alt="">`
}

export function orderFormHtml(order: CustomerOrder, seller: SellerRequisites, thumbnails: Record<string, string> = {}): string {
  const lines = order.items.filter((i) => !(i as { is_draft_note?: boolean }).is_draft_note && i.item_status !== 'canceled')
  let total = 0
  let shown = 0
  // 10.12.2026 (пакет 190): замовлення на кілька авто — позиції групами «Авто N: …», як у бланку на екрані; номери наскрізні.
  const groups = itemsByCar(lines, order.vehicle_info)
  const row = (item: (typeof lines)[number]) => {
    const { deposit, total: amount } = orderLineAmounts(item.sell_price, item.qty, item.core_deposit_amount)
    const sum = amount / 100
    // 07.12.2026: повернута позиція лишається в бланку (зі станом), але до сплати не входить.
    if (item.item_status !== 'returned') total += sum
    shown += 1
    return `
      <tr>
        <td class="c">${shown}</td>
        <td class="c">${thumbHtml((item.product_id ? thumbnails[item.product_id] : undefined) ?? thumbnails['item:' + item.id])}</td>
        <td><div class="strong">${esc(item.name)}</div>${item.sku ? `<div class="muted">${esc(item.sku)}</div>` : ''}</td>
        <td class="c">${item.qty}</td>
        <td class="r">${money(item.sell_price / 100)}</td>
        <td class="r strong">${money(sum)}${deposit ? `<div class="muted">у т. ч. застава ${money(deposit / 100)}</div>` : ''}</td>
        <td>${esc(orderItemStateText(item))}</td>
      </tr>`
  }
  const rows = groups.map(group => (groups.length > 1 ? `<tr class="car"><td colspan="7">Авто ${group.number}: ${esc(group.title ?? '')}</td></tr>` : '')
    + group.items.map(row).join('')).join('')
  const paid = orderPaidAmount(order) / 100
  const discount = Math.min(orderDiscount(order) / 100, total)
  const due = Math.max(0, total - discount - paid)
  const v = order.vehicle_info
  const car = [v?.make, v?.model, v?.year].filter(Boolean).join(' ')
  // 10.12.2026: лише авто, для яких у бланку є позиції (після часткової видачі «по авто» — без порожнього «Авто 2»).
  const { main: mainShown, extras: extraCars } = visibleOrderCars(v, lines)
  const carCard = extraCars.length
    ? `<div class="cap">${mainShown || extraCars.length > 1 ? 'Автомобілі' : 'Автомобіль'}</div>`
      + (mainShown ? `<div class="big">Авто 1: ${esc(car || '—')}</div>${v?.vin ? `<div class="mono">VIN ${esc(v.vin)}</div>` : ''}${v?.engine_volume ? `<div>Двигун ${esc(v.engine_volume)}</div>` : ''}` : '')
      + extraCars.map(extra => `<div class="big">Авто ${extra.number}: ${esc(extra.car || '—')}</div>${extra.vin ? `<div class="mono">VIN ${esc(extra.vin)}</div>` : ''}`).join('')
    : `<div class="cap">Автомобіль</div><div class="big">${esc(car || '—')}</div>${v?.vin ? `<div class="mono">VIN ${esc(v.vin)}</div>` : ''}${v?.engine_volume ? `<div>Двигун ${esc(v.engine_volume)}</div>` : ''}`
  const shop = seller.name || 'Форсаж'
  return `
    <div class="doc order-form">
      <div class="top">
        <div><div class="shop">${esc(shop)}</div>${seller.phone ? `<div>${esc(seller.phone)}</div>` : ''}${seller.address ? `<div class="muted">${esc(seller.address)}</div>` : ''}</div>
        <div class="no">Замовлення № ${esc(docNumber(order))}<div class="date">від ${formatDate(order.created_at)}</div></div>
      </div>
      <div class="cards">
        <div class="card"><div class="cap">Клієнт</div><div class="big">${esc(buyerName(order))}</div>${order.customer?.phone ? `<div>${esc(order.customer.phone)}</div>` : ''}</div>
        <div class="card">${carCard}</div>
      </div>
      <table class="items">
        <thead><tr><th class="c">№</th><th class="c">Фото</th><th>Товар</th><th class="c">К-сть</th><th class="r">Ціна, грн</th><th class="r">Сума, грн</th><th>Стан</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <table class="sum">
        <tr><td>Разом</td><td class="r">${money(total)} грн</td></tr>
        ${discount > 0 ? `<tr><td>Знижка</td><td class="r">−${money(discount)} грн</td></tr>` : ''}
        <tr><td>Внесено</td><td class="r">${money(paid)} грн</td></tr>
        <tr class="due"><td>До сплати</td><td class="r">${money(due)} грн</td></tr>
      </table>
      ${order.pickup_deadline_at || order.pickup_cell ? `<p>${order.pickup_deadline_at ? `Забрати до: <b>${formatDate(order.pickup_deadline_at)}</b>` : ''}${order.pickup_cell ? ` · Комірка: <b>${esc(order.pickup_cell)}</b>` : ''}</p>` : ''}
      ${order.comment ? `<p class="comment">Коментар: ${esc(order.comment)}</p>` : ''}
      <div class="signs">
        <div class="sign">Менеджер <div class="line"></div></div>
        <div class="sign">Клієнт <div class="line"></div></div>
      </div>
    </div>`
}

function orderFormStyles(): string {
  return `
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, 'Segoe UI', sans-serif; font-size: 13px; color: #000; margin: 0; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #000; padding-bottom: 8px; }
    .shop { font-size: 20px; font-weight: bold; }
    .no { font-size: 20px; font-weight: bold; text-align: right; }
    .date { font-size: 13px; font-weight: normal; }
    .cards { display: flex; gap: 10px; margin: 12px 0; }
    .card { flex: 1; border: 1px solid #999; border-radius: 6px; padding: 8px 10px; }
    .cap { font-size: 10px; text-transform: uppercase; color: #555; letter-spacing: .04em; }
    .big { font-size: 16px; font-weight: bold; margin: 2px 0; }
    .mono { font-family: Consolas, monospace; }
    .items tr.car td { background: #eee; font-weight: bold; padding-top: 6px; }
    .muted { color: #555; font-size: 12px; }
    .strong { font-weight: bold; }
    table.items { width: 100%; border-collapse: collapse; }
    table.items th, table.items td { border: 1px solid #777; padding: 5px 6px; vertical-align: middle; }
    table.items th { background: #eee; font-size: 11px; text-transform: uppercase; }
    .c { text-align: center; } .r { text-align: right; white-space: nowrap; }
    .thumb { width: 52px; height: 52px; object-fit: contain; display: block; margin: 0 auto; }
    .noimg { width: 52px; height: 52px; margin: 0 auto; border: 1px dashed #bbb; border-radius: 4px; }
    table.sum { margin: 10px 0 0 auto; border-collapse: collapse; min-width: 260px; font-size: 14px; }
    table.sum td { padding: 3px 6px; }
    table.sum .due td { font-size: 18px; font-weight: bold; border-top: 2px solid #000; }
    .comment { border-left: 3px solid #999; padding-left: 8px; }
    .signs { display: flex; justify-content: space-between; margin-top: 34px; }
    .sign { width: 45%; } .sign .line { border-top: 1px solid #000; margin-top: 26px; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  `
}

/** Мініатюри з головного ПК (у програмі чи у вебі через ПК); без ПК чи довше 3 с — бланк без фото. */
export async function loadOrderThumbnails(order: CustomerOrder, read?: (ids: string[]) => Promise<Record<string, string>>): Promise<Record<string, string>> {
  const ids = [...new Set(order.items.map((item) => item.product_id).filter((id): id is string => Boolean(id)))]
  if (!ids.length || !read) return {}
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([read(ids), new Promise<Record<string, string>>((resolve) => { timer = setTimeout(() => resolve({}), 3000) })])
  } catch { return {} } finally { if (timer) clearTimeout(timer) }
}

/** Друкований бланк замовлення. */
/** Повний документ бланка (зі стилями) — для друку й перевірки. */
export function orderFormDocument(order: CustomerOrder, seller: SellerRequisites, thumbnails: Record<string, string> = {}): string {
  return `<html><head><meta charset="utf-8"><title>${esc('Замовлення №' + docNumber(order))}</title><style>${orderFormStyles()}</style></head><body>${orderFormHtml(order, seller, thumbnails)}</body></html>`
}

export function printOrderForm(order: CustomerOrder, seller: SellerRequisites, thumbnails: Record<string, string> = {}) {
  PrintService.printHtml(orderFormDocument(order, seller, thumbnails), { mode: 'window', width: 800, height: 1000 })
}
