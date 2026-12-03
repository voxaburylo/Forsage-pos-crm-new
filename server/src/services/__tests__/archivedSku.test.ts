import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { archivedSkuMark, releaseArchivedSku } from '../sync/archivedSku.js'

// 03.12.2026, власник: зміна артикулу — повна заміна без дублів. Артикул унікальний разом із видаленими картками,
// тож сервер, отримавши живу картку з артикулом видаленого рядка, ставить тому рядку позначку (як каса).
describe('server releases an article held by a deleted product row', () => {
  it('uses the same mark as the till', () => {
    expect(archivedSkuMark(' OC264 ', 'a5b7866e-7012-4200-9af6-b34c75ca87f8')).toBe('OC264~видалено-a5b7866e')
    const till = readFileSync(new URL('../../../../apps/desktop/src/repositories/catalogSkuRelease.ts', import.meta.url), 'utf8')
    expect(till).toContain("return `${String(sku).trim()}~видалено-${String(id).replace(/-/g, '').slice(0, 8)}`")
  })
  it('renames only deleted holders of exactly this article, never the live card itself', async () => {
    const calls: Array<{ text: string; values: unknown[] }> = []
    const query = async (text: string, values: unknown[]) => {
      calls.push({ text, values })
      return { rows: text.startsWith('SELECT') ? [{ id: 'a5b7866e-7012-4200-9af6-b34c75ca87f8', sku: 'OC264' }] : [] }
    }
    expect(await releaseArchivedSku(query, 't1', 'live-id', 'OC264')).toBe(1)
    expect(calls[0].text).toContain('deleted_at IS NOT NULL')
    expect(calls[0].text).toContain('id <> $3')
    expect(calls[0].values).toEqual(['t1', 'OC264', 'live-id'])
    expect(calls[1].text).toContain('deleted_at IS NOT NULL')
    expect(calls[1].values).toEqual(['a5b7866e-7012-4200-9af6-b34c75ca87f8', 't1', 'OC264~видалено-a5b7866e'])
  })
  it('runs before the product row is written', () => {
    const handlers = readFileSync(new URL('../sync/catalogHandlers.ts', import.meta.url), 'utf8')
    const upsert = handlers.slice(handlers.indexOf('export async function applyProductUpsert'))
    expect(upsert.indexOf('releaseArchivedSku(')).toBeGreaterThan(0)
    expect(upsert.indexOf('releaseArchivedSku(')).toBeLessThan(upsert.indexOf('UPDATE products SET'))
    expect(upsert.indexOf('releaseArchivedSku(')).toBeLessThan(upsert.indexOf('INSERT INTO products'))
  })
})
