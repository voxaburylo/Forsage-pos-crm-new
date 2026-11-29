/**
 * 29.11.2026, слово власника: «через помічника не можемо взяти 1000 товарів і зробити до них опис і характеристики».
 * Фонова задача помічника пропонує опис (поле «Примітки») і характеристики; каса — остання перевірка перед записом:
 *  - опис записується лише в картку, де опису ще немає (написане людиною не переписується);
 *  - характеристики лише ДОДАЮТЬСЯ в порожні поля; заповнене людиною поле не чіпається (тихо пропускається);
 *  - лише прості короткі значення: ключ латиницею, текст до 200 знаків, не більше 30 полів.
 * Повертає характеристики картки після злиття (їх і записує saveProduct).
 */
export const AGENT_NOTES_MAX = 1200

export function agentDescribeEdit(before: { notes?: unknown }, changes: Readonly<Record<string, unknown>>, current: Record<string, unknown>): Record<string, unknown> {
  const specs: Record<string, unknown> = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {}
  if (changes.notes !== undefined) {
    if (typeof changes.notes !== 'string' || !changes.notes.trim() || changes.notes.length > AGENT_NOTES_MAX) throw new Error('Некоректний опис товару')
    if (typeof before.notes === 'string' && before.notes.trim()) throw new Error('У картці вже є опис — його не переписуємо')
  }
  // changes не змінюються: перевірка викликається двічі (пропуск невдалих і сам запис).
  if (changes.specs !== undefined) {
    const proposed = changes.specs
    if (!proposed || typeof proposed !== 'object' || Array.isArray(proposed)) throw new Error('Некоректні характеристики')
    const entries = Object.entries(proposed as Record<string, unknown>)
    if (entries.length > 30) throw new Error('Забагато характеристик за раз')
    for (const [key, value] of entries) {
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error('Некоректна характеристика «' + key + '»')
      const filled = specs[key] != null && String(specs[key]).trim() !== ''
      if (!filled) specs[key] = value.trim()
    }
  }
  return specs
}
