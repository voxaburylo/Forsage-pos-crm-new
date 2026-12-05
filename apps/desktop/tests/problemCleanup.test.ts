import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalProblemRepository } from '../src/repositories/problemRepository'
import { closeAfterUpdate, nightlyProblemDetail } from '../src/diagnostics/problemCleanup'
import { isExpectedCommandFailure } from '../src/diagnostics/expectedCommandFailure'
import { performNightlyCheck } from '../src/diagnostics/nightlyCheckRunner'

// 05.12.2026, власник: «у налаштуваннях купа помилок довгим списком».
describe('problem journal tidy-up', () => {
  let root = ''
  let db: LocalDatabase
  let problems: LocalProblemRepository
  beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'forsage-problem-cleanup-')); db = new LocalDatabase(root); problems = new LocalProblemRepository(db) })
  afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }) })

  it('the refusals seen in the till journal on 05.12 are ordinary, not faults', () => {
    for (const message of [
      'DOCUMENT_CONFLICT: Ревізія змінилася після відкриття. Ваші правки збережені у формі.',
      'Є ще такий товар з таким штрихкодом «Масло»: артикул 80127. Знайдіть його в «Товарах» і змініть штрихкод у картці.',
      'Ціна продажу 0,01 грн нижча за закупівельну 1870,00 грн («Акумулятор»). Товар не можна продавати нижче закупки.',
      'Видаляти можна тільки порожні незавершені ревізії',
      'Накладну не знайдено',
      'Необхідно увійти в програму',
      'У касі недостатньо готівки. Доступно 0.00 грн.',
    ]) expect(isExpectedCommandFailure(message), message).toBe(true)
    expect(isExpectedCommandFailure('SQLITE_BUSY: database is locked')).toBe(false)
  })

  it('open records of ordinary refusals close by themselves; real faults stay open', () => {
    problems.record({ source: 'app', code: 'ipc.desktop:pos:checkout', title: 'Продаж', detail: 'Недостатньо залишку для «Фільтр»' })
    problems.record({ source: 'app', code: 'ipc.desktop:catalog:save-product', title: 'Картка', detail: 'Є ще такий товар з таким штрихкодом «X»' })
    problems.record({ source: 'app', code: 'ipc.desktop:sync:push', title: 'Обмін', detail: 'SQLITE_BUSY: database is locked' })
    expect(problems.summary().errors).toBe(1)
    const open = problems.list()
    expect(open).toHaveLength(1)
    expect(open[0].code).toBe('ipc.desktop:sync:push')
    expect(problems.list({ includeResolved: true })).toHaveLength(3)
  })

  it('the first start of a new version closes what happened in the old one, once', () => {
    problems.record({ source: 'app', code: 'update.failed', title: 'Нову версію каси не встановлено', detail: 'SQLITE_BUSY' })
    expect(closeAfterUpdate(db, null, new Date(Date.now() + 1000))).toBe(0)
    expect(closeAfterUpdate(db, 'release-new', new Date(Date.now() + 1000))).toBe(1)
    expect(problems.list()).toHaveLength(0)
    problems.record({ source: 'app', code: 'update.failed', title: 'Знову', detail: 'SQLITE_BUSY' })
    expect(closeAfterUpdate(db, 'release-new', new Date(Date.now() + 1000))).toBe(0)
    expect(problems.list()).toHaveLength(1)
  })

  it('the nightly check says how many and what to do, without names and «технічна помилка»', () => {
    performNightlyCheck(db, {
      record: input => problems.record(input), resolveCode: code => problems.resolveCode(code),
      check: () => ({ checked_at: new Date().toISOString(), duration_ms: 1, findings: [{ code: 'nightly-stock-ledger', severity: 'warning',
        title: 'Залишок не збігається з рухом товару', count: 274, detail: 'Товарів: 274. Приклади: 81075: у картці 0, за рухом 51' }] }),
    })
    const [row] = problems.list()
    expect(row.detail).toBe('Знайдено: 274. Залишок у картці не дорівнює останньому руху товару. Перерахуйте ці товари на полиці ревізією.')
    expect(row.detail).not.toContain('81075')
    expect(nightlyProblemDetail('nightly-same-name-cards', undefined)).toBe('Кілька карток з однаковою назвою. Перегляньте «Товари → Дублі товарів».')
    expect(nightlyProblemDetail('ipc.desktop:pos:checkout', 3)).toBeNull()
  })
})
