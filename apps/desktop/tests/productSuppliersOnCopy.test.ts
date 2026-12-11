import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { decodeRpcValue, encodeRpcValue } from '../src/link/rpcCodec'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'
import { PRODUCT_SUPPLIERS_MAX_PRODUCTS, PRODUCT_SUPPLIERS_PER_PRODUCT, productSuppliers, type ProductSupplierRow } from '../src/repositories/productSuppliers'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'

/**
 * 11.12.2026, слово власника «роби ще тести»: «у кого купували товар» на КОПІЇ справжньої бази (робоча не відкривається
 * на запис). Відповідь каси звіряється з накладними, порахованими іншим, прямим запитом, — на всіх товарах, що коли-небудь
 * приходили за проведеною накладною. І перевіряється, що читання нічого не змінило.
 *
 *   FORSAGE_REHEARSAL_DB=<тека з data/forsage.db, напр. %LOCALAPPDATA%\Forsage> pnpm --filter desktop exec vitest run tests/productSuppliersOnCopy.test.ts
 *   FORSAGE_REHEARSAL_PRODUCTS=<номери товарів через кому> — додатково показати, у кого купували саме їх.
 *
 * Без змінної — пропускається (у CI справжньої бази немає).
 */
const source = process.env.FORSAGE_REHEARSAL_DB
const sourceDb = source ? path.join(source, 'data', 'forsage.db') : ''
const run = source && existsSync(sourceDb) ? describe : describe.skip
const CHANNEL = 'desktop:purchases:product-suppliers'

