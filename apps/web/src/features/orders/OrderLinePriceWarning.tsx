/**
 * 29.11.2026 (план замовлень, пакет 2, п. 9): позиція «під замовлення» з каталогу додавалась із закупкою 0 — програма
 * мовчала, хоча правило власника «не нижче закупки». Тепер підказка заздалегідь, у самому рядку:
 *  - закупка 0 — жовтим «вкажіть закупку» (без неї ціну продажу перевірити нічим);
 *  - продаж нижче закупки — червоним (каса однаково не дасть оформити, тут видно одразу чому).
 */
const money = (text: string | undefined) => { const value = Number(String(text ?? '').trim().replace(',', '.')); return Number.isFinite(value) ? value : 0 }

export function orderLinePriceProblem(input: { name?: string; itemType?: string; buy?: string; sell?: string }): { tone: 'warn' | 'error'; text: string } | null {
  if (input.itemType === 'service' || !String(input.name ?? '').trim()) return null
  const buy = money(input.buy), sell = money(input.sell)
  if (buy <= 0) return { tone: 'warn', text: 'Вкажіть закупку — без неї не перевірити, що продаж не нижчий за закупку.' }
  if (sell > 0 && sell < buy) return { tone: 'error', text: 'Продаж нижчий за закупку — таке замовлення не оформиться.' }
  return null
}

export function OrderLinePriceWarning(props: { name?: string; itemType?: string; buy?: string; sell?: string }) {
  const problem = orderLinePriceProblem(props)
  if (!problem) return null
  // 30.11.2026 (пакет А): підказка стоїть ПІД рядком (lg:order-[12]). Раніше вона вклинювалась посеред сітки рядка,
  // і «Під замовлення», «Замінити товар» та кошик з'їжджали під неї.
  return <p role="note" data-order-line-price={problem.tone}
    className={`col-span-full text-xs lg:order-[12] ${problem.tone === 'error' ? 'font-medium text-red-700' : 'text-amber-700'}`}>{problem.text}</p>
}
