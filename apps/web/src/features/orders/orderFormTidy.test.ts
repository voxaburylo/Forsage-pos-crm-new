import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { orderFormHasInput } from './orderFormDraft'

// 03.12.2026 (власник: «пройди тести по замовленнях: зручність заповнення, дублювання кнопок — зайві прибрати;
// простота й лаконічність»). Перепис кнопок на копії каси показав дублі; тут — сторожі, щоб вони не повернулись.
const read = (name: string) => readFileSync(path.join(__dirname, name), 'utf8')

describe('order form without duplicated controls', () => {
  it('«discard unsaved changes» appears only when something was entered', () => {
    expect(orderFormHasInput({ items: [{ name: '', sku: '' }], customerId: null, comment: '' })).toBe(false)
    expect(orderFormHasInput({})).toBe(false)
    expect(orderFormHasInput({ items: [{ name: 'Фільтр s', sku: '' }] })).toBe(true)
    expect(orderFormHasInput({ items: [{ name: '', sku: 'W67/1' }] })).toBe(true)
    expect(orderFormHasInput({ customerId: 'c1' })).toBe(true)
    expect(orderFormHasInput({ comment: ' передзвонити ' })).toBe(true)
    expect(orderFormHasInput({ newVehVin: 'WF0AXXGCDAKM12345' })).toBe(true)
    expect(read('OrderFormPage.tsx')).toContain('{(discardPrompt || orderFormHasInput(snapshot)) && <details')
    expect(read('OrderFormPage.tsx')).toContain('Відкинути незбережені правки')
  })

  it('no «back» arrows in step headers: the step buttons on top and «Назад» below already do it', () => {
    const form = read('OrderFormPage.tsx')
    for (const title of ['Назад до вибору клієнта', 'Назад до даних клієнта', 'Назад до позицій']) expect(form, title).not.toContain(title)
    expect(form).not.toContain('Завершення оформлення</h3>')
  })

  it('on a PC the last block does not repeat the customer, car and total of the header and the bottom bar', () => {
    const form = read('OrderFormPage.tsx')
    expect(form).toContain('{!isDesktop && <Card className="space-y-4">')
    // Сума під позиціями — лише коли є передоплата чи знижка (інакше та сама цифра вже в панелі). 07.12.2026: + знижка.
    expect(form).toContain('{hasValidItems && (totalPaid > 0 || discountKop > 0) && breakdown}')
    expect(form).not.toContain('До сплати:')
    expect(form.match(/<OrderFormComment /g)).toHaveLength(1)
    expect(form).not.toContain('Чернетка-підказка')
  })

  it('the bottom bar: no «До деталей»; documents under «Документи» (05.12.2026, пакет 170 — on PC too), «Для Вайбера» in view', () => {
    const bar = read('OrderFormActions.tsx')
    expect(bar).not.toContain('До деталей')
    expect(bar).not.toContain('onDetails')
    expect(bar).toMatch(/<summary aria-label="Документи" [^>]*min-h-11 [^>]*lg:min-h-9">/)
    expect(bar).toContain('>Документи</span>')
    expect(bar).toContain('<Button variant="secondary" icon={<FileText size={14} />}')
    expect(bar).toContain('<Button variant="secondary" icon={<Truck size={14} />}')
    expect(bar).toContain('<ViberCopyButton')
  })
})
