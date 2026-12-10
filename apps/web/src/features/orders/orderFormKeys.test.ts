import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { customerEnterAction, focusLastLineName, pickSearchFallback, searchFallbackButtons } from './orderFormKeys'
import { orderFormMainAction } from './OrderFormActions'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const always = () => true

// Тести вебу йдуть без браузерного середовища, тому сторінку заміняє проста підробка: елементи з міткою й діями.
type Fake = { id: string; mark: string; disabled?: boolean; click: () => void; focus: () => void; select: () => void }
function fakePage(elements: Array<{ id: string; mark: string; disabled?: boolean }>) {
  const log: string[] = []
  const nodes: Fake[] = elements.map(element => ({ ...element,
    click: () => { log.push('click:' + element.id) }, focus: () => { log.push('focus:' + element.id) }, select: () => { log.push('select:' + element.id) } }))
  const root = { querySelectorAll: (selector: string) => nodes.filter(node => selector.includes('[' + node.mark + ']')) } as unknown as ParentNode
  return { root, log }
}

// 30.11.2026 (план замовлень, пакет А): тестова робота менеджером — де без миші було не обійтись.
describe('order form keyboard', () => {
  it('Enter in the customer search picks the only customer found; several — goes to the list; while loading — waits', () => {
    expect(customerEnterAction({ query: '0966429071', loading: false, count: 1 })).toBe('pick')
    expect(customerEnterAction({ query: '0966', loading: false, count: 4 })).toBe('focus-list')
    expect(customerEnterAction({ query: '0966', loading: true, count: 0 })).toBe('wait')
    expect(customerEnterAction({ query: '0966', loading: false, count: 0 })).toBe('none')
    // Порожній пошук показує останніх клієнтів — Enter нікого навмання не вибирає.
    expect(customerEnterAction({ query: ' ', loading: false, count: 5 })).toBe('none')
  })

  it('with nothing in stock Enter takes «Раніше замовляли» first, then the first «Де є» row; ↓ moves the cursor there', () => {
    const { root, log } = fakePage([
      { id: 'omega', mark: 'data-avail-pick' }, { id: 'before', mark: 'data-part-suggestion-pick' }, { id: 'off', mark: 'data-avail-pick', disabled: true },
    ])
    expect(searchFallbackButtons(root, always).map(button => button.id)).toEqual(['before', 'omega'])
    expect(pickSearchFallback('Enter', root, always)).toBe(true)
    expect(pickSearchFallback('ArrowDown', root, always)).toBe(true)
    expect(log).toEqual(['click:before', 'focus:before'])
    expect(pickSearchFallback('a', root, always)).toBe(false)
    // Нічого не знайдено ніде — клавіша не перехоплюється.
    expect(pickSearchFallback('Enter', fakePage([]).root, always)).toBe(false)
    expect(pickSearchFallback('Enter', null, always)).toBe(false)
    // Прихована (телефонна чи ПК-версія «Де є») кнопка не рахується.
    expect(searchFallbackButtons(root, button => button.id !== 'before').map(button => button.id)).toEqual(['omega'])
  })

  it('after «Новий рядок» the cursor is in the name of the new line', () => {
    const { root, log } = fakePage([{ id: 'first', mark: 'data-order-line-name' }, { id: 'other', mark: 'data-other' }, { id: 'new', mark: 'data-order-line-name' }])
    expect(focusLastLineName(root)).toBe(true)
    expect(log).toEqual(['focus:new', 'select:new'])
    expect(focusLastLineName(fakePage([]).root)).toBe(false)
    expect(focusLastLineName(null)).toBe(false)
  })

  it('Ctrl+Enter is the main action of the bar: register a new form or a draft, save changes of a registered order', () => {
    expect(orderFormMainAction(false, true)).toBe('order')
    expect(orderFormMainAction(true, true)).toBe('order')
    expect(orderFormMainAction(true, false)).toBe('save')
  })

  it('wiring in the form', () => {
    const form = read('./OrderFormPage.tsx')
    expect(form).toContain('onPick: handleCustomerSelect, focusWhen: !loading && !id && isDesktop && step === 1,')
    expect(form).toContain('onKeyDown={onCustomerSearchKey}')
    const hook = read('./useCustomerSearchKeys.ts')
    expect(hook).toContain("if (action === 'pick') onPick(customers[0])")
    expect(hook).toContain('if (options.focusWhen) inputRef.current?.focus()')
    expect(form).toContain('pickSearchFallback(e.key, searchExtrasRef.current)')
    // 10.12.2026: кілька авто — курсор у новий рядок вибраного авто; одне авто — як було.
    expect(form).toContain("focusLastLineName(document.querySelector(cars.extraCars.length ? `[data-order-car=\"${carNumber(cars.extraCars, cars.activeCar)}\"]` : '[data-order-items-table]'))")
    expect(read('./OrderLineRow.tsx')).toContain('<input data-order-line-name value={row.name}')
    expect(read('./OrderPartSuggestions.tsx')).toContain('data-part-suggestion-pick')
    expect(read('./OrderSearchTable.tsx')).toContain('data-avail-pick')
  })

  it('the bottom bar is the last element of the whole form, so it sticks from the first screen', () => {
    const form = read('./OrderFormPage.tsx')
    const bar = form.indexOf('<OrderFormActions ')
    // 03.12.2026: заголовок «Завершення оформлення» прибрано — останній розділ шукаємо за його позначкою в коді.
    const lastSection = form.indexOf('STEP 4: SUMMARY & CHECKOUT')
    expect(lastSection).toBeGreaterThan(0)
    expect(bar).toBeGreaterThan(lastSection)
    // Між панеллю й кінцем форми немає інших блоків: вона — прямий останній елемент <fieldset>.
    const tail = form.slice(bar, form.indexOf('</fieldset>', bar))
    expect(tail.split('\n').filter(line => line.trim()).length).toBeLessThanOrEqual(5)
    expect(form.slice(form.lastIndexOf('\n', form.lastIndexOf('{(isDesktop || step === 4) && (', bar)) + 1, bar)).toMatch(/^ {8}\{\(isDesktop \|\| step === 4\) && \(\s+$/)
    const actions = read('./OrderFormActions.tsx')
    expect(actions).toContain('className="sticky bottom-0 z-20 ')
    expect(actions).not.toContain('lg:bottom-4')
    // Підказка під рядком не ламає сітку рядка.
    expect(read('./OrderLinePriceWarning.tsx')).toContain('col-span-full text-xs lg:order-[12]')
  })
})
