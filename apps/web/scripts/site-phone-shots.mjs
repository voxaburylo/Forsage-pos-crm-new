// 29.11.2026 (власник: «поделай скриншоты в разделе сайт на расположение кнопок управления в телефонном виде»).
// Знімки КОЖНОЇ вкладки розділу «Сайт» у розмірі телефона (390×844) на вигаданих даних — без входу, мережі й живих
// даних клієнтів. Разом зі знімками рахує об'єктивні вади розкладки: що їде вбік і які кнопки замалі для пальця.
//   node apps/web/scripts/site-phone-shots.mjs <тека для знімків>
// Друкує JSON: вкладка → { overflowX, wide: [...], smallTargets: [...] }.
import { createSmokeCache } from './ui-smoke-cache.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { chromium } = await import('playwright')
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const shots = path.resolve(process.argv[2] ?? path.join(root, 'tmp/site-phone-shots'))
mkdirSync(shots, { recursive: true })

const day = n => new Date(Date.UTC(2026, 10, 29 - n, 9, 30)).toISOString()
const P = n => '74bea2cd-26be-4e83-a8aa-00000000000' + n
const gateway = {
  ping: { site: 'forsage-tires.com', time: day(0), catalog_sync: { last_ok_at: day(0), last_error: null, minutes_since_ok: 3, stale: false } },
  'orders.unseen_count': { count: 2 },
  'orders.list': [
    { id: 31, created_at: day(0), status: 'new', customer_name: 'Олександр Коваленко', customer_phone: '+380 96 000 00 01', customer_email: 'kovalenko@example.com', delivery_method: 'Нова пошта', city: 'Дніпро', warehouse: 'Відділення № 12', comment: 'Передзвоніть після 18:00, будь ласка', total: 2890, tracking_number: null, manager_comment: null, paid: true, paid_at: day(0), paid_amount: 2890,
      items: [{ product_id: 1, program_product_id: P(1), title: 'Олива моторна Castrol EDGE 5W-30 LL 4л', qty: 1, price: 2150 }, { product_id: 2, program_product_id: P(2), title: 'Фільтр масляний MANN W712/95', qty: 2, price: 370 }] },
    { id: 30, created_at: day(1), status: 'confirmed', customer_name: 'Швидке замовлення', customer_phone: '+380 50 000 00 02', customer_email: null, delivery_method: 'Самовивіз', city: 'Синельникове', warehouse: null, comment: null, total: 6280, tracking_number: null, manager_comment: 'Замовлення програми № 214', items: [{ product_id: 3, program_product_id: null, title: 'Шина Michelin Primacy 4 205/55 R16 91V', qty: 2, price: 3140 }] },
    { id: 29, created_at: day(2), status: 'shipped', customer_name: 'Марія Шевченко-Бондаренко', customer_phone: '+380 67 000 00 03', customer_email: 'm.shevchenko@example.com', delivery_method: 'Нова пошта', city: 'Запоріжжя', warehouse: 'Поштомат 5231', comment: null, total: 455, tracking_number: '20450000000001', manager_comment: null, items: [{ product_id: 4, program_product_id: P(4), title: 'Лампа H7 12V 55W Osram', qty: 3, price: 140 }, { product_id: 5, program_product_id: P(5), title: 'Запобіжник 10A', qty: 5, price: 7 }] },
    { id: 28, created_at: day(4), status: 'completed', customer_name: 'Іван', customer_phone: '+380 93 000 00 04', customer_email: null, delivery_method: 'Самовивіз', city: null, warehouse: null, comment: null, total: 1250, tracking_number: null, manager_comment: null, items: [{ product_id: 6, program_product_id: P(6), title: 'Колодки гальмівні передні TRW GDB1330', qty: 1, price: 1250 }] },
    { id: 27, created_at: day(6), status: 'canceled', customer_name: 'Тест', customer_phone: '+380 00 000 00 05', customer_email: null, delivery_method: null, city: null, warehouse: null, comment: null, total: 140, tracking_number: null, manager_comment: null, items: [{ product_id: 4, program_product_id: P(4), title: 'Лампа H7 12V 55W Osram', qty: 1, price: 140 }] },
  ],
  'customers.list': [
    { id: 'c1', email: 'kovalenko@example.com', full_name: 'Олександр Коваленко', phone: '+380 96 000 00 01', created_at: day(40), orders_count: 3 },
    { id: 'c2', email: 'm.shevchenko@example.com', full_name: 'Марія Шевченко-Бондаренко', phone: '+380 67 000 00 03', created_at: day(20), orders_count: 1 },
    { id: 'c3', email: 'ivan@example.com', full_name: null, phone: null, created_at: day(3), orders_count: 0 },
  ],
  'categories.list': [
    { id: 1, name: 'Шини', slug: 'shyny', parent_id: null, icon: 'tyre', sort_order: 1, is_active: true, kind: 'tyre', program_category_ids: [] },
    { id: 6, name: 'Легкові', slug: 'shyny-legkovi', parent_id: 1, icon: 'car', sort_order: 1, is_active: true, kind: 'tyre', program_category_ids: [] },
    { id: 20, name: 'Фільтри', slug: 'filtry', parent_id: null, icon: 'filter', sort_order: 5, is_active: true, kind: 'goods', program_category_ids: ['p1'] },
    { id: 21, name: 'Оливи та технічні рідини', slug: 'olyvy-ta-ridyny', parent_id: null, icon: 'oil', sort_order: 6, is_active: true, kind: 'goods', program_category_ids: ['p2', 'p3'] },
    { id: 22, name: 'Автолампи', slug: 'avtolampy', parent_id: null, icon: 'lamp', sort_order: 7, is_active: false, kind: 'goods', program_category_ids: [] },
  ],
  'banners.list': [{ id: 'b1', title: 'Зимові шини — знижки до −15%', subtitle: 'До кінця листопада', image_url: null, image_mobile_url: null, button_text: 'Вибрати', link: '/catalog/shyny', starts_at: day(10), ends_at: null, sort_order: 0, is_active: true }],
  'promos.list': [{ id: 'pr1', title: 'Чорна пʼятниця', discount_percent: 10, target_type: 'category', target_ids: ['20', '21'], badge_text: 'Акція', starts_at: day(2), ends_at: day(-3), is_active: true },
    { id: 'pr2', title: 'Оливи Castrol −5%', discount_percent: 5, target_type: 'brand', target_ids: ['castrol'], badge_text: null, starts_at: day(30), ends_at: day(15), is_active: false }],
  'reviews.list': [
    { id: 'r1', product_title: 'Олива моторна Castrol EDGE 5W-30 LL 4л', author_name: 'Олександр', rating: 5, body: 'Замовляв уперше, привезли за день. Оригінал, перевірив код на сайті виробника. Дякую!', created_at: day(1), approved: false },
    { id: 'r2', product_title: 'Фільтр масляний MANN W712/95', author_name: 'Марія', rating: 4, body: 'Усе добре, але упаковка трохи помʼята.', created_at: day(3), approved: false },
  ],
  'home.get': { blocks: [{ type: 'banners', enabled: true }, { type: 'size_search', enabled: true }, { type: 'categories', enabled: true, title: 'Каталог' }, { type: 'hits', enabled: true }, { type: 'promos', enabled: false }] },
  'pages.list': [
    { id: 'delivery', type: 'info', slug: 'delivery', title: null, content: null, image_url: null, created_at: null, customized: false },
    { id: 'about', type: 'info', slug: 'about', title: 'Про магазин «Форсаж»', content: 'Працюємо з 2010 року.', image_url: null, created_at: null, customized: true },
    { id: 'a1', type: 'article', slug: 'yak-vybraty-olyvu', title: 'Як вибрати моторну оливу для свого авто', content: 'Текст статті…', image_url: null, created_at: day(12) },
  ],
  'settings.get': { seo_title: 'Форсаж — інтернет-магазин автозапчастин і шин', seo_description: 'Автозапчастини, оливи, шини з доставкою по Україні.', contact_phone1: '099 000 00 00', contact_phone2: '067 000 00 00', contact_address: 'м. Синельникове, вул. Центральна, 1', legal_seller_name: 'ФОП Приклад П. П.' },
  'forum.sections.list': [{ id: 1, slug: 'shyny', name: 'Шини та диски' }, { id: 2, slug: 'olyvy', name: 'Оливи й рідини' }, { id: 3, slug: 'remont', name: 'Ремонт і обслуговування' }],
  'forum.topics.list': [
    { id: 11, title: 'Яку оливу лити у Renault Logan 1.5 dCi після 200 тис. км?', section: 'olyvy', author_name: 'Сергій', is_shop: false, is_pinned: false, is_locked: false, is_hidden: false, replies_count: 0, views: 48, last_reply_at: null },
    { id: 10, title: 'Зимові шини 2026: що вибрати на 205/55 R16', section: 'shyny', author_name: 'Форсаж (магазин)', is_shop: true, is_pinned: true, is_locked: false, is_hidden: false, replies_count: 6, views: 512, last_reply_at: day(1) },
    { id: 9, title: 'Стукає спереду на купинах — стійки стабілізатора?', section: 'remont', author_name: 'Андрій', is_shop: false, is_pinned: false, is_locked: false, is_hidden: false, replies_count: 2, views: 97, last_reply_at: day(3) },
  ],
  'forum.stats': { topics: 3, posts: 8, new_topics: 1, new_posts: 3, views: 657 },
  'forum.topic.get': { id: 11, title: 'Яку оливу лити у Renault Logan 1.5 dCi після 200 тис. км?', section: 'olyvy', author_name: 'Сергій', created_at: day(1), body: 'Пробіг 210 тис., їсть трохи оливи. Лив 5W-30, чи варто перейти на 5W-40?', images: [], posts: [{ id: 1, author_name: 'Микола', body: 'У мене такий самий двигун, перейшов на 5W-40 — витрата зменшилась.', created_at: day(0) }], url: '/forum/olyvy/11' },
  'products.site_fields.get': { description: 'Синтетична моторна олива для сучасних двигунів.', specs: { 'Вʼязкість': '5W-30', 'Обʼєм': '4 л' }, hidden: false, seo_title: '', seo_description: '', photos: [] },
}
const catalogRows = [
  { kind: 'ours', id: P(1), sku: '15669A', name: 'Олива моторна Castrol EDGE 5W-30 LL 4л 15669A', brand: 'Castrol', barcode: '4008177077128', price: 215000, qty: 6, photo: null, category: 'Моторні оливи', supplier: null, hidden: false, linked: false, custom: false, last_supplier: 'Постачальник А', last_received: day(9) },
  { kind: 'ours', id: P(2), sku: 'W712/95', name: 'Фільтр масляний MANN W712/95', brand: 'MANN-FILTER', barcode: null, price: 37000, qty: 14, photo: null, category: 'Фільтри', supplier: null, hidden: false, linked: false, custom: false, last_supplier: 'Постачальник Б', last_received: day(2) },
  { kind: 'supplier', id: 'omega:1001', sku: 'OC 90', name: 'Фільтр масляний KNECHT OC 90 (аналог W712/95) для VW, Audi, Skoda, Seat 1.6–2.0', brand: 'KNECHT', barcode: '4009026001234', price: 28500, qty: 120, photo: null, category: 'Фільтри', supplier: 'Омега', hidden: false, linked: true, custom: false,
    stock: [{ warehouse: 'Київ 1', qty: 80, days: 3 }, { warehouse: 'Львів 2', qty: 25, days: null }, { warehouse: 'Харків 1', qty: 10, days: null }, { warehouse: 'Одеса 1', qty: 5, days: null }], days: 3 },
  { kind: 'supplier', id: 'gpl:2002', sku: 'GDB1330', name: 'Колодки гальмівні передні TRW GDB1330', brand: 'TRW', barcode: null, price: 124900, qty: 0, photo: null, category: 'Гальмівна система', supplier: 'GPL', hidden: true, linked: false, custom: true, stock: [], days: null },
  { kind: 'ours', id: P(4), sku: '64210', name: 'Лампа H7 12V 55W Osram 64210', brand: 'Osram', barcode: '4050300332175', price: 14000, qty: 31, photo: null, category: 'Автолампи', supplier: null, hidden: false, linked: false, custom: false },
  { kind: 'supplier', id: 'omega:1003', sku: 'WA6684', name: 'Фільтр повітряний WIX WA6684', brand: 'WIX', barcode: null, price: 27000, qty: 9, photo: null, category: 'Фільтри', supplier: 'Омега', hidden: false, linked: false, custom: false,
    stock: [{ warehouse: 'Київ 5', qty: 6, days: null }, { warehouse: 'Житомир 1', qty: 3, days: null }], days: null },
]
const admin = { enabled: true, settings: { show_prices: true, stock_mode: 'flag', only_in_stock: false, hidden_category_ids: [], price_change_pct: 0, accept_orders: true, min_order_kopecks: 0, title: 'Форсаж', phone: '099 000 00 00', address: 'м. Синельникове', working_hours: 'Пн–Сб 8:00–18:00', banner_text: '', about: '', delivery_text: '', payment_text: '' }, key_hint: '…a91f', key_created_at: day(5), updated_at: day(1) }
const fixtures = {
  G: gateway,
  TREE: { categories: [{ id: 'c1', parent_id: null, name: 'Оливи', ours: 5, supplier: 20 }, { id: 'c2', parent_id: 'c1', name: 'Моторні оливи', ours: 3, supplier: 10 }, { id: 'c4', parent_id: null, name: 'Фільтри', ours: 12, supplier: 340 }, { id: 'c5', parent_id: null, name: 'Гальмівна система', ours: 4, supplier: 96 }],
    none: { ours: 2, supplier: 7 }, suppliers: [{ id: '44444444-4444-4444-8444-444444444444', name: 'Омега' }, { id: '55555555-5555-4555-8555-555555555555', name: 'GPL' }] },
  CATALOG: { rows: catalogRows, total: 62937, ours_total: 5712, page: 1, pages: 1259 },
  OFFER: { key: 'omega:1001', supplier: 'Омега', number: 'OC 90', brand: 'KNECHT', name: catalogRows[2].name, custom_name: null, barcode: '4009026001234', custom_barcode: null, retail_price: 28500, custom_price: null, purchase_price: 19800, hidden: false, image_url: null, description: 'Фільтр масляний накручуваний. Висота 79 мм, різьба 3/4"-16 UNF.', category_name: 'Фільтри', total_qty: 120,
    stock: [{ warehouse: 'Дніпро', qty: 80, days_to_ship: 1, active: true }, { warehouse: 'Київ (центральний)', qty: 40, days_to_ship: 2, active: true }], product_id: P(2) },
  PROGRAM_CATEGORIES: [{ id: 'p1', parent_id: null, name: 'Фільтри' }, { id: 'p2', parent_id: null, name: 'Оливи' }, { id: 'p3', parent_id: 'p2', name: 'Трансмісійні оливи' }],
  ACCESS: { user_ids: ['s2'], users: [{ id: 's2', full_name: 'Менеджер Ельдар', role: 'manager' }, { id: 's3', full_name: 'Касир Олексій', role: 'cashier' }] },
  ADMIN: admin,
  TEXT_JOBS: [{ id: 'j1', scope: 'site_missing', overwrite: false, style_note: null, status: 'running', total: 5712, processed: 1340, written: 1298, review: 31, skipped: 9, failed: 2, cost_usd: 4.12, last_error: null, progress: 23, created_at: day(1), updated_at: day(0) }],
  TEXT_ITEMS: { items: [] },
  SORT: { enabled: true, waiting: 0, sorted: 62937, unsure: 412, with_category: 62937, total: 62937, cost_usd: 1.8, last_error: null },
  CONNECTIONS: [{ id: '44444444-4444-4444-8444-444444444444', provider: 'omega', name: 'Омега', key_hint: '…7c2e', enabled: true, syncing: false, sync_page: 0, last_full_sync_at: day(0), last_error: null, total_offers: 79722, offers: 79075, linked: 313, warehouses: [] },
    { id: '55555555-5555-4555-8555-555555555555', provider: 'gpl', name: 'GPL', key_hint: 'логін …01', enabled: true, syncing: true, sync_page: 412, last_full_sync_at: null, last_error: null, total_offers: 838544, offers: 32201, linked: 96, warehouses: [] }],
  PHOTO_AI: { keys: { serper: false, serper_hint: '', ai: true }, settings: { photos_per_product: 3, require_white: true, forbid_text: true, min_size: 600, night_only: false }, usage: { serper_today: 0, ai_today: 0, serper_month: 0, ai_month: 0, usd_month: 0 }, job: null, review: 0, unapplied: 0, applied: 0, compressor: true, can_edit_keys: true },
}
const modules = {
  '@/stores/authStore': `import{create}from'zustand';export const useAuthStore=create(()=>({loading:false,offlineMode:false,session:{user:{id:'u',user_metadata:{full_name:'Власник'},app_metadata:{role:'owner',tenant_id:'t'}}}}));`,
  '@/lib/auth': `export async function signOut(){}`,
  '@/lib/api': `const F=${JSON.stringify(fixtures)};
    const route=p=>p.includes('/site-admin/catalog/categories')?F.TREE:p.includes('/site-admin/catalog/offers/')?F.OFFER:p.includes('/site-admin/catalog')?F.CATALOG
      :p.includes('/text-jobs/')?F.TEXT_ITEMS:p.includes('/text-jobs')?F.TEXT_JOBS:p.includes('/category-sort')?F.SORT:p.includes('/site-admin/categories')?F.PROGRAM_CATEGORIES
      :p.includes('/site-admin/access')?F.ACCESS:p.includes('/site-admin/me')?{allowed:true}:p.includes('/site-admin/orders')?[]:p.includes('/supplier-api')?F.CONNECTIONS
      :p.includes('/photo-ai/status')?F.PHOTO_AI:p.includes('/site-admin')?F.ADMIN:p.includes('/categories')?F.PROGRAM_CATEGORIES:{};
    export const api={get:async p=>({data:route(p)}),post:async(p,b)=>({data:p.includes('/gateway')?(F.G[b.action]??null):route(p)}),put:async()=>({data:{}}),patch:async()=>({data:F.OFFER}),delete:async()=>({data:{}})};
    export const isWebReadOnlyRequest=()=>false;`,
  '@/lib/apiBaseUrl': `export const API_BASE_URL='https://example.test'`,
  '@/lib/desktopBridge': `export const isDesktopRuntime=()=>false;export const desktopBridge=()=>null;`,
  '@/features/inventory/pickingApi': `export const PICKING_STATUSES=[];export const inPickingQueue=()=>false;`,
  '@/components/ui/Toast': `export const toast={error(){},success(){},warning(){},info(){}};export function ToastContainer(){return null}`,
  '@/components/DataFreshness': `export function DataFreshness(){return null}`,
  '@/components/BuildBadge': `export function BuildBadge(){return null}`,
  '@/features/products/productApi': `export const productApi={search:async()=>({data:[]}),generateBarcode:async()=>({}),delete:async()=>({})}`,
  '@/features/products/BulkEditModal': `export function BulkEditModal(){return null}`,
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
    name: 'site-phone-shots-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:site-phone.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:site-phone.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        if (id === '\0' + key || normalized.endsWith('/src/' + key.slice(2) + '.ts') || normalized.endsWith('/src/' + key.slice(2) + '.tsx')) return source
      }
    },
    configureServer(vite) { vite.middlewares.use('/site-phone-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/site-phone-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:site-phone.tsx"></script></body></html>'))
    }) },
  }],
})

