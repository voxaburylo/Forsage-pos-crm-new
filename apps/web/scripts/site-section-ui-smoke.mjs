// 24.11.2026 (слово власника: «вкладка Сайт якась мала, зверху повзунок, хоча місця купа; вкладки порожні й незрозумілі»).
// Справжня оболонка й розділ «Сайт» з даними тієї форми, яку віддає шлюз сайту. Перевіряє: вкладки вміщаються без
// прокрутки на ПК, розділ займає ширину робочої області, порожня вкладка пояснює, для чого вона, і що на ній зробити.
// SITE_SHOTS=<тека> — зберегти знімки екрана. Жодних живих даних і мережі.
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { chromium } = await import('playwright')
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const shots = process.env.SITE_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

const gateway = {
  ping: { site: 'forsage-tires.com', time: '2026-11-24T18:29:19Z', catalog_sync: { last_ok_at: '2026-11-24T18:28:02Z', last_error: null, minutes_since_ok: 1, stale: false } },
  'orders.unseen_count': { count: 1 },
  'orders.list': [{ id: 10, created_at: '2026-11-24T12:14:49Z', status: 'new', customer_name: 'Швидке замовлення', customer_phone: '+380 96 000 00 00', customer_email: null,
    delivery_method: null, city: null, warehouse: null, comment: null, total: 140, tracking_number: null, manager_comment: null,
    items: [{ product_id: 56318, program_product_id: '74bea2cd-26be-4e83-a8aa-000000000001', title: 'Лампа H7 12V 55W', qty: 1, price: 140 }] }],
  'customers.list': [{ id: 'c1', email: 'ivan@example.com', full_name: null, phone: null, created_at: '2026-06-23T18:31:07Z', orders_count: 0 }],
  'categories.list': [{ id: 1, name: 'Шини', slug: 'shyny', parent_id: null, icon: 'tyre', sort_order: 1, is_active: true, kind: 'tyre', program_category_ids: [] },
    { id: 6, name: 'Легкові', slug: 'shyny-legkovi', parent_id: 1, icon: 'car', sort_order: 1, is_active: true, kind: 'tyre', program_category_ids: [] },
    { id: 20, name: 'Фільтри', slug: 'filtry', parent_id: null, icon: 'filter', sort_order: 5, is_active: true, kind: 'goods', program_category_ids: ['p1'] }],
  'banners.list': [], 'promos.list': [], 'reviews.list': [],
  'home.get': { blocks: [{ type: 'banners', enabled: true }, { type: 'size_search', enabled: true }, { type: 'categories', enabled: true }] },
  'pages.list': [{ id: 'delivery', type: 'info', slug: 'delivery', title: null, content: null, image_url: null, created_at: null, customized: false },
    { id: 'about', type: 'info', slug: 'about', title: null, content: null, image_url: null, created_at: null, customized: false }],
  'settings.get': { seo_title: 'Форсаж — інтернет-магазин', contact_phone1: '099 000 00 00', contact_address: 'м. Синельникове' },
}
const modules = {
  '@/stores/authStore': `import{create}from'zustand';export const useAuthStore=create(()=>({loading:false,offlineMode:false,session:{user:{id:'u',app_metadata:{role:'owner',tenant_id:'t'}}}}));`,
  '@/lib/auth': `export async function signOut(){}`,
  '@/lib/api': `const G=${JSON.stringify(gateway)};
    window.__catalogCalls=[];
    const TREE={categories:[{id:'c1',parent_id:null,name:'Оливи',ours:5,supplier:20},{id:'c2',parent_id:'c1',name:'Моторні оливи',ours:3,supplier:10},{id:'c3',parent_id:null,name:'Фільтри',ours:0,supplier:0}],none:{ours:2,supplier:7},suppliers:[{id:'44444444-4444-4444-8444-444444444444',name:'Омега'},{id:'55555555-5555-4555-8555-555555555555',name:'GPL'}]};
    const SORT={enabled:false,waiting:7,sorted:0,unsure:0,with_category:20,total:27,cost_usd:0,last_error:null};
    export const api={get:async(p)=>(p.includes('/site-admin/catalog')&&!p.includes('/catalog/categories')?window.__catalogCalls.push(p):0,{data:p.includes('/site-admin/category-sort')?SORT:p.includes('/site-admin/catalog/categories')?TREE:p.includes('/site-admin/catalog')?{rows:[],total:0,ours_total:0,page:1,pages:1}:p.includes('/categories')?[{id:'p1',parent_id:null,name:'Фільтри'},{id:'p2',parent_id:null,name:'Оливи-ATF'}]:p.includes('/access')?{user_ids:[],users:[{id:'s1',full_name:'Ельдар',role:'manager'}]}:p.includes('/orders')?[]:{enabled:false,settings:{show_prices:true,stock_mode:'flag',only_in_stock:false,hidden_category_ids:[],price_change_pct:0,accept_orders:true,min_order_kopecks:0,title:'',phone:'',address:'',working_hours:'',banner_text:'',about:'',delivery_text:'',payment_text:''},key_hint:null,key_created_at:null,updated_at:null}}),
      post:async(_p,b)=>{if(b&&b.action==='boom')throw new Error('x');return {data:G[b.action]??null}},put:async()=>({data:{}}),delete:async()=>({data:{}})};
    export const isWebReadOnlyRequest=()=>false;`,
  '@/lib/apiBaseUrl': `export const API_BASE_URL='https://example.test'`,
  '@/lib/desktopBridge': `export const isDesktopRuntime=()=>false;export const desktopBridge=()=>null;`,
  '@/features/inventory/pickingApi': `export const PICKING_STATUSES=[];export const inPickingQueue=()=>false;`,
  '@/components/ui/Toast': `export const toast={error(){},success(){},warning(){},info(){}};export function ToastContainer(){return null}`,
  '@/components/DataFreshness': `export function DataFreshness(){return null}`,
  '@/components/BuildBadge': `export function BuildBadge(){return null}`,
  // 11.12.2026: помічник «Сайту» після запису категорій просить касу віддати зміни (requestDesktopSync).
  '@/features/products/productApi': `export const productApi={search:async()=>({data:[]})};export function requestDesktopSync(){}`,
  '@/features/products/BulkEditModal': `export function BulkEditModal(){return null}`,
  // 05.12.2026 (пакет 168): пошук фото й картки ключів мають свої сценарії; тут — лише те, що вони стоять на своїх сторінках.
  '@/features/site/SitePhotoAiTab': `import{createElement}from'react';export function SitePhotoAiTab(){return createElement('div',{'data-site-photo-ai':''},'пошук фото')}`,
  '@/features/settings/SupplierApiCard': `export function SupplierApiCard(){return null}`,
  '@/features/photoAi/PhotoAiSettingsCard': `export function PhotoAiSettingsCard(){return null}`,
}
const entry = `
import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';
import SitePage from'/src/features/site/SitePage.tsx';import'/src/index.css';
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/site']}><SitePage/></MemoryRouter>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', 'lucide-react', 'zustand'] },
  server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'site-section-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:site-section.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:site-section.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        if (id === '\0' + key || normalized.endsWith('/src/' + key.slice(2) + '.ts') || normalized.endsWith('/src/' + key.slice(2) + '.tsx')) return source
      }
    },
    configureServer(vite) { vite.middlewares.use('/site-section-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/site-section-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:site-section.tsx"></script></body></html>'))
    }) },
  }],
})
const SIZES = [{ name: 'pc', width: 1366, height: 768 }, { name: 'pc-wide', width: 1920, height: 1080 }, { name: 'phone', width: 375, height: 667 }]
const results = []
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await chromium.launch({ headless: true })
  try {
    for (const size of SIZES) {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: size.name === 'phone', isMobile: size.name === 'phone' })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(base + 'site-section-test')
      // 06.12.2026, власник (скрин з iPhone): «випадне меню там, де воно не потрібне» — на телефоні знову ті самі кнопки
      // розділів і рядок сторінок, що на ПК (з 05.12 там був один випадний список).
      // 06.12.2026, слово власника: «урізати ці 13 кнопок… пунктами й підпунктами; так само й на ПК». Меню SiteNav:
      // на ПК — колонка зліва, сторінка справа; на телефоні — спершу список, пункт → сторінка, «‹ Сайт» → назад до списку.
      const phone = size.name === 'phone'
      const go = async tab => {
        if (phone && !(await page.locator('[data-site-nav]').isVisible())) await page.locator('[data-site-back]').click()
        await page.locator(`[data-site-item="${tab}"]`).click()
        await page.locator(`[data-site-page="${tab}"]`).waitFor()
      }
      const opened = tab => page.locator(`[data-site-item="${tab}"][aria-current="page"]`).waitFor({ state: 'attached' })
      const label = `${size.name} ${size.width}x${size.height}`
      await page.locator('[data-site-item="orders"]').waitFor({ timeout: process.env.CI ? 30000 : 15000 })
      // Випадного списку сторінок і старих рядків кнопок немає ні на ПК, ні на телефоні.
      assert.equal(await page.locator('[data-site-phone-nav], [data-site-nav] select, [data-site-sections], [data-site-subtabs], [role=tablist]').count(), 0, `${label}: старе меню`)
      assert.ok(await page.locator('[data-site-nav]').isVisible(), `${label}: меню не видно`)
      // Три пункти, у кожному — підпункти; спершу робота з товарами, фото й описами.
      // 06.12.2026, власник: «не треба підписувати Товари, Замовлення, Вітрина» — видимих заголовків немає, назву розділу
      // чує лише читач екрана (aria-label у списку).
      assert.equal(await page.locator('[data-site-section] > p').count(), 0, `${label}: заголовки розділів меню`)
      assert.deepEqual(await page.locator('[data-site-section] > ul').evaluateAll(list => list.map(node => node.getAttribute('aria-label'))), ['Товари', 'Замовлення', 'Вітрина'], `${label}: пункти меню`)
      assert.deepEqual(await page.locator('[data-site-item]').evaluateAll(nodes => nodes.map(node => node.dataset.siteItem)),
        ['all', 'photos', 'seo', 'promos', 'orders', 'reviews', 'home', 'categories', 'pages', 'forum'], `${label}: підпункти`)
      assert.match(await page.locator('[data-site-item="orders"]').innerText(), /Замовлення\s*1/, `${label}: лічильник нових замовлень`)
      // Налаштування сайту й ключі — у «Налаштуваннях» програми, не тут.
      assert.equal(await page.locator('[data-site-item="settings"], [data-site-item="keys"], [data-site-item="access"]').count(), 0, `${label}: налаштування лишились у «Сайті»`)
      if (phone) {
        // Телефон: спершу лише список, сторінки не видно; пункт відкриває сторінку на весь екран.
        assert.equal(await page.locator('[data-site-page]').isVisible(), false, `${label}: сторінка поверх списку`)
        await page.locator('[data-site-item="orders"]').click()
        assert.equal(await page.locator('[data-site-nav]').isVisible(), false, `${label}: список не сховався`)
        assert.ok(await page.locator('[data-site-back]').isVisible(), `${label}: немає «назад»`)
      } else {
        assert.equal(await page.locator('[data-site-back]').isVisible(), false, `${label}: «назад» на ПК`)
      }
      await page.locator('[data-site-orders] button').first().waitFor()
      const top = await page.evaluate(() => {
        const main = document.getElementById('app-main-scroll'), body = document.querySelector('[data-site-body]')
        const nav = document.querySelector('[data-site-nav]').getBoundingClientRect(), content = document.querySelector('[data-site-page]').getBoundingClientRect()
        return { mainWidth: main.clientWidth, bodyWidth: body ? Math.round(body.getBoundingClientRect().width) : 0, navWidth: nav.width,
          side: nav.right <= content.left + 1 && Math.abs(nav.top - content.top) < 40, pageWidth: content.width,
          mainScroll: main.scrollWidth - main.clientWidth, docWidth: document.documentElement.scrollWidth, viewWidth: window.innerWidth }
      })
      if (shots) await page.screenshot({ path: path.join(shots, `site-${size.name}-orders.png`) })
      assert.ok(top.docWidth <= top.viewWidth && top.mainScroll === 0, `${label}: сторінка їде вбік`)
      if (!phone) {
        // ПК: меню — вузька колонка зліва, сторінка поруч і займає решту ширини.
        assert.ok(top.side, `${label}: меню не зліва від сторінки`)
        assert.ok(top.navWidth <= 240, `${label}: меню широке (${Math.round(top.navWidth)}px)`)
        assert.ok(top.bodyWidth >= Math.min(top.mainWidth - 80, 1200), `${label}: розділ вузький (${top.bodyWidth} з ${top.mainWidth})`)
        assert.ok(top.pageWidth >= top.bodyWidth - 280, `${label}: сторінка вузька (${Math.round(top.pageWidth)} з ${top.bodyWidth})`)
      }
      assert.match(await page.locator('[data-site-title]').innerText(), /Замовлення/, `${label}: заголовок сторінки`)
      // 05.12.2026 (пакет 168): коли зі звʼязком усе гаразд, смуги на всю ширину немає — лише позначка біля розділів (на ПК).
      assert.equal(await page.locator('p[data-site-link]').count(), 0, `${label}: смуга звʼязку займає рядок, хоча сайт на звʼязку`)
      const mark = page.locator('span[data-site-link="ok"]')
      await mark.waitFor({ state: 'attached' })
      assert.equal(await mark.isVisible(), size.name !== 'phone', `${label}: позначка звʼязку`)
      assert.match(await mark.getAttribute('title'), /на звʼязку\. Товари, ціни й залишки з програми забрав/, `${label}: позначка без повного тексту`)
      const view = page.viewportSize()?.width ?? 0
      // Виділено лише вибраний підпункт; назви не обрізаються й не виходять за край екрана.
      if (phone) await page.locator('[data-site-back]').click()
      const items = await page.locator('[data-site-item]').evaluateAll((nodes, width) => ({
        filled: nodes.filter(node => !['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(node).backgroundColor)).map(node => node.dataset.siteItem),
        cut: nodes.filter(node => node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > width + 1).map(node => node.dataset.siteItem),
      }), view)
      assert.deepEqual(items.filled, ['orders'], `${label}: виділені пункти`)
      assert.deepEqual(items.cut, [], `${label}: пункт обрізаний чи за краєм`)
      if (shots && phone) await page.screenshot({ path: path.join(shots, `site-${size.name}-menu.png`) })

      // «Товари → категорії → товари в категорії; або “усі товари” — усе підряд».
      await go('all')
      if (size.name === 'phone') await page.locator('[data-site-category-toggle]').click()
      // «Усі» і «Без відбору» — в одному ряду (власник: «навіщо одне під одним, коли праворуч купа місця»).
      const filterTops = await page.locator('[data-site-filters] select').evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().top)))
      assert.equal(new Set(filterTops).size, 1, `${label}: фільтри одне під одним`)
      // «Ще з фото, і за постачальниками; які в наявності» (26.11.2026).
      const flags = await page.locator('select[aria-label="Відбір"] option').allInnerTexts()
      for (const text of ['В наявності', 'З фото', 'Без фото']) assert.ok(flags.includes(text), `${label}: немає відбору «${text}»`)
      await page.waitForFunction(() => document.querySelectorAll('select[aria-label="Чиї товари"] option').length === 5)
      await page.locator('select[aria-label="Чиї товари"]').selectOption({ label: 'GPL' })
      await page.waitForFunction(() => window.__catalogCalls.some(call => call.includes('connection=55555555-5555-4555-8555-555555555555') && call.includes('source=supplier')))
      await page.locator('select[aria-label="Чиї товари"]').selectOption('all')
      // 05.12.2026 (пакет 168): розкладка товарів постачальників по категоріях — тут, а не в «Просуванні».
      await page.locator('[data-site-category-sort]').waitFor()
      assert.match(await page.locator('[data-site-sort-short]').innerText(), /без категорії 7/, `${label}: розкладка без стану`)
      const list = page.locator('[data-site-category-list]').locator('visible=true')
      await list.locator('[data-site-category=""]').waitFor()
      // Усього 5+20+3+10+2+7 = 47; «Оливи» разом із вкладеними 38; порожніх «Фільтрів» не видно.
      assert.match(await list.locator('[data-site-category=""]').innerText(), /Усі товари\s*47/, `${label}: «Усі товари» без кількості`)
      assert.match(await list.locator('[data-site-category="c1"]').innerText(), /Оливи\s*38/, `${label}: категорія без вкладених`)
      assert.equal(await list.locator('[data-site-category="c3"]').count(), 0, `${label}: порожня категорія видна`)
      await list.locator('[data-site-category="c1"]').click()
      await page.waitForFunction(() => window.__catalogCalls.some(call => call.includes('category=c1')))
      assert.match(await page.locator('[data-site-breadcrumb]').innerText(), /Усі товари\s*›\s*Оливи/, `${label}: не видно, в якій категорії`)
      await page.locator('[data-site-breadcrumb] button', { hasText: 'Усі товари' }).click()
      await page.waitForFunction(() => /category=(&|$)/.test(window.__catalogCalls.at(-1)))
      if (shots) await page.screenshot({ path: path.join(shots, `site-${size.name}-goods.png`) })

      const seen = new Set()
      for (const tab of ['photos', 'categories', 'promos', 'home', 'pages', 'reviews']) {
        await go(tab)
        seen.add(tab)
        await opened(tab)
        const intro = page.locator('[data-site-intro]')
        await intro.waitFor()
        assert.ok((await intro.innerText()).trim().length > 30, `${label}: вкладка ${tab} без пояснення`)
        if (['promos', 'reviews'].includes(tab)) {
          await page.locator('[data-site-empty]').first().waitFor()
          assert.ok((await page.locator('[data-site-empty]').first().innerText()).trim().length > 25, `${label}: порожня вкладка ${tab} нічого не пояснює`)
        }
        if (tab === 'home') {
          // 06.12.2026: банери — слайди вгорі головної, тому на тій самій сторінці під блоками головної.
          await page.locator('[data-site-banners]').waitFor()
          await page.locator('[data-site-empty]').first().waitFor()
          assert.ok((await page.locator('[data-site-empty]').first().innerText()).trim().length > 25, `${label}: порожні банери нічого не пояснюють`)
        }
        if (tab === 'photos') {
          // Три блоки на одній сторінці: пошук в інтернеті розкрито, решта згорнуті й розкриваються натиском.
          assert.deepEqual(await page.locator('[data-site-fold]').evaluateAll(nodes => nodes.map(node => [node.dataset.siteFold, node.open])), [['photo-ai', true], ['photo-folder', false], ['photo-found', false]], `${label}: блоки фото`)
          await page.locator('[data-site-photo-ai]').waitFor()
          assert.equal(await page.locator('[data-site-bulk-photos]').isVisible(), false, `${label}: «Фото з папки» розкрите одразу`)
          await page.locator('[data-site-fold="photo-folder"] summary').click()
          await page.locator('[data-site-bulk-photos]').waitFor()
          await page.locator('[data-site-fold="photo-found"] summary').click()
          await page.locator('[data-site-auto-photos]').waitFor()
          assert.ok(await page.locator('[data-site-fold]').evaluateAll((nodes, width) => nodes.every(node => node.getBoundingClientRect().right <= width + 1), view), `${label}: блок фото за краєм екрана`)
        }
        if (tab === 'pages') assert.ok((await page.locator('[data-site-list="pages"]').innerText()).includes('Доставка'), `${label}: інфо-сторінка без назви`)
        if (shots && size.name !== 'pc-wide') await page.screenshot({ path: path.join(shots, `site-${size.name}-${tab}.png`) })
      }
      assert.equal(seen.size, 6, `${label}: пройдено сторінок ${seen.size}`)
      // Сховані й перенесені сторінки в меню не показуються; запамʼятана стара сторінка відкриває нове місце.
      assert.equal(await page.locator('[data-site-item="customers"], [data-site-item="catalog"], [data-site-item="photo_ai"], [data-site-item="banners"]').count(), 0, `${label}: стара сторінка в меню`)
      for (const [old, now] of [['access', 'orders'], ['settings', 'orders'], ['keys', 'orders'], ['banners', 'home']]) {
        await page.evaluate(value => localStorage.setItem('forsage.site.tab', value), old)
        await page.reload()
        await opened(now)
      }
      await page.evaluate(() => localStorage.setItem('forsage.site.tab', 'photo_ai'))
      await page.reload()
      await opened('photos')
      assert.deepEqual(errors, [], label)
      results.push(label)
      await context.close()
    }
  } finally { await browser.close() }
  console.log(JSON.stringify({ passed: true, checked: results.length, cases: results }))
} finally { await server.close() }
