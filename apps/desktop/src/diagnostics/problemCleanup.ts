import type { LocalDatabase } from '../db/localDatabase'
import { isExpectedCommandFailure } from './expectedCommandFailure'

/**
 * 05.12.2026, власник: «у налаштуваннях купа помилок довгим списком». У журналі висіли 42 відкриті записи, з них більшість —
 * звичайні відмови, які людина бачила на екрані («Недостатньо залишку» ×606, «Є ще такий товар з таким штрихкодом» ×47),
 * і записи старих версій програми («Нову версію каси не встановлено» від 03.12). Записи не видаляються — лише закриваються
 * (їх видно галочкою «Показати також закриті»).
 */

/** Відкриті записи команд каси, що насправді — звичайна відмова з поясненням на екрані. */
export function closeExpectedRefusals(db: LocalDatabase, tenantId: string, now = new Date()): number {
  try {
    const rows = db.prepare(`SELECT id, detail FROM problem_log
      WHERE tenant_id = ? AND resolved_at IS NULL AND code LIKE 'ipc.%' AND detail IS NOT NULL`).all(tenantId) as Array<{ id: string; detail: string }>
    const ids = rows.filter(row => isExpectedCommandFailure(row.detail)).map(row => row.id)
    const close = db.prepare('UPDATE problem_log SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL')
    for (const id of ids) close.run(now.toISOString(), id)
    return ids.length
  } catch { return 0 }
}

const RELEASE_KEY = 'problem-log:release'

/**
 * Перший запуск нової версії: записи, що востаннє траплялись у попередній версії, закриваються. Що повториться —
 * знову з'явиться відкритим. Без номера збірки (запуск із вихідного коду) нічого не робимо.
 */
export function closeAfterUpdate(db: LocalDatabase, releaseId: string | null | undefined, now = new Date()): number {
  if (!releaseId) return 0
  try {
    const row = db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(RELEASE_KEY) as { value_json: string } | undefined
    let previous: unknown = null
    try { previous = row ? JSON.parse(row.value_json) : null } catch { previous = null }
    if (previous === releaseId) return 0
    const stamp = now.toISOString()
    const closed = Number(db.prepare('UPDATE problem_log SET resolved_at = ? WHERE resolved_at IS NULL AND last_seen_at < ?')
      .run(stamp, stamp).changes ?? 0)
    db.prepare(`INSERT INTO app_meta(key, value_json, updated_at) VALUES(?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`).run(RELEASE_KEY, JSON.stringify(releaseId), stamp)
    return closed
  } catch { return 0 }
}

/**
 * Нічна перевірка: замість «Технічна помилка; причину можна зіставити за відбитком» — скільки знайдено і що робити.
 * Без назв і артикулів (журнал іде у файл для розробника); приклади — на екрані «Стан системи» й у самій перевірці.
 */
const NIGHTLY_HINTS: Record<string, string> = {
  'nightly-db-file': 'Файл бази пошкоджено. Не закривайте програму силою й повідомте розробнику.',
  'nightly-db-references': 'Є документи без пари. Повідомте розробнику; дані програма не виправляє.',
  'nightly-stock-ledger': 'Залишок у картці не дорівнює останньому руху товару. Перерахуйте ці товари на полиці ревізією.',
  'nightly-sale-totals': 'Сума чека не дорівнює сумі рядків. Повідомте розробнику.',
  'nightly-stale-shift': 'Є незакрита зміна. Закрийте її на касі.',
  'nightly-fiscal-stuck': 'Фіскальний чек не відправлено в податкову.',
  'nightly-price-below-cost': 'Ціна продажу нижча за закупку. Перевірте ціни цих товарів.',
  'nightly-same-name-cards': 'Кілька карток з однаковою назвою. Перегляньте «Товари → Дублі товарів».',
  'nightly-supply-never-sold': 'Товар приходить, але з цієї картки не продається — імовірно, продають з іншої картки. Перегляньте «Товари → Дублі товарів».',
}

export function nightlyProblemDetail(code: string, count: unknown): string | null {
  const hint = NIGHTLY_HINTS[code]
  if (!hint) return null
  const total = Number(count)
  return (Number.isFinite(total) && total > 0 ? `Знайдено: ${Math.round(total)}. ` : '') + hint
}
