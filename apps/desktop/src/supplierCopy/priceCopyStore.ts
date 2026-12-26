import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/**
 * Копія прайсів постачальників на головному ПК (04.12.2026, слово власника: «номенклатура має підтягуватись без
 * інтернету із завантаженого прайса Автотехнікса»).
 *
 * Це ОКРЕМИЙ файл (cache/supplier-prices.db), а не база каси:
 *  - база каси (forsage.db) не росте на десятки мегабайт і не тягне прайси в кожну копію — щогодинну, копію зміни, хмарну;
 *  - схема бази каси не змінюється (без міграції й без ризику для робочих даних);
 *  - це кеш: зіпсований файл просто видаляється й завантажується з хмари заново.
 * Пише сюди лише завантаження (priceCopySync.ts), читає — пошук бланка без інтернету (priceCopySearch.ts).
 */
export interface CopyRow {
  c: string; e: string; n: string; k: string; b: string | null; t: string; bc: string | null; i: string | null
  p: number; r: number; s: Array<{ w: string; q: number }>; q: number; pid: string | null; h?: true
}
export interface CopyConnection { id: string; name: string; supplier_id: string | null; provider: string; total: number }
export interface CopyWarehouse { c: string; w: string; n?: string | null; city: string | null; d: number | null; a: boolean }
export interface StoredOffer {
  recorded_at?: string
  connection_id: string; supplier: string; supplier_id: string | null; external_id: string; number: string; brand: string | null; name: string
  image_url: string | null; purchase_price: number; retail_price: number; stock: Array<{ w: string; q: number }>; total_qty: number; product_id: string | null
}
export interface StoredWarehouse { connection_id: string; code: string; name?: string | null; city: string | null; days_to_ship: number | null; is_active: boolean }
export interface StoredConnection extends CopyConnection { full_at: string | null; skipped: boolean; rows: number }

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS offers (
    connection_id TEXT NOT NULL, external_id TEXT NOT NULL, number TEXT NOT NULL, number_code TEXT NOT NULL, brand TEXT, name TEXT NOT NULL,
    barcode TEXT, image_url TEXT, purchase_price INTEGER NOT NULL, retail_price INTEGER NOT NULL, stock TEXT NOT NULL, total_qty INTEGER NOT NULL,
    product_id TEXT, pass INTEGER NOT NULL, PRIMARY KEY (connection_id, external_id)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS offers_code ON offers (number_code);
  CREATE INDEX IF NOT EXISTS offers_barcode ON offers (barcode) WHERE barcode IS NOT NULL;
  CREATE TABLE IF NOT EXISTS connections (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, supplier_id TEXT, provider TEXT NOT NULL, total INTEGER NOT NULL, full_at TEXT, skipped INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS warehouses (
    connection_id TEXT NOT NULL, code TEXT NOT NULL, city TEXT, days_to_ship INTEGER, is_active INTEGER NOT NULL, PRIMARY KEY (connection_id, code));
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

export const PRICE_COPY_FILE = path.join('cache', 'supplier-prices.db')

export class PriceCopyStore {
  private database: DatabaseSync

  private constructor(readonly filePath: string) {
    this.database = new DatabaseSync(filePath)
    try {
      // Кеш, який можна завантажити заново: NORMAL досить, а запис порції не чекає диск після кожного рядка.
      this.database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 2000;')
      this.database.exec(SCHEMA)
      // 05.12.2026: назва складу (у файлі, створеному раніше, стовпця ще немає).
      if (!(this.database.prepare('PRAGMA table_info(warehouses)').all() as Array<{ name?: unknown }>).some(column => column.name === 'name')) this.database.exec('ALTER TABLE warehouses ADD COLUMN name TEXT')
    } catch (error) {
      // Зіпсований файл: відпускаємо його, інакше Windows не дасть його видалити й почати копію заново.
      this.close()
      throw error
    }
  }

  /** Відкрити (чи створити) файл копії. Зіпсований файл — це лише кеш: видаляємо й починаємо з порожнього. */
  static open(root: string): PriceCopyStore {
    const filePath = root === ':memory:' ? root : path.join(root, PRICE_COPY_FILE)
    if (filePath !== ':memory:') mkdirSync(path.dirname(filePath), { recursive: true })
    try { return new PriceCopyStore(filePath) } catch (error) {
      // A busy disk, interrupted index creation or a full drive must never erase the offline copy.
      const code = (error as { errcode?: number }).errcode
      if (filePath === ':memory:' || (code !== 11 && code !== 26)) throw error
      for (const suffix of ['', '-wal', '-shm']) rmSync(filePath + suffix, { force: true })
      return new PriceCopyStore(filePath)
    }
  }

  close(): void { try { if (this.database.isOpen) this.database.close() } catch { /* файл кешу — закриття не критичне */ } }

  meta(key: string): string | null {
    return (this.database.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
  }
  setMeta(key: string, value: string): void {
    this.database.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  private transaction<T>(work: () => T): T {
    this.database.exec('BEGIN IMMEDIATE')
    try { const result = work(); this.database.exec('COMMIT'); return result } catch (error) { try { this.database.exec('ROLLBACK') } catch { /* вже відкочено */ } throw error }
  }

  /**
   * Заголовок від сервера: постачальники й склади. Постачальник, якого вже немає (вимкнули чи видалили), зникає з копії
   * разом зі своїми товарами. Завеликий прайс (skipped) у копію не береться — його товари теж прибираються.
   */
  saveHead(connections: readonly CopyConnection[], warehouses: readonly CopyWarehouse[], maxPerConnection: number): void {
    this.transaction(() => {
      const known = new Set(connections.map(connection => connection.id))
      for (const row of this.database.prepare('SELECT id FROM connections').all() as Array<{ id: string }>) {
        if (known.has(row.id)) continue
        this.database.prepare('DELETE FROM offers WHERE connection_id = ?').run(row.id)
        this.database.prepare('DELETE FROM connections WHERE id = ?').run(row.id)
      }
      const upsert = this.database.prepare(`INSERT INTO connections (id, name, supplier_id, provider, total, skipped) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, supplier_id = excluded.supplier_id, provider = excluded.provider, total = excluded.total, skipped = excluded.skipped`)
      for (const connection of connections) {
        const skipped = connection.total > maxPerConnection
        upsert.run(connection.id, connection.name, connection.supplier_id, connection.provider, connection.total, skipped ? 1 : 0)
        if (skipped) {
          this.database.prepare('DELETE FROM offers WHERE connection_id = ?').run(connection.id)
          this.database.prepare('UPDATE connections SET full_at = NULL WHERE id = ?').run(connection.id)
        }
      }
      this.database.exec('DELETE FROM warehouses')
      const insert = this.database.prepare('INSERT OR REPLACE INTO warehouses (connection_id, code, name, city, days_to_ship, is_active) VALUES (?, ?, ?, ?, ?, ?)')
      for (const warehouse of warehouses) if (known.has(warehouse.c)) insert.run(warehouse.c, warehouse.w, warehouse.n ?? null, warehouse.city, warehouse.d, warehouse.a ? 1 : 0)
    })
  }

  connections(): StoredConnection[] {
    return (this.database.prepare(`SELECT c.id, c.name, c.supplier_id, c.provider, c.total, c.full_at, c.skipped,
        (SELECT COUNT(*) FROM offers o WHERE o.connection_id = c.id) AS rows FROM connections c ORDER BY c.name`).all() as Array<Record<string, unknown>>)
      .map(row => ({ id: String(row.id), name: String(row.name), supplier_id: (row.supplier_id as string | null) ?? null, provider: String(row.provider),
        total: Number(row.total), full_at: (row.full_at as string | null) ?? null, skipped: Number(row.skipped) === 1, rows: Number(row.rows) }))
  }

  /**
   * Записати порцію. pass — мітка запису (час у мс): повний прохід у кінці прибирає рядки постачальника зі старішою міткою.
   * Рядки невідомих чи пропущених постачальників і приховані товари в копію не йдуть (приховані — прибираються).
   */
  applyRows(rows: readonly CopyRow[], pass: number, preserveMissing = false): { written: number; removed: number } {
    return this.transaction(() => {
      const wanted = new Set((this.database.prepare('SELECT id FROM connections WHERE skipped = 0').all() as Array<{ id: string }>).map(row => row.id))
      const upsert = this.database.prepare(`INSERT INTO offers (connection_id, external_id, number, number_code, brand, name, barcode, image_url, purchase_price, retail_price, stock, total_qty, product_id, pass)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (connection_id, external_id) DO UPDATE SET number = excluded.number, number_code = excluded.number_code, brand = excluded.brand, name = excluded.name,
          barcode = ${preserveMissing ? 'COALESCE(excluded.barcode, offers.barcode)' : 'excluded.barcode'},
          image_url = ${preserveMissing ? 'COALESCE(excluded.image_url, offers.image_url)' : 'excluded.image_url'}, purchase_price = excluded.purchase_price, retail_price = excluded.retail_price, stock = excluded.stock,
          total_qty = excluded.total_qty, product_id = excluded.product_id, pass = excluded.pass`)
      const remove = this.database.prepare('DELETE FROM offers WHERE connection_id = ? AND external_id = ?')
      let written = 0, removed = 0
      for (const row of rows) {
        if (!row || typeof row.c !== 'string' || typeof row.e !== 'string' || !wanted.has(row.c)) continue
        if (row.h) { removed += Number(remove.run(row.c, row.e).changes); continue }
        const stock = (Array.isArray(row.s) ? row.s : []).filter(rest => rest && typeof rest.w === 'string' && Number(rest.q) > 0).map(rest => ({ w: rest.w, q: Number(rest.q) }))
        upsert.run(row.c, row.e, String(row.n ?? ''), String(row.k ?? ''), row.b ?? null, String(row.t ?? ''), row.bc ?? null, row.i ?? null,
          Math.round(Number(row.p) || 0), Math.round(Number(row.r) || 0), JSON.stringify(stock), Math.round(Number(row.q) || 0), row.pid ?? null, pass)
        written++
      }
      return { written, removed }
    })
  }

  /** Повний прохід постачальника закінчено: чого в ньому не було — того в прайсі вже немає. */
  finishFull(connectionId: string, pass: number, at: string): number {
    return this.transaction(() => {
      const removed = Number(this.database.prepare('DELETE FROM offers WHERE connection_id = ? AND pass < ?').run(connectionId, pass).changes)
      this.database.prepare('UPDATE connections SET full_at = ? WHERE id = ?').run(at, connectionId)
      return removed
    })
  }

  /** Товари за ключем номера: точний збіг, далі (для ключа від 5 знаків) — ті, що з нього починаються. Як на сервері. */
  byNumber(needle: string, limit: number): StoredOffer[] {
    const { columns, from } = this.offerQuery()
    const exact = this.database.prepare(`SELECT ${columns} ${from} WHERE o.number_code = ? ORDER BY (o.total_qty > 0) DESC, o.retail_price LIMIT ?`).all(needle, limit) as Array<Record<string, unknown>>
    let rows = exact
    if (needle.length >= 5 && exact.length < limit) {
      // Усі ключі, що починаються з needle: межа діапазону — needle + найбільший знак.
      const starts = this.database.prepare(`SELECT ${columns} ${from} WHERE o.number_code > ? AND o.number_code < ? ORDER BY (o.total_qty > 0) DESC, o.retail_price LIMIT ?`)
        .all(needle, needle + String.fromCharCode(0xffff), limit) as Array<Record<string, unknown>>
      rows = [...exact, ...starts].slice(0, limit)
    }
    return this.mapOffers(rows)
  }

  private offerQuery() {
    const columns = `o.connection_id, c.name AS supplier, c.supplier_id, o.external_id, o.number, o.brand, o.name, o.image_url, o.purchase_price, o.retail_price, o.stock, o.total_qty, o.product_id, o.pass`
    const from = 'FROM offers o JOIN connections c ON c.id = o.connection_id AND c.skipped = 0'
    return { columns, from }
  }

  byExternalId(connection: string, externalId: string): StoredOffer | undefined {
    const { columns, from } = this.offerQuery()
    const row = this.database.prepare(`SELECT ${columns} ${from} WHERE o.connection_id = ? AND o.external_id = ?`)
      .get(connection, externalId)
    return row ? this.mapOffers([row])[0] : undefined
  }

  private mapOffers(rows: Array<Record<string, unknown>>): StoredOffer[] {
    return rows.map(row => {
      let stock: Array<{ w: string; q: number }> = []
      try { const parsed = JSON.parse(String(row.stock ?? '[]')); if (Array.isArray(parsed)) stock = parsed } catch { /* зіпсований рядок — без складів */ }
      return { connection_id: String(row.connection_id), supplier: String(row.supplier), supplier_id: (row.supplier_id as string | null) ?? null, external_id: String(row.external_id),
        number: String(row.number), brand: (row.brand as string | null) ?? null, name: String(row.name), image_url: (row.image_url as string | null) ?? null,
        ...(['omega', 'autotechnics', 'gpl', 'elit'].includes(String(row.connection_id)) && Number(row.pass) >= 1e12 && Number(row.pass) <= 8.64e15
          ? { recorded_at: new Date(Number(row.pass)).toISOString() } : {}),
        purchase_price: Number(row.purchase_price), retail_price: Number(row.retail_price), stock, total_qty: Number(row.total_qty), product_id: (row.product_id as string | null) ?? null }
    })
  }

  warehouses(): StoredWarehouse[] {
    return (this.database.prepare('SELECT connection_id, code, name, city, days_to_ship, is_active FROM warehouses').all() as Array<Record<string, unknown>>)
      .map(row => ({ connection_id: String(row.connection_id), code: String(row.code), name: (row.name as string | null) ?? null, city: (row.city as string | null) ?? null,
        days_to_ship: row.days_to_ship == null ? null : Number(row.days_to_ship), is_active: Number(row.is_active) === 1 }))
  }

  countSince(pass: number): number {
    return Number((this.database.prepare('SELECT COUNT(*) AS n FROM offers WHERE pass >= ?').get(pass) as { n: number }).n)
  }

  hasOffer(connection: string, externalId: string): boolean {
    return !!this.database.prepare('SELECT 1 FROM offers WHERE connection_id = ? AND external_id = ?').get(connection, externalId)
  }

  barcodeMatches(barcode: string) {
    return this.database.prepare(`SELECT o.connection_id,o.external_id,o.number,o.number_code,o.brand,o.name,o.product_id,o.purchase_price,c.name AS supplier
      FROM offers o JOIN connections c ON c.id=o.connection_id WHERE o.barcode=? AND c.skipped=0 LIMIT 40`)
      .all(barcode) as { connection_id: string; external_id: string; number: string; number_code: string; name: string; brand: string | null; supplier: string; product_id: string | null; purchase_price: number }[]
  }

  /** Коли востаннє закінчився повний прохід хоч одного постачальника; null — користуватись копією ще не можна. */
  fullAt(): string | null {
    return (this.database.prepare('SELECT MAX(full_at) AS at FROM connections WHERE skipped = 0').get() as { at: string | null } | undefined)?.at ?? null
  }

  count(): number { return Number((this.database.prepare('SELECT COUNT(*) AS n FROM offers').get() as { n: number }).n) }

  /** Чи ще триває перше завантаження якогось постачальника (або копії взагалі немає). */
  loading(): boolean {
    const row = this.database.prepare('SELECT COUNT(*) AS total, SUM(full_at IS NULL) AS waiting FROM connections WHERE skipped = 0').get() as { total: number; waiting: number | null }
    return Number(row.total) === 0 || Number(row.waiting ?? 0) > 0
  }

  /** Товари з адресою фото — сторінками в порядку первинного ключа (для завантаження фото на головний ПК, photoMirror.ts). */
  photoPage(after: { c: string; e: string } | null, limit: number): Array<{ connection_id: string; external_id: string; image_url: string }> {
    const rows = after
      ? this.database.prepare('SELECT connection_id, external_id, image_url FROM offers WHERE (connection_id, external_id) > (?, ?) AND image_url IS NOT NULL ORDER BY connection_id, external_id LIMIT ?').all(after.c, after.e, limit)
      : this.database.prepare('SELECT connection_id, external_id, image_url FROM offers WHERE image_url IS NOT NULL ORDER BY connection_id, external_id LIMIT ?').all(limit)
    return (rows as Array<Record<string, unknown>>).map(row => ({ connection_id: String(row.connection_id), external_id: String(row.external_id), image_url: String(row.image_url) }))
  }
}
