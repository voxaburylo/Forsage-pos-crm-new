import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SITE_SECTIONS, SITE_TABS, SITE_TAB_INTRO, resolveSiteTab, siteSectionOf } from './siteSections'

// 05.12.2026 (пакет 168, слово власника «Так, роби» на рекомендації «як навести порядки у вкладці сайт»).
const read = (name: string) => readFileSync(path.join(__dirname, name), 'utf8')

// 06.12.2026, слово власника: «урізати ці 13 кнопок… пунктами й підпунктами; так само й на ПК; найважливіше для роботи —
// фото, товари, замовлення, описи; те, що стосується налаштувань, — у налаштування».
describe('«Сайт»: three sections, ten pages, work first, settings moved to «Налаштування»', () => {
  it('three sections, ten pages, each page in exactly one section; products, photos and descriptions first', () => {
    expect(SITE_SECTIONS.map(section => section.id)).toEqual(['goods', 'sales', 'showcase'])
    expect(SITE_TABS.map(tab => tab.id)).toEqual(['all', 'photos', 'seo', 'promos', 'orders', 'reviews', 'home', 'categories', 'pages', 'forum'])
    expect(new Set(SITE_TABS.map(tab => tab.id)).size).toBe(10)
    for (const tab of SITE_TABS) expect(SITE_SECTIONS.find(section => section.id === siteSectionOf(tab.id))?.tabs).toContain(tab)
  })

  it('a page remembered by the device earlier opens where it lives now', () => {
    expect(resolveSiteTab('photo_ai')).toBe('photos')
    expect(resolveSiteTab('banners')).toBe('home')
    expect(resolveSiteTab('catalog')).toBe('all')
    expect(resolveSiteTab('customers')).toBe('orders')
    // Налаштування сайту й доступ — тепер у «Налаштування → Сайт»; запамʼятана сторінка відкриває «Замовлення».
    for (const gone of ['settings', 'keys', 'access']) expect(resolveSiteTab(gone), gone).toBe('orders')
    for (const tab of SITE_TABS) expect(resolveSiteTab(tab.id)).toBe(tab.id)
    for (const junk of [null, undefined, '', 'products', 'toString', '__proto__']) expect(resolveSiteTab(junk), String(junk)).toBe('orders')
  })

  it('site settings and the access list live in «Налаштування → Сайт», for the owner only', () => {
    const page = read('SitePage.tsx')
    expect(page).not.toContain('SiteSettingsTab')
    expect(page).not.toContain('SiteAccessTab')
    expect(page).not.toContain('SiteKeysTab')
    const settings = read('../settings/SettingsPage.tsx')
    expect(settings).toMatch(/\{currentRole === 'owner' && \(\s*<SettingsSection tab="site" title="Сайт: контакти[^"]*"\s+hint="[^"]*">\s*<SiteSettingsTab \/>/)
    expect(settings).toMatch(/\{currentRole === 'owner' && \(\s*<SettingsSection tab="site" title="Доступ до розділу «Сайт»[^"]*"\s+hint="[^"]*">\s*<SiteAccessTab \/>/)
    // Банери — на сторінці головної.
    expect(page).toMatch(/current === 'home' && <>\s*<SiteHomeTab \/>[\s\S]{0,200}<SiteCrudTab config=\{BANNERS\} \/>/)
  })

  it('the intro of a page is one short sentence', () => {
    for (const tab of SITE_TABS) {
      const text = SITE_TAB_INTRO[tab.id]
      expect(text.length, tab.id).toBeGreaterThan(40)
      expect(text.length, tab.id).toBeLessThanOrEqual(140)
    }
    expect(Object.keys(SITE_TAB_INTRO).sort()).toEqual(SITE_TABS.map(tab => tab.id).sort())
  })

  it('hidden pages are not shown, but their code is kept', () => {
    const page = read('SitePage.tsx')
    expect(page).not.toContain('SiteCatalogAccess')
    expect(page).not.toContain('SiteCustomersTab')
    expect(read('SiteCatalogAccess.tsx')).toContain('export function SiteCatalogAccess()')
    expect(read('SiteSimpleTabs.tsx')).toContain('export function SiteCustomersTab()')
  })

  it('all photo work is one page: search on the web, a folder, what the site and suppliers found', () => {
    const photos = read('SitePhotosPage.tsx')
    expect(photos.indexOf('<SitePhotoAiTab />')).toBeGreaterThan(0)
    expect(photos.indexOf('<BulkPhotos />')).toBeGreaterThan(photos.indexOf('<SitePhotoAiTab />'))
    expect(photos.indexOf('<AutoPhotoImport />')).toBeGreaterThan(photos.indexOf('<BulkPhotos />'))
    // Завантаження з папки не обривається, коли блок згорнули: вміст лишається на сторінці (без lazy).
    expect(photos).toContain("open={open.folder} onToggle={toggle('folder')}>")
    expect(read('SiteFold.tsx')).toContain('{!lazy || open ? children : null}')
  })

  it('sorting supplier goods into categories lives in the catalogue, not among the texts', () => {
    expect(read('SiteAllProductsTab.tsx')).toContain('<SiteCategorySortPanel />')
    expect(read('SiteSeoAssistantTab.tsx')).not.toContain('SiteCategorySortPanel')
    expect(read('SiteSeoAssistantTab.tsx')).toContain('<SiteTextJobPanel refresh={entries.length} />')
  })

  it('the connection strip takes a full row only when something is wrong', () => {
    const page = read('SitePage.tsx')
    expect(page).toContain("const linkBad = link.state === 'stale' || link.state === 'down'")
    expect(page).toContain('{linkBad && <p role="status" data-site-link={link.state}')
    expect(page).toContain('{!linkBad && <span role="status" data-site-link={link.state} title={link.text}')
  })
})