run('у кого купували товар — на копії справжньої бази', () => {
  let root = '', db: LocalDatabase
  let received: string[] = []
  const count = (sql: string, ...args: string[]) => Number((db.prepare(sql).get(...args) as { n: number }).n)
  /** Той самий шлях, що запит вебу: дія дозволена, аргументи й відповідь пройшли кодування сервера. */
  const ask = (ids: unknown, role = 'cashier'): ProductSupplierRow[] => {
    if (!webRpcChannelAllowed(CHANNEL) || !isDesktopChannelAllowed(CHANNEL, role)) throw new Error('дію не дозволено')
    const [decoded] = decodeRpcValue(JSON.parse(JSON.stringify(encodeRpcValue([ids])))) as unknown[]
    return decodeRpcValue(JSON.parse(JSON.stringify(encodeRpcValue(productSuppliers(db, decoded, tenant))))) as ProductSupplierRow[]
  }
  const snapshot = () => ({
    invoices: count('SELECT count(*) n FROM supply_invoices'), items: count('SELECT count(*) n FROM supply_invoice_items'),
    suppliers: count('SELECT count(*) n FROM suppliers'), products: count('SELECT count(*) n FROM products'),
    stock: count('SELECT CAST(COALESCE(SUM(qty_on_hand), 0) * 1000 AS INTEGER) n FROM products'), outbox: count('SELECT count(*) n FROM sync_outbox'),
  })

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-suppliers-rehearsal-'))
    mkdirSync(path.join(root, 'data'), { recursive: true })
    copyFileSync(sourceDb, path.join(root, 'data', 'forsage.db'))
    for (const suffix of ['-wal', '-shm']) if (existsSync(sourceDb + suffix)) copyFileSync(sourceDb + suffix, path.join(root, 'data', 'forsage.db' + suffix))
    db = new LocalDatabase(root)
    received = (db.prepare(`SELECT DISTINCT i.product_id id FROM supply_invoice_items i
      JOIN supply_invoices s ON s.id = i.invoice_id AND s.tenant_id = i.tenant_id
      WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND s.deleted_at IS NULL AND s.status = 'posted' ORDER BY i.product_id`).all(tenant) as Array<{ id: string }>).map(row => row.id)
  }, 120_000)
  afterAll(() => {
    db?.close()
    if (root && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-suppliers-rehearsal-')) rmSync(root, { recursive: true, force: true })
  })

  it('відповідь каси збігається з накладними для кожного товару, що приходив, і нічого не змінює', () => {
    expect(received.length).toBeGreaterThan(0)
    const before = snapshot()
    // Прямий, інший запит: найновіша проведена накладна кожної пари «товар — живий постачальник».
    const truth = new Map<string, Array<{ supplier_id: string; supplier_name: string; at: string }>>()
    for (const row of db.prepare(`SELECT i.product_id, s.supplier_id, sup.name supplier_name, MAX(COALESCE(s.posted_at, s.created_at)) at
        FROM supply_invoice_items i JOIN supply_invoices s ON s.id = i.invoice_id AND s.tenant_id = i.tenant_id
        JOIN suppliers sup ON sup.id = s.supplier_id AND sup.tenant_id = s.tenant_id AND sup.deleted_at IS NULL
       WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND s.deleted_at IS NULL AND s.status = 'posted'
       GROUP BY i.product_id, s.supplier_id`).all(tenant) as Array<{ product_id: string; supplier_id: string; supplier_name: string; at: string }>) {
      truth.set(row.product_id, [...(truth.get(row.product_id) ?? []), row])
    }
    let rows = 0, withSupplier = 0, several = 0, slowest = 0
    const started = Date.now()
    for (let from = 0; from < received.length; from += PRODUCT_SUPPLIERS_MAX_PRODUCTS) {
      const ids = received.slice(from, from + PRODUCT_SUPPLIERS_MAX_PRODUCTS)
      const at = Date.now()
      const answer = ask(ids)
      slowest = Math.max(slowest, Date.now() - at)
      rows += answer.length
      for (const id of ids) {
        const mine = answer.filter(row => row.product_id === id)
        const expected = (truth.get(id) ?? []).sort((a, b) => b.at.localeCompare(a.at))
        expect(mine.length, 'скільки постачальників у товару ' + id).toBe(Math.min(expected.length, PRODUCT_SUPPLIERS_PER_PRODUCT))
        if (mine.length) withSupplier += 1
        if (mine.length > 1) several += 1
        // Жоден постачальник не повторюється; дати йдуть від найновішої; кожна дата — справді остання накладна постачальника.
        expect(new Set(mine.map(row => row.supplier_id)).size).toBe(mine.length)
        expect(mine.map(row => row.received_at)).toEqual([...mine.map(row => row.received_at)].sort((a, b) => b.localeCompare(a)))
        for (const row of mine) {
          const known = expected.find(item => item.supplier_id === row.supplier_id)
          expect(known, 'постачальник із накладних').toBeTruthy()
          expect(row.received_at).toBe(known!.at)
          expect(row.supplier_name).toBe(known!.supplier_name)
          expect(row.purchase_price).toBeGreaterThanOrEqual(0)
        }
        // Найновіша накладна товару — завжди перша у відповіді.
        if (mine.length) expect(mine[0].received_at).toBe(expected[0].at)
      }
    }
    expect(snapshot()).toEqual(before)
    console.log(`[у кого купували] товарів із проведених накладних: ${received.length}; з живим постачальником: ${withSupplier}; `
      + `з кількома постачальниками: ${several}; рядків відповіді: ${rows}; усього ${Date.now() - started} мс, найдовший запит на ${PRODUCT_SUPPLIERS_MAX_PRODUCTS} товарів — ${slowest} мс`)
  }, 300_000)

  it('товар без накладних, чужий номер і сміття у запиті — порожня відповідь, а не помилка', () => {
    const never = db.prepare(`SELECT p.id FROM products p WHERE p.tenant_id = ? AND p.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM supply_invoice_items i WHERE i.product_id = p.id) LIMIT 1`).get(tenant) as { id: string } | undefined
    if (never) expect(ask([never.id])).toEqual([])
    expect(ask(['00000000-0000-4000-8000-000000000000', "x' OR '1'='1", '', 7, null])).toEqual([])
    expect(ask('усі')).toEqual([])
    expect(ask(null)).toEqual([])
    // Перелік довший за дозволений — читаємо лише перші товари, без помилки.
    expect(new Set(ask(received).map(row => row.product_id)).size).toBeLessThanOrEqual(PRODUCT_SUPPLIERS_MAX_PRODUCTS)
  })

  it('дію можуть викликати всі працівники команди; вона не про гроші й не про цей комп’ютер', () => {
    for (const role of ['owner', 'admin', 'manager', 'cashier']) expect(isDesktopChannelAllowed(CHANNEL, role), role).toBe(true)
    expect(webRpcChannelAllowed(CHANNEL)).toBe(true)
  })

  it('показує, у кого купували вказані товари (для звірки очима)', () => {
    const wanted = (process.env.FORSAGE_REHEARSAL_PRODUCTS ?? '').split(',').map(id => id.trim()).filter(Boolean)
    for (const id of wanted) {
      const card = db.prepare('SELECT name, sku, qty_on_hand, deleted_at FROM products WHERE id = ?').get(id) as { name: string; sku: string; qty_on_hand: number; deleted_at: string | null } | undefined
      const answer = ask([id])
      console.log(`[товар ${id}] ${card ? `${card.name} · арт. ${card.sku} · залишок ${card.qty_on_hand}${card.deleted_at ? ' · ВИДАЛЕНО' : ''}` : 'картки в базі каси немає'}\n`
        + (answer.length ? answer.map(row => `   купували: ${row.supplier_name} ${row.received_at.slice(0, 10)} · ${(row.purchase_price / 100).toFixed(2)} грн`).join('\n') : '   накладних немає'))
    }
    expect(true).toBe(true)
  })
})
