import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ReviewProduct } from '@/features/photoAi/photoAiApi'
import { checkedIds, galleryCounts, SITE_BATCH_SIZES, toggleProduct } from './sitePhotoAiModel'

const product = (id: string, photos: string[]): ReviewProduct => ({ product_id: id, name: 'Товар ' + id + ' s', photos: photos.map(photo => ({ id: photo, url: 'u', thumb_url: 't', source_page: null })) })

// 30.11.2026 (власник: «показуються галереєю, усі вже вибрані галочкою; яка не подобається — знімаю; в кінці „Зберегти“;
// де шукати — категорія або всі, 100, 500, 1000»).
describe('Site → Photo AI gallery', () => {
  const a = product('a', ['a1', 'a2']), b = product('b', ['b1'])

  it('keeps the order of checked photos (the first is the main one) and counts what will be saved', () => {
    const checked = { a1: true, a2: true, b1: true }
    expect(checkedIds(a, checked)).toEqual(['a1', 'a2'])
    expect(checkedIds(a, { ...checked, a1: false })).toEqual(['a2'])
    expect(galleryCounts([a, b], checked)).toEqual({ withPhoto: 2, none: 0 })
    expect(galleryCounts([a, b], { ...checked, b1: false })).toEqual({ withPhoto: 1, none: 1 })
  })

  it('a tap on the name takes all photos of the product off, the next tap puts them back', () => {
    const off = toggleProduct(a, { a1: true, a2: false, b1: true })
    expect(off).toEqual({ a1: false, a2: false, b1: true })
    expect(toggleProduct(a, off)).toEqual({ a1: true, a2: true, b1: true })
  })

  it('the launch sizes are the ones the owner named, and the server accepts them', () => {
    expect([...SITE_BATCH_SIZES]).toEqual([100, 500, 1000])
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    expect(read('../../../../../server/src/services/photoAi/photoQueue.ts')).toContain('export const BATCH_MAX = 1000')
    expect(read('../../../../../server/src/index.ts')).toContain("app.use('/api/v1/ai/photo-ai/jobs', express.json({ limit: '1mb' }))")
    expect(read('../../../../../server/src/services/photoAi/photoFinds.ts')).toContain('export async function listReview(tenantId: string, limit = 200)')
  })

  it('the tab is in «Сайт → Товари», starts by category, asks before a paid run and never starts from the web', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    const page = read('./SitePage.tsx')
    expect(page).toContain("{ id: 'photo_ai', label: 'Фото ШІ' }")
    expect(page).toContain("{current === 'photo_ai' && <Suspense")
    expect(page).toContain("const SitePhotoAiTab = lazy(() => import('./SitePhotoAiTab')")
    const tab = read('./SitePhotoAiTab.tsx')
    expect(tab).toContain('collectTillBatch(size, category || undefined)')
    expect(tab).toContain('<ConfirmDialog open={confirming}')
    // 01.12.2026: у вебі запуск через головний ПК (раніше кнопки у вебі не було).
    expect(tab).toContain('const link = useMainPcLink(!desktop)')
    expect(tab).toContain('disabled={!keysReady || !canStart}')
    expect(read('../photoAi/photoAiApply.ts')).toContain('if (!canCollectBatch()) return Promise.resolve([])')
    // Нове фото одразу відмічене; зняту галочку оновлення не повертає.
    expect(tab).toContain('if (!(photo.id in next)) next[photo.id] = true')
    expect(read('../photoAi/photoAiApply.ts')).toContain("...(categoryId ? { category_id: categoryId } : {})")
  })
})
