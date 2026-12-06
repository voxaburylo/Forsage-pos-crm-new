import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SITE_SECTIONS, SITE_TABS, SITE_TAB_INTRO, resolveSiteTab, siteSectionOf } from './siteSections'

// 05.12.2026 (пакет 168, слово власника «Так, роби» на рекомендації «як навести порядки у вкладці сайт»).
const read = (name: string) => readFileSync(path.join(__dirname, name), 'utf8')

describe('«Сайт» after the tidy-up: 13 pages instead of 17', () => {
  it('five sections, thirteen pages, each page in exactly one section', () => {
    expect(SITE_SECTIONS.map(section => section.id)).toEqual(['goods', 'sales', 'showcase', 'promo', 'setup'])
    expect(SITE_TABS).toHaveLength(13)
    expect(new Set(SITE_TABS.map(tab => tab.id)).size).toBe(13)
    for (const tab of SITE_TABS) expect(SITE_SECTIONS.find(section => section.id === siteSectionOf(tab.id))?.tabs).toContain(tab)
  })

  it('a page remembered by the device before the tidy-up opens where it lives now', () => {
    expect(resolveSiteTab('photo_ai')).toBe('photos')
    expect(resolveSiteTab('access')).toBe('keys')
    // Сховані сторінки — перша сторінка їхнього розділу.
    expect(resolveSiteTab('catalog')).toBe('settings')
    expect(resolveSiteTab('customers')).toBe('orders')
    // 05.12.2026: вказівник із «Налаштувань» прибрано (слово власника), слово 'keys' лишається адресою сторінки.
    expect(resolveSiteTab('keys')).toBe('keys')
    expect(read('../settings/SettingsPage.tsx')).not.toContain("localStorage.setItem('forsage.site.tab', 'keys')")
    for (const tab of SITE_TABS) expect(resolveSiteTab(tab.id)).toBe(tab.id)
    for (const junk of [null, undefined, '', 'products', 'toString', '__proto__']) expect(resolveSiteTab(junk), String(junk)).toBe('orders')
  })

  it('only the owner sees the access list; supplier keys moved to «Налаштування → Постачальники»', () => {
    expect(SITE_TABS.filter(tab => tab.ownerOnly).map(tab => tab.id)).toEqual(['keys'])
    const keys = read('SiteKeysTab.tsx')
    // 06.12.2026, слово власника: «чого ці налаштування лежать у сайті?» — ключі тут більше не показуються.
    expect(keys).not.toContain('<SupplierApiCard />')
    expect(keys).not.toContain('<PhotoAiSettingsCard />')
    expect(keys).toContain('<Link to="/settings?tab=suppliers"')
    expect(keys).toContain('<SiteAccessTab />')
    expect(read('SitePage.tsx')).toContain("{current === 'keys' && owner && <SiteKeysTab />}")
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
