import { describe, expect, it } from 'vitest'
import { isWriteAllowed } from '../localFirstWriteGuard.js'

/**
 * Рішення власника 06.09.2026: локальна база на касі — єдина. Через веб можна
 * дивитися продажі, аналітику, шукати й переглядати товари; продавати, правити
 * й робити ревізію — тільки на касі.
 *
 * Причина не в безпеці, а в порядку: дві точки запису в одну базу неминуче
 * дають розбіжність. Ми її вже бачили — залишки, які «не сходяться».
 */
function req(method: string, path: string, client?: string) {
  return {
    method,
    path,
    get: (name: string) => (name.toLowerCase() === 'x-forsage-client' ? client : undefined),
  } as any
}

describe('веб тільки дивиться, пише лише каса', () => {
  it('дивитися можна звідусіль', () => {
    for (const path of ['/api/v1/sales', '/api/v1/products', '/api/v1/analytics/abc']) {
      expect(isWriteAllowed(req('GET', path))).toBe(true)
      expect(isWriteAllowed(req('HEAD', path))).toBe(true)
    }
  })

  it('змінювати з вебу не можна — ні продати, ні виправити, ні провести ревізію', () => {
    const forbidden: Array<[string, string]> = [
      ['POST', '/api/v1/sales'],
      ['POST', '/api/v1/returns'],
      ['PUT', '/api/v1/products/123'],
      ['POST', '/api/v1/products'],
      ['DELETE', '/api/v1/customers/123'],
      ['POST', '/api/v1/inventory/sessions'],
      ['POST', '/api/v1/suppliers/invoices'],
      ['POST', '/api/v1/cash-operations'],
      ['POST', '/api/v1/writeoffs'],
    ]
    for (const [method, path] of forbidden) {
      expect(isWriteAllowed(req(method, path)), `${method} ${path}`).toBe(false)
    }
  })

  it('каса пише все те саме — вона представляється заголовком', () => {
    for (const [method, path] of [['POST', '/api/v1/sales'], ['PUT', '/api/v1/products/1']]) {
      expect(isWriteAllowed(req(method, path, 'desktop'))).toBe(true)
    }
  })

  it('веб може передати команду на касу, але забрати її й відповісти може лише каса', () => {
    // 22.11.2026: без цього правка картки й закриття зміни з вебу відхилялись ще до маршруту.
    expect(isWriteAllowed(req('POST', '/api/v1/till-commands'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/till-commands/'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/till-commands/claim'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/till-commands/abc/result'))).toBe(false)
    expect(isWriteAllowed(req('DELETE', '/api/v1/till-commands'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/till-commands/claim', 'desktop'))).toBe(true)
  })

  it('веб може говорити з помічником і розпізнати фото, але дію ШІ застосовує лише головний ПК', () => {
    // 22.11.2026 (етап 8): фото з телефона лише читається; рядки потім їдуть на касу командою.
    expect(isWriteAllowed(req('POST', '/api/v1/ai/supply-invoice-photo'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/ai/apply-action'))).toBe(false)
    // 10.12.2026: ключі ШІ й «хто відповідає» живуть лише на сервері — власник змінює їх і з телефона (роль — у маршруті).
    expect(isWriteAllowed(req('POST', '/api/v1/ai/config'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/ai/test'))).toBe(true)
    expect(isWriteAllowed(req('PUT', '/api/v1/ai/config'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/ai/configx'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/ai/test/x'))).toBe(false)
    // 22.11.2026 (рішення власника «веб повний через головний ПК»): розмова лише читає; правила помічника — налаштування.
    expect(isWriteAllowed(req('POST', '/api/v1/ai/chat'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/ai/memory'))).toBe(true)
    expect(isWriteAllowed(req('DELETE', '/api/v1/ai/memory/rule-1'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/ai/supply-invoice-photo/x'))).toBe(false)
  })

  // 03.12.2026 (власник: «у веб-версії перестали додаватись фото»): фото картки з вебу кладе сервер у сховище;
  // картку змінює головний ПК. Пропускаємо лише точну адресу й лише POST.
  it('веб може покласти фото картки в сховище, але не змінити саму картку', () => {
    expect(isWriteAllowed(req('POST', '/api/v1/product-photo'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/product-photo/'))).toBe(true)
    expect(isWriteAllowed(req('DELETE', '/api/v1/product-photo'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/product-photo/x'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/product-photos'))).toBe(false)
    expect(isWriteAllowed(req('PATCH', '/api/v1/products/p1'))).toBe(false)
  })

  it('черга синхронізації приймається лише від каси', () => {
    expect(isWriteAllowed(req('POST', '/api/v1/sync/push'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/sync/bootstrap'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/sync/push', 'desktop'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/sync/bootstrap', 'desktop'))).toBe(true)
  })

  it('веб може лише керувати своєю сесією; решта auth-змін — тільки з каси', () => {
    expect(isWriteAllowed(req('POST', '/api/v1/auth/login'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/auth/refresh'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/auth/logout'))).toBe(true)
    // 22.11.2026 (рішення власника): PIN і пароль працівника — і з вебу; касі сервер передає лише хеш.
    expect(isWriteAllowed(req('POST', '/api/v1/auth/set-pin'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/auth/change-password'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/auth/set-pin', 'desktop'))).toBe(true)
  })

  it('вебхуки й службові задачі — не дані магазину, їх не чіпаємо', () => {
    expect(isWriteAllowed(req('POST', '/api/v1/telegram/webhook'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/internal/ai-cross-enrichment'))).toBe(true)
    expect(isWriteAllowed(req('POST', '/api/v1/jobs/run'))).toBe(true)
  })

  it('схожа адреса не відкриває лазівку', () => {
    // «/api/v1/syncing» не є «/api/v1/sync/» — префікс перевіряється зі слешем.
    expect(isWriteAllowed(req('POST', '/api/v1/syncing'))).toBe(false)
    expect(isWriteAllowed(req('POST', '/api/v1/authentic'))).toBe(false)
  })
})
