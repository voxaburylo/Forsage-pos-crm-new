import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'

// Скарга власника 09.12.2026: у «Товарах» запит «ista 110» → «Товарів не знайдено», хоча є картка
// «Автомобільний акумулятор Ista premium 110 ah l+». Запит схожий на артикул, і до слів «ista» та «110»
// пошук додавав ще злите «ista110» — такої картки не могло бути.
let root: string, db: LocalDatabase, catalog: LocalCatalogRepository
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-typed-words-'))
  db = new LocalDatabase(root)
  catalog = new LocalCatalogRepository(db)
  for (const product of [
    { id: 'ista110', sku: 'AUTO-3C67D757', name: 'Автомобільний акумулятор Ista premium 110 ah l+', qty_on_hand: 0 },
    { id: 'ista74', sku: 'AUTO-DE0AE75E', name: 'Автомобільний акумулятор Ista 74Ah 720A Premium R+', qty_on_hand: 2 },
    { id: 'mann', sku: 'W79', name: 'Фільтр масляний MANN W79', qty_on_hand: 1 },
    { id: 'oil', sku: 'OIL-5W40', name: 'Олива моторна Castrol 5W 40 4 л', qty_on_hand: 1 },
  ]) catalog.saveProduct({ ...product, unit: 'шт' })
})
afterEach(() => {
  db.close()
  if (path.dirname(path.resolve(root)) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-typed-words-')) rmSync(root, { recursive: true, force: true })
})
const ids = (query: string) => catalog.listProducts({ query }).data.map(product => product.id).sort()
const quick = (query: string) => catalog.searchProducts(query, undefined, 20).map(product => product.id).sort()

it('finds a card by the typed words even when the query looks like an article', () => {
  for (const query of ['ista 110', 'Ista 110 ah', '110 ista', 'ISTA 110']) {
    expect(ids(query), query).toEqual(['ista110'])
    expect(quick(query), query).toEqual(['ista110'])
  }
  expect(ids('mann w79')).toEqual(['mann'])
  expect(ids('castrol 40')).toEqual(['oil'])
})
it('still needs every typed word and keeps exact articles', () => {
  expect(ids('ista 999')).toEqual([])
  expect(ids('ista')).toEqual(['ista110', 'ista74'])
  expect(ids('W79')).toEqual(['mann'])
})
