import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { CatalogAgentRepository, agentFingerprint } from '../src/repositories/catalogAgentRepository'
import { agentDescribeEdit } from '../src/repositories/catalogAgentDescribe'

// 29.11.2026, слово власника: «через помічника не можемо взяти 1000 товарів і зробити до них опис і характеристики».
// Каса — остання перевірка: опис лише в порожнє поле, характеристики лише в порожні поля, решта картки не змінюється.
let db: LocalDatabase, catalog: LocalCatalogRepository, agent: CatalogAgentRepository, root: string
const product = (notes: string | null = null, specs: Record<string, string> = {}) => {
  const saved = catalog.saveProduct({ id: randomUUID(), name: 'Акумулятор Varta 60Ah 540A', sku: 'D24', unit: 'шт', qty_on_hand: 2, purchase_price: 300000, retail_price: 400000, specs })
  if (notes) db.prepare('UPDATE products SET notes = ? WHERE id = ?').run(notes, saved.id)
  return db.prepare('SELECT * FROM products WHERE id = ?').get(saved.id) as any
}
const patch = (p: any, changes: any) => ({ product_id: p.id, fingerprint: agentFingerprint(p), changes })
beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'forsage-describe-test-')); db = new LocalDatabase(root); catalog = new LocalCatalogRepository(db); agent = new CatalogAgentRepository(db) })
afterEach(() => { db.close(); if (path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(root).startsWith('forsage-describe-test-')) rmSync(root, { recursive: true, force: true }) })

describe('assistant description and characteristics on the till', () => {
  it('writes the description into an empty card and adds only empty fields; stock, prices and name stay', () => {
    const p = product(null, { capacity: '60' })
    const result = agent.apply({ operation_id: randomUUID(), skip_invalid: true, items: [patch(p, { notes: 'Акумулятор Varta 60 Ач для легкових авто.', specs: { capacity: '70', cca: '540' } })] }, 'owner')
    expect(result.updated).toBe(1)
    const saved = db.prepare('SELECT * FROM products WHERE id = ?').get(p.id) as any
    expect(saved).toMatchObject({ notes: 'Акумулятор Varta 60 Ач для легкових авто.', name: p.name, sku: 'D24', qty_on_hand: 2, purchase_price: 300000, retail_price: 400000 })
    expect(JSON.parse(saved.specs_json)).toEqual({ capacity: '60', cca: '540' })
  })

  it('never rewrites a description written by a person: the card is skipped with the reason', () => {
    const p = product('Написав власник')
    const result = agent.apply({ operation_id: randomUUID(), skip_invalid: true, items: [patch(p, { notes: 'Новий опис від помічника для цієї картки.' })] }, 'owner') as any
    expect(result.updated).toBe(0)
    expect(result.skipped[0].error).toBe('У картці вже є опис — його не переписуємо')
    expect((db.prepare('SELECT notes FROM products WHERE id = ?').get(p.id) as any).notes).toBe('Написав власник')
  })

  it('refuses odd keys and values; other fields stay forbidden', () => {
    expect(() => agentDescribeEdit({}, { specs: { 'Bad Key': 'x' } }, {})).toThrow('Некоректна характеристика')
    expect(() => agentDescribeEdit({}, { specs: { cca: 'x'.repeat(201) } }, {})).toThrow('Некоректна характеристика')
    expect(() => agentDescribeEdit({}, { notes: 'x'.repeat(1201) }, {})).toThrow('Некоректний опис')
    const changes = { specs: { cca: '540' } }
    expect(agentDescribeEdit({}, changes, { a: 'b' })).toEqual({ a: 'b', cca: '540' })
    expect(changes).toEqual({ specs: { cca: '540' } })
    const p = product()
    const result = agent.apply({ operation_id: randomUUID(), skip_invalid: true, items: [patch(p, { notes: 'Опис товару для перевірки заборони.', qty_on_hand: 9 })] }, 'owner') as any
    expect(result.skipped[0].error).toContain('Агенту заборонено')
  })
})
