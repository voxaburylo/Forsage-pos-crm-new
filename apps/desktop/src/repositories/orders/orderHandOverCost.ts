/**
 * 05.12.2026 (перевірка математики, слово власника «Виправ все»): видача замовлення не перевіряла правило
 * «товар не відпускається нижче закупівельної ціни ніяким чином», яке діє на касі (pos/sales.ts,
 * assertSaleNotBelowCost). Тут те саме правило для чека видачі:
 * - кожен рядок: ціна × кількість не нижче закупки × кількість (застава за сердечник не рахується);
 * - увесь чек: сума рядків мінус знижка замовлення не нижче закупки всіх рядків.
 * Бонуси клієнта — його гроші (рішення власника 21.11.2026), тому знижкою тут не вважаються.
 * Перевірка стоїть до запису — нічого не змінює.
 */
export interface HandOverCostLine {
  name: string
  qty: number
  /** Ціна продажу за одиницю, копійки. */
  unitPrice: number
  /** Закупка за одиницю, копійки (закупка рядка замовлення, інакше — картки). */
  unitCost: number
}

/**
 * Закупка рядка для чека видачі, копійки (11.12.2026, перевірка вкладки замовлень; слово власника «Виправляй»):
 * закупка рядка замовлення, а коли її немає — закупка картки товару.
 *
 * Було `item.buy_price ?? product.purchase_price`: закупка рядка зберігається числом, тож «не вказана» — це 0, а не
 * порожнє значення, і до картки справа не доходила. Рядок без закупки перевірку «не нижче закупки» проходив завжди,
 * а продаж записувався із собівартістю 0 — прибуток у звітах виходив завищений.
 */
export function handOverUnitCost(lineBuyPrice: unknown, cardPurchasePrice: unknown): number {
  const line = Math.round(Number(lineBuyPrice))
  if (Number.isFinite(line) && line > 0) return line
  const card = Math.round(Number(cardPurchasePrice))
  return Number.isFinite(card) && card > 0 ? card : 0
}

export function assertHandOverNotBelowCost(lines: HandOverCostLine[], orderDiscount: number): void {
  let goodsNet = 0
  let goodsCost = 0
  for (const line of lines) {
    const net = Math.round(line.unitPrice * line.qty)
    const cost = Math.round(Math.max(0, line.unitCost) * line.qty)
    if (cost > 0 && net < cost) {
      throw new Error(`Товар «${line.name}» не можна видати нижче закупівельної ціни. Змініть ціну в замовленні.`)
    }
    goodsNet += net
    goodsCost += cost
  }
  const discount = Math.max(0, Math.round(orderDiscount))
  if (goodsCost > 0 && goodsNet - discount < goodsCost) {
    throw new Error('Знижка замовлення опускає чек нижче закупівельної вартості товарів. Зменшіть знижку.')
  }
}
