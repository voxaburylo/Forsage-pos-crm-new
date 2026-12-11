import { formatMoney, formatDate } from "@/lib/utils"
import { PrintService } from "@/lib/printService"
import { renderBarcodeSvg } from "@/lib/barcodeSvg"
import type { CustomerOrder } from "./orderApi"
import { itemsByCar, visibleOrderCars } from "./orderCars"
import { orderDiscount, orderDue, orderLineAmounts, orderPaidAmount } from "./orderMoney"
import { receiptPaidState } from "./orderReceiptState"

export function printOrderReceipt(order: CustomerOrder, shopName = "ФОРСАЖ") {
  const receiptWidth = Number(localStorage.getItem("forsage_receipt_width_mm")) === 80 ? 80 : 58
  const sidePadding = receiptWidth === 80 ? 4 : 3
  const customer = order.customer
  const vehicle = order.vehicle_info
  // 07.12.2026: залишок зі знижкою (orderMoney.ts); скасовані позиції в квитанції не друкуємо.
  const totalPaid = orderPaidAmount(order)
  const discount = orderDiscount(order)
  const remaining = orderDue(order)
  // 11.12.2026: скасоване чи безоплатне замовлення — без напису «оплачено повністю» (orderReceiptState.ts).
  const paidState = receiptPaidState(order)

  const esc = PrintService.escapeHtml

  // 10.12.2026 (пакет 190): замовлення на кілька авто — позиції групами «Авто N: …», номери наскрізні.
  const lines = order.items.filter(item => item.item_status !== 'canceled' && !item.is_draft_note)
  const groups = itemsByCar(lines, vehicle)
  let shown = 0
  // 11.12.2026: застава за стару деталь — окремим рядком під позицією: раніше рядки були без застави, а підсумок із
  // нею, і сума рядків не сходилась із «ЗАГАЛЬНА СУМА».
  const itemHtml = (item: CustomerOrder['items'][number]) => {
    const { goods, deposit } = orderLineAmounts(item.sell_price, item.qty, item.core_deposit_amount)
    return `
    <div style="margin-bottom: 1mm;">
      <div>${++shown}. ${esc(item.name)}</div>
      <div style="display: flex; justify-content: space-between; padding-left: 3mm; font-size: 9px;">
        <span>${item.qty} шт × ${formatMoney(item.sell_price)}</span>
        <span style="font-weight: bold;">${formatMoney(goods)}</span>
      </div>
      ${deposit > 0 ? `<div style="display: flex; justify-content: space-between; padding-left: 3mm; font-size: 9px;">
        <span>Застава за стару деталь</span>
        <span style="font-weight: bold;">${formatMoney(deposit)}</span>
      </div>` : ""}
      ${item.sku ? `<div style="font-size: 8px; color: #666; padding-left: 3mm;">Арт: ${esc(item.sku)}</div>` : ""}
    </div>
  `
  }
  const itemsHtml = groups.map(group => (groups.length > 1 ? `<div class="rp-bold" style="margin: 1.5mm 0 0.5mm;">Авто ${group.number}: ${esc(group.title ?? "")}</div>` : "")
    + group.items.map(itemHtml).join("")).join("")
  // 10.12.2026: лише авто, для яких є позиції (після часткової видачі «по авто» — без порожнього «Авто 2»).
  const { main: mainShown, extras: extraCars } = visibleOrderCars(vehicle, lines)

  const printContent = `
    <div class="rp">
      <div class="rp-center rp-bold rp-lg">${esc(shopName)}</div>
      <div class="rp-center rp-sm">Замовлення автозапчастин</div>
      ${order.order_number != null ? `<div class="rp-center rp-bold">Замовлення №${order.order_number}</div>` : ""}
      <hr class="rp-dash" />
      <div>Дата: ${formatDate(order.created_at)}</div>
      ${order.pickup_deadline_at ? `<div>Дедлайн: ${formatDate(order.pickup_deadline_at)}</div>` : ""}
      <hr class="rp-dash" />
      <div class="rp-bold">КЛІЄНТ</div>
      <div>${customer?.full_name ? esc(customer.full_name) : "—"}</div>
      ${customer?.phone ? `<div>${esc(customer.phone)}</div>` : ""}
      ${vehicle ? `
        <div style="margin-top: 2mm;" class="rp-bold">${extraCars.length && (mainShown || extraCars.length > 1) ? "АВТОМОБІЛІ" : "АВТОМОБІЛЬ"}</div>
        ${mainShown ? `
        <div>${extraCars.length ? "Авто 1: " : ""}${[vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(" ")}</div>
        ${vehicle.engine_volume ? `<div>Двигун: ${esc(vehicle.engine_volume)}</div>` : ""}
        ${vehicle.vin ? `<div>VIN: ${esc(vehicle.vin)}</div>` : ""}` : ""}
        ${extraCars.map(car => `<div style="margin-top: 1mm;">Авто ${car.number}: ${esc(car.car || "—")}</div>${car.vin ? `<div>VIN: ${esc(car.vin)}</div>` : ""}`).join("")}
      ` : ""}
      <hr class="rp-dash" />
      <div class="rp-bold" style="margin-bottom: 1mm;">ДЕТАЛІ</div>
      ${itemsHtml}
      <hr class="rp-dash" />
      ${discount > 0 ? `
        <div class="rp-row" style="font-size: 9px;"><span>Сума:</span><span>${formatMoney(order.total_amount)}</span></div>
        <div class="rp-row" style="font-size: 9px;"><span>Знижка:</span><span>−${formatMoney(discount)}</span></div>
      ` : ""}
      <div class="rp-row rp-total">
        <span>ЗАГАЛЬНА СУМА:</span>
        <span>${formatMoney(order.total_amount - discount)}</span>
      </div>
      ${totalPaid > 0 ? `
        <div class="rp-row" style="font-size: 9px; color: #2563eb;">
          <span>Сплачено:</span>
          <span>${formatMoney(totalPaid)}</span>
        </div>
      ` : ""}
      ${remaining > 0 ? `
        <div class="rp-row" style="font-size: 10px;">
          <span>Залишок до сплати:</span>
          <span style="color: #ea580c; font-weight: bold;">${formatMoney(remaining)}</span>
        </div>
      ` : ""}
      ${paidState === 'paid' ? `
        <div class="rp-center" style="color: #16a34a; font-weight: bold; margin-top: 2mm; font-size: 10px;">
          ✅ ОПЛАЧЕНО ПОВНІСТЮ
        </div>
      ` : ""}
      ${paidState === 'canceled' ? `
        <div class="rp-center" style="font-weight: bold; margin-top: 2mm; font-size: 10px;">
          ЗАМОВЛЕННЯ СКАСОВАНО
        </div>
      ` : ""}
      ${order.order_number != null ? `
        <div class="rp-center" style="margin-top: 2mm;">
          ${renderBarcodeSvg(`ORD-${order.order_number}`, { height: 30 })}
          <div style="font-size: 8px;">Відскануйте на касі, щоб внести задаток чи оплату</div>
        </div>
      ` : ""}
      <hr class="rp-dash" />
      <div class="rp-center rp-sm">З повагою, команда ${esc(shopName)}</div>
    </div>
  `

  const html = `
    <html>
      <head>
        <title>Квитанція замовлення</title>
        <style>
          @page { margin: 0; size: ${receiptWidth}mm auto; }
          html, body { width: ${receiptWidth}mm; margin: 0; padding: 0; background: #fff; }
          * { box-sizing: border-box; }
          body { font-family: monospace; font-size: 10px; }
          .rp { width: ${receiptWidth}mm; max-width: ${receiptWidth}mm; margin: 0; padding: 2mm ${sidePadding}mm 4mm; overflow: hidden; overflow-wrap: anywhere; background: #fff; color: #000; }
          .rp-center { text-align: center; }
          .rp-bold { font-weight: bold; }
          .rp-lg { font-size: 12px; }
          .rp-sm { font-size: 8px; color: #666; }
          .rp-dash { border: none; border-top: 1px dashed #000; margin: 2mm 0; }
          .rp-row { display: flex; justify-content: space-between; gap: 2mm; }
          .rp-row > :last-child { flex-shrink: 0; text-align: right; }
          .rp-total { font-size: 11px; font-weight: bold; }
          @media print { body { -webkit-print-color-adjust: exact; } }
        </style>
      </head>
      <body>${printContent}</body>
    </html>
  `

  PrintService.printHtml(html, {
    mode: "window",
    width: 400,
    height: 600
  })
}