// Що не так із розкладкою на телефоні: сторінка їде вбік; елементи ширші за екран; кнопки й посилання, у які важко
// влучити пальцем (менші за 32 px заввишки чи завширшки; рекомендовано 44–48).
const measure = () => {
  const view = window.innerWidth
  const visible = node => { const r = node.getBoundingClientRect(); const s = getComputedStyle(node); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && r.bottom > 0 && r.top < window.innerHeight * 3 }
  const label = node => (node.getAttribute('aria-label') || node.innerText || node.getAttribute('title') || node.tagName).trim().replace(/\s+/g, ' ').slice(0, 40)
  const targets = [...document.querySelectorAll('#app-main-scroll button, #app-main-scroll a, #app-main-scroll select, #app-main-scroll input[type=checkbox], [role=dialog] button, [role=dialog] input[type=checkbox]')].filter(visible)
  const small = targets.map(node => { const r = node.getBoundingClientRect(); return { text: label(node), w: Math.round(r.width), h: Math.round(r.height) } }).filter(item => item.h < 32 || item.w < 32)
  const wide = [...document.querySelectorAll('#app-main-scroll *')].filter(visible).map(node => { const r = node.getBoundingClientRect(); return { tag: node.tagName.toLowerCase(), right: Math.round(r.right), text: label(node) } }).filter(item => item.right > view + 1).slice(0, 5)
  const main = document.getElementById('app-main-scroll')
  return { overflowX: Math.max(document.documentElement.scrollWidth - view, main ? main.scrollWidth - main.clientWidth : 0), wide, small: small.slice(0, 12), smallCount: small.length, targets: targets.length }
}

