import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

/**
 * «Відбиток даних» копії бази (05.12.2026, слово власника: «часто виходжу й заходжу в програму» — щоразу писати ту
 * саму копію на флешку немає сенсу).
 *
 * Це SHA-256 від схеми й усіх рядків усіх таблиць знімка. Однаковий відбиток двох знімків означає: у базі не
 * змінилось нічого, крім службових позначок нижче, — тоді копію на флешку не переписуємо (backup/externalBackup.ts).
 * Будь-яка інша зміна (продаж, ціна, клієнт, налаштування, журнал) дає інший відбиток, і копія пишеться.
 *
 * Що не враховується — лише три рядки app_meta, які програма переписує при кожному «відкрив — закрив» (перевірено на
 * копії робочої бази 05.12.2026: відкриття вікна, вхід і закриття змінюють тільки їх):
 *  - clean_close — позначка штатного закриття з часом;
 *  - windows_day_access, windows_day_pin_roster — денні ключі входу, зашифровані під цей обліковий запис Windows
 *    (на іншому ПК вони однаково недійсні).
 * Нової «службової» таблиці сюди не додавати без такої самої перевірки: зайвий рядок у списку — це пропущена копія,
 * а відсутній — лише зайва копія.
 */
export const FINGERPRINT_IGNORED_META_KEYS = ['clean_close', 'windows_day_access', 'windows_day_pin_roster'] as const

const quoted = (name: string) => '"' + name.split('"').join('""') + '"'

/** Рахується близько секунди на базі каси (132 МБ) — тому викликається в окремому потоці (shiftExportWorker). */
export function dataFingerprint(file: string): string {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const total = createHash('sha256')
    const schema = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all() as
      Array<{ type: string; name: string; tbl_name: string; sql: string | null }>
    total.update(JSON.stringify(schema))
    for (const table of schema) {
      // Віртуальні таблиці (пошук) зберігають дані у звичайних службових таблицях — ті рахуються нижче самі.
      if (table.type !== 'table' || (table.sql ?? '').trimStart().toUpperCase().startsWith('CREATE VIRTUAL')) continue
      const meta = table.name === 'app_meta'
      const statement = db.prepare('SELECT * FROM ' + quoted(table.name)
        + (meta ? ' WHERE key NOT IN (' + FINGERPRINT_IGNORED_META_KEYS.map(() => '?').join(', ') + ')' : ''))
      ;(statement as unknown as { setReturnArrays?: (enabled: boolean) => void }).setReturnArrays?.(true)
      const rows = createHash('sha256')
      for (const row of statement.iterate(...(meta ? FINGERPRINT_IGNORED_META_KEYS : []))) {
        const values: unknown[] = Array.isArray(row) ? row : Object.values(row as Record<string, unknown>)
        for (let index = 0; index < values.length; index++) {
          const value = values[index]
          if (value instanceof Uint8Array) values[index] = 'blob:' + createHash('sha256').update(value).digest('hex')
          else if (typeof value === 'bigint') values[index] = 'int:' + value.toString()
        }
        rows.update(JSON.stringify(values))
        rows.update('\n')
      }
      total.update(table.name + ':' + rows.digest('hex') + '\n')
    }
    return total.digest('hex')
  } finally { db.close() }
}
