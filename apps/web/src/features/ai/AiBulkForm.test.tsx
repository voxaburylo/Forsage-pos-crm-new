import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { AiBulkForm } from './AiBulkForm'
import { AiQuickActions, AI_QUICK_ACTIONS } from './AiQuickActions'
import { chatProviderOf, hasChatKey, NEXT_PAGE_MESSAGE, payloadForRows, rowArrayKey, showNextPage } from './aiRowSelection'
import type { AiPendingAction } from './aiApi'

// 10.12.2026, власник: «щоб давав нормальну відповідь не просто купу тексту, а якимось бланком, і внизу підтвердити».
const action = {
  id: 'a1', tool: 'update_products_bulk', title: 'Змінити товари: 3', changes: [], count: 3,
  columns: ['Артикул', 'Було', 'Стане', 'Категорія'],
  items: [
    { 'Артикул': 'W79', 'Було': 'фильтр масл MANN W79 !!!', 'Стане': 'Фільтр масляний MANN W79', 'Категорія': 'Фільтри' },
    { 'Артикул': 'K503', 'Було': 'щетка стеклоочист 50см', 'Стане': 'Щітка склоочисника 50 см', 'Категорія': 'Щітки' },
    { 'Артикул': '5W30', 'Було': 'масло Shell 5W30 4л', 'Стане': 'Олива Shell Helix 5W-30 4 л', 'Категорія': 'Оливи' },
  ],
  payload: { updates: [
    { product_id: 'p1', new_name: 'Фільтр масляний MANN W79', category_name: 'Фільтри' },
    { product_id: 'p2', new_name: 'Щітка склоочисника 50 см', category_name: 'Щітки' },
    { product_id: 'p3', new_name: 'Олива Shell Helix 5W-30 4 л', category_name: 'Оливи' },
  ] },
} as unknown as AiPendingAction

const flat = (html: string) => html.replace(/<!-- -->/g, '')

describe('бланк помічника: усі рядки з галочками, внизу «Підтвердити»', () => {
  it('рядок таблиці i — це запис i у даних; знята галочка — рядок не записується', () => {
    expect(rowArrayKey(action)).toBe('updates')
    expect(payloadForRows(action, new Set())).toBe(action.payload)
    expect(payloadForRows(action, new Set([1])).updates.map((update: any) => update.product_id)).toEqual(['p1', 'p3'])
    // Решта даних пропозиції лишається.
    const withExtra = { ...action, payload: { ...action.payload, note: 'x' } } as AiPendingAction
    expect(payloadForRows(withExtra, new Set([0])).note).toBe('x')
  })

  it('без відповідності рядків (інший інструмент або різна довжина) — бланк цілим, без галочок', () => {
    expect(rowArrayKey({ ...action, tool: 'create_order' } as AiPendingAction)).toBeNull()
    expect(rowArrayKey({ ...action, payload: { updates: action.payload.updates.slice(0, 2) } } as AiPendingAction)).toBeNull()
    for (const [tool, key] of [['rename_categories_bulk', 'renames'], ['create_categories_bulk', 'names'], ['add_cross_numbers_bulk', 'items'], ['update_supplier_offers_bulk', 'updates'], ['create_customers_bulk', 'customers']])
      expect(rowArrayKey({ tool, items: [{}], payload: { [key]: [1] } } as unknown as AiPendingAction)).toBe(key)
  })

  it('показує ВСІ рядки (не перші 4) з галочками, «Усі», «Обрано 3 з 3» і велику «Підтвердити (3)» (літера «s»: «Shell»)', () => {
    const html = flat(renderToStaticMarkup(<AiBulkForm action={action} busy={false} disabled={false} onConfirm={() => undefined} onReject={() => undefined} />))
    expect(html).toContain('Олива Shell Helix 5W-30 4 л')
    expect(html).toContain('Щітка склоочисника 50 см')
    expect(html).not.toContain('…та ще')
    expect(html).toContain('Обрано 3 з 3')
    expect(html).toContain('Підтвердити (3)')
    expect(html).toContain('Відхилити')
    expect((html.match(/aria-label="Рядок 1"/g) ?? []).length).toBe(2) // картка телефона й рядок таблиці ПК
    expect(html).not.toContain('усі рядки')
  })

  it('пропозиція без відповідності рядків — без галочок, «Підтвердити» на всю кількість', () => {
    const plain = { ...action, tool: 'create_order' } as AiPendingAction
    const html = flat(renderToStaticMarkup(<AiBulkForm action={plain} busy={false} disabled={false} onConfirm={() => undefined} onReject={() => undefined} />))
    expect(html).not.toContain('aria-label="Рядок 1"')
    expect(html).not.toContain('Обрано')
    expect(html).toContain('Підтвердити (3)')
  })
})

describe('«Наступні ▸» і швидкі кнопки', () => {
  it('«Наступні ▸» — лише коли кожен бланк відповіді вже підтверджено чи відхилено, і лише для роботи сторінками', () => {
    expect(showNextPage([{ id: 'a1', tool: 'update_products_bulk' }], {})).toBe(false)
    expect(showNextPage([{ id: 'a1', tool: 'update_products_bulk' }], { a1: 'ok' })).toBe(true)
    expect(showNextPage([{ id: 'a1', tool: 'merge_products_bulk' }], { a1: 'rejected' })).toBe(true)
    expect(showNextPage([{ id: 'a1', tool: 'update_products_bulk' }, { id: 'a2', tool: 'create_categories_bulk' }], { a1: 'ok' })).toBe(false)
    expect(showNextPage([{ id: 'a1', tool: 'create_order' }], { a1: 'ok' })).toBe(false)
    expect(showNextPage(undefined, {})).toBe(false)
    expect(NEXT_PAGE_MESSAGE).toContain('бланком')
  })

  it('пʼять зрозумілих кнопок під чатом — кожна з готовим завданням', () => {
    expect(AI_QUICK_ACTIONS.map(action => action.label)).toEqual(['Розклади по категоріях', 'Порядок у назвах', 'Знайди дублі', 'Назви українською', 'Опис і характеристики'])
    for (const action of AI_QUICK_ACTIONS) expect(action.text.length).toBeGreaterThan(20)
    expect(AI_QUICK_ACTIONS[0].text).toContain('no_category')
    expect(AI_QUICK_ACTIONS[1].text).toContain('messy_names')
    expect(AI_QUICK_ACTIONS[3].text).toContain('russian_names')
    const html = renderToStaticMarkup(<AiQuickActions disabled={false} onPick={() => undefined} />)
    expect(html).toContain('Розклади по категоріях')
    expect(html).toContain('Опис і характеристики')
  })
})

describe('хто відповідає в чаті (DeepSeek V4 Pro поруч із Claude)', () => {
  it('старий сервер без поля — Claude; ключ — того, хто відповідає', () => {
    expect(chatProviderOf(null)).toBe('claude')
    expect(chatProviderOf({ chat_provider: undefined })).toBe('claude')
    expect(chatProviderOf({ chat_provider: 'deepseek' })).toBe('deepseek')
    expect(hasChatKey({ has_key: true })).toBe(true)
    expect(hasChatKey({ has_key: true, chat_provider: 'deepseek', has_deepseek_key: false })).toBe(false)
    expect(hasChatKey({ has_key: false, chat_provider: 'deepseek', has_deepseek_key: true })).toBe(true)
    expect(hasChatKey(null)).toBe(false)
  })
})