const report = {}
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await chromium.launch({ headless: true })
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('dialog', dialog => void dialog.dismiss())
    await page.goto(base + 'site-phone-test')
    await page.locator('[data-site-tab="orders"]').waitFor({ timeout: 30000 })
    let index = 0
    const shot = async name => {
      await page.waitForTimeout(450)
      index += 1
      const file = `${String(index).padStart(2, '0')}-${name}.png`
      await page.screenshot({ path: path.join(shots, file) })
      report[name] = { file, ...(await page.evaluate(measure)) }
    }
    const open = async (section, tab) => { await page.locator(`[data-site-section="${section}"]`).click(); await page.locator(`[data-site-tab="${tab}"]`).click() }
    const closeModal = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(250) }

    // ── Замовлення ──
    await open('sales', 'orders'); await page.locator('[data-site-orders] button').first().waitFor(); await shot('zamovlennya-spysok')
    await page.locator('[data-site-orders] button').first().click(); await page.locator('[data-site-order-card]').waitFor(); await shot('zamovlennya-kartka-verh')
    await page.locator('[data-site-order-card]').evaluate(node => node.scrollIntoView({ block: 'end' })); await shot('zamovlennya-kartka-knopky')
    await closeModal()
    await open('sales', 'reviews'); await shot('vidhuky')
    // ── Товари ──
    await open('goods', 'all'); await page.locator('[data-catalog-row]').first().waitFor(); await shot('tovary-spysok')
    await page.locator('[data-site-category-toggle]').click(); await shot('tovary-katehorii')
    await page.locator('[data-site-category-toggle]').click().catch(() => undefined)
    for (const box of await page.locator('[data-catalog-row] input[type=checkbox]').all()) await box.check()
    await page.locator('[data-site-bulk]').waitFor(); await page.locator('[data-site-bulk]').evaluate(node => node.scrollIntoView({ block: 'start' })); await shot('tovary-masovi-dii')
    await page.locator('[data-site-bulk] button', { hasText: 'Зняти вибір' }).click()
    await page.locator('[data-catalog-row="supplier"] button').first().click(); await page.locator('[data-offer-card]').waitFor(); await shot('tovar-postachalnyka-kartka')
    await closeModal()
    await page.locator('[data-catalog-row="ours"] button').first().click(); await page.locator('[data-site-own-card]').waitFor(); await shot('nash-tovar-kartka')
    await closeModal()
    // 05.12.2026 (пакет 168): усе про фото — одна сторінка з трьох блоків; розкритий — пошук в інтернеті.
    await open('goods', 'photos'); await page.locator('[data-site-photo-ai]').waitFor(); await shot('foto')
    await page.locator('[data-site-fold="photo-ai"] summary').click()
    await page.locator('[data-site-fold="photo-folder"] summary').click(); await page.locator('[data-site-fold="photo-found"] summary').click(); await shot('foto-z-papky')
    await open('goods', 'promos'); await shot('aktsii-spysok')
    await page.locator('[data-site-add="promos"]').click(); await page.locator('[data-site-editor="promos"]').waitFor(); await shot('aktsiya-forma')
    await closeModal()
    // ── Вітрина ──
    await open('showcase', 'home'); await page.locator('[data-site-home]').waitFor(); await shot('holovna-storinka')
    await open('showcase', 'categories'); await shot('menyu-katalohu')
    await page.locator('[data-site-add="categories"]').click(); await page.locator('[data-site-editor="categories"]').waitFor(); await shot('menyu-katalohu-forma')
    await closeModal()
    await open('showcase', 'banners'); await shot('banery')
    await open('showcase', 'pages'); await shot('storinky')
    // ── Просування ──
    await open('promo', 'seo'); await page.locator('[data-site-seo]').waitFor(); await shot('pomichnyk-verh')
    await page.locator('[data-site-seo-form]').evaluate(node => node.scrollIntoView({ block: 'end' })); await shot('pomichnyk-pole-vvodu')
    await open('promo', 'forum'); await page.locator('[data-site-forum-topics] button').first().waitFor(); await shot('forum-spysok')
    await page.locator('[data-site-forum-topics] button').first().click(); await page.locator('[data-site-forum-topic]').waitFor(); await shot('forum-tema')
    await closeModal()
    // ── Налаштування ──
    await open('setup', 'settings'); await page.locator('[data-site-settings]').waitFor(); await shot('nalashtuvannya-saitu')
    await open('setup', 'keys'); await page.locator('[data-site-keys]').waitFor(); await shot('klyuchi-i-dostup')
    report.__errors = errors
  } finally { await browser.close() }
} finally { await server.close() }
writeFileSync(path.join(shots, 'report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(Object.fromEntries(Object.entries(report).map(([name, value]) => [name, Array.isArray(value) ? value : { overflowX: value.overflowX, smallCount: value.smallCount, targets: value.targets }]))))
