import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { looksLikeArticleQuery } from '../src/repositories/catalogSearchRank'

// 27.11.2026, огляд каси: «W712/95» показував першим аналог BOSCH (крос-номер), а сам MANN — другим.
describe('the exact article comes first', () => {
  let root: string, db: LocalDatabase, catalog: LocalCatalogRepository
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-search-rank-'))
    db = new LocalDatabase(root)
    const insert = db.prepare(`INSERT INTO products (id,tenant_id,sku,name,search_text,qty_on_hand,created_at,updated_at)
      VALUES (?,?,?,?,?,?, '2026-01-01','2026-01-01')`)
    insert.run('bosch', DEFAULT_TENANT_ID, '87427', 'Фільтр масляний Skoda/VW BOSCH F026407143', 'фильтр масляный skoda vw bosch f026407143', 3)
    insert.run('mann', DEFAULT_TENANT_ID, '85025', 'Фільтр масляний Skoda/VW MANN W712/95', 'фильтр масляный skoda vw mann w712/95', 1)
    insert.run('mann-s', DEFAULT_TENANT_ID, 'W712/95S', 'Фільтр масляний s без залишку', 'фильтр масляный s', 0)
    insert.run('soap', DEFAULT_TENANT_ID, 'SOAP-1', 'Мило рідке s', 'мыло ридке s', 0)
    insert.run('soap2', DEFAULT_TENANT_ID, 'SOAP-2', 'Мило рідке s велике', 'мыло ридке s велике', 5)
    db.prepare(`INSERT INTO product_cross_numbers (id,tenant_id,product_id,cross_number,created_at,updated_at)
      VALUES ('x1',?,'bosch','W712/95','2026-01-01','2026-01-01')`).run(DEFAULT_TENANT_ID)
    catalog = new LocalCatalogRepository(db)
  })
  afterEach(() => {
    db.close()
    if (path.basename(root).startsWith('forsage-search-rank-')) rmSync(root, { recursive: true, force: true })
  })

  it('puts the card that carries the number itself before an analog found by cross number', () => {
    const ids = catalog.listProducts({ query: 'W712/95' }).data.map(p => p.id)
    expect(ids[0]).toBe('mann')
    expect(ids.indexOf('bosch')).toBeGreaterThan(ids.indexOf('mann'))
  })

  // 03.12.2026: номер, набраний з пробілом чи без слеша, — та сама картка першою, а не аналог за кросом.
  it('the own card comes first also when the number is typed with spaces or without the slash', () => {
    for (const query of ['W 712/95', 'w712 95', 'W71295']) {
      const ids = catalog.listProducts({ query }).data.map(p => p.id)
      expect(ids[0], query).toBe('mann')
      if (ids.includes('bosch')) expect(ids.indexOf('bosch'), query).toBeGreaterThan(ids.indexOf('mann'))
    }
  })

  it('an exact article wins even without stock', () => {
    expect(catalog.listProducts({ query: 'W712/95S' }).data[0]?.id).toBe('mann-s')
  })

  it('a query in words keeps «in stock first»', () => {
    expect(catalog.listProducts({ query: 'мило рідке s' }).data.map(p => p.id)).toEqual(['soap2', 'soap'])
  })

  it('recognises article-like queries', () => {
    expect(looksLikeArticleQuery('W712/95')).toBe(true)
    expect(looksLikeArticleQuery('0 986 452 041')).toBe(true)
    expect(looksLikeArticleQuery('MANN W712/95')).toBe(true)
    expect(looksLikeArticleQuery('фильтр масляный')).toBe(false)
    expect(looksLikeArticleQuery('ремень gates 6PK1873')).toBe(false)
    expect(looksLikeArticleQuery('s1')).toBe(false)
  })
})
