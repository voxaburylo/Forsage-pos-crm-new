import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// 03.12.2026 (власник: «проведи тести вкладки Сайт — там явно все незручно, особливо Фото ШІ і Просування»).
const read = (name: string) => readFileSync(path.join(__dirname, name), 'utf8')

describe('«Фото ШІ» gallery is readable', () => {
  const tab = read('SitePhotoAiTab.tsx')
  it('the product name and «N з M» stand above its photos, photos in a row', () => {
    const name = tab.indexOf('data-photo-ai-product-name')
    const photos = tab.indexOf('{product.photos.map(photo =>')
    expect(name).toBeGreaterThan(0)
    expect(photos).toBeGreaterThan(name)
    expect(tab).toContain('{on} з {product.photos.length}')
    expect(tab).not.toContain('gridTemplateColumns')
  })
  it('«Зберегти все» stays on screen while scrolling; no «ПК не на зв’язку» while the search runs', () => {
    expect(tab).toContain('className="sticky top-0 z-10')
    expect(tab).toContain('{startHint && !running && <p')
  })
})

describe('«Просування» without repeats', () => {
  it('no second intro card under the tab intro', () => {
    expect(read('SiteSeoAssistantTab.tsx')).not.toContain('Помічник із просування сайту</p>')
  })
})
