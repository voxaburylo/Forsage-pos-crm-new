// 11.12.2026 (слово власника: «якщо замовлення прийшло із сайту, я маю бачити, якого постачальника це товар, картка товару
// має бути доступна»; потім «роби ще тести»). Справжня вкладка «Сайт → Замовлення» з даними тієї форми, яку віддає шлюз
// сайту, і касою-заглушкою. Перевіряє картку замовлення сайту: назва відкриває картку товару; під назвою — залишок,
// у кого купували, у кого є зараз; закупку бачить лише той, кому дозволено; внутрішній код постачальникам не йде;
// стара каса й зниклий звʼязок не ламають картку. SUPPLY_SHOTS=<тека> — зберегти знімки. Жодних живих даних і мережі.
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
const shots = process.env.SUPPLY_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

const MAKER = '74bea2cd-26be-4e83-a8aa-000000000001', INTERNAL = '74bea2cd-26be-4e83-a8aa-000000000002', GONE = '74bea2cd-26be-4e83-a8aa-000000000003'
const order = { id: 21, created_at: '2026-12-09T12:14:49Z', status: 'new', customer_name: 'Покупець сайту', customer_phone: '+380 96 000 00 00', customer_email: null,
  delivery_method: 'Нова пошта', city: 'Дніпро', warehouse: '5', comment: null, total: 1240, tracking_number: null, manager_comment: null,
  items: [
    { product_id: 56432, program_product_id: MAKER, title: 'Фільтр масляний MANN W79s LOGAN з дуже довгою назвою для перевірки перенесення на телефоні', qty: 2, price: 365 },
    { product_id: 56555, program_product_id: INTERNAL, title: 'Ніж пластик/гума з висувним лезом', qty: 1, price: 110 },
    { product_id: 90001, program_product_id: null, title: 'Шина сайту 205/55 R16', qty: 4, price: 100 },
    { product_id: 90002, program_product_id: GONE, title: 'Товар, якого вже немає', qty: 1, price: 0 },
  ] }
const cards = {
  [MAKER]: { id: MAKER, name: 'Фільтр масляний MANN W79s LOGAN', sku: 'W79s', qty_on_hand: 7, retail_price: 36500, purchase_price: 27000 },
  [INTERNAL]: { id: INTERNAL, name: 'Ніж пластик/гума', sku: '77801', qty_on_hand: 10, retail_price: 11000, purchase_price: 7100 },
}
const boughtRows = [
  { product_id: MAKER, supplier_id: 's1', supplier_name: 'Автокомфорт', purchase_price: 27000, received_at: '2026-12-04T10:00:00Z' },
  { product_id: MAKER, supplier_id: 's2', supplier_name: 'Технікс', purchase_price: 26500, received_at: '2026-11-22T10:00:00Z' },
  { product_id: INTERNAL, supplier_id: 's3', supplier_name: 'Vitol', purchase_price: 7100, received_at: '2026-11-17T10:00:00Z' },
]
const offers = [
  { supplier: 'Омега', supplier_id: null, external_id: 'o1', number: 'W79s', brand: 'MANN', name: 'Фільтр', image_url: null, retail_price: 34000, purchase_price: 24000, total_qty: 5, product_id: null,
    stock: [{ warehouse: 'Київ 1', city: null, qty: 5, days_to_ship: 1 }] },
  { supplier: 'GPL', supplier_id: null, external_id: 'g1', number: 'W79s', brand: 'MANN', name: 'Фільтр', image_url: null, retail_price: 35000, purchase_price: 25000, total_qty: 0, product_id: null, stock: [] },
  { supplier: 'Автотехнікс', supplier_id: null, external_id: 'a1', number: 'W80s', brand: 'MANN', name: 'Інший фільтр', image_url: null, retail_price: 1000, purchase_price: 900, total_qty: 9, product_id: null,
    stock: [{ warehouse: 'Київ', city: null, qty: 9, days_to_ship: 1 }] },
]
// Режим сценарію — у рядку адреси: purchase=1 (бачить закупку), old=1 (стара каса без нової дії), down=1 (постачальники не відповідають).
const modules = {
  '@/stores/authStore': `import{create}from'zustand';export const useAuthStore=create(()=>({loading:false,offlineMode:false,session:{user:{id:'u',user_metadata:{full_name:'Тест'},app_metadata:{role:'owner',tenant_id:'t'}}}}));`,
  '@/lib/staffRights': `export function useStaffRights(){return{purchase_prices:new URLSearchParams(location.search).get('purchase')==='1'}}`,
  '@/lib/api': `const MODE=new URLSearchParams(location.search);window.__calls={search:[],bought:[],cards:[]};
    export const api={get:async(p)=>{if(p.includes('/supplier-offers/search')){const q=decodeURIComponent(p.split('q=')[1]);window.__calls.search.push(q);if(MODE.get('down')==='1')throw new Error('offline');return{data:${JSON.stringify(offers)}}}return{data:{}}},
      post:async(_p,b)=>({data:b&&b.action==='orders.list'?[${JSON.stringify(order)}]:null}),put:async()=>({data:{}}),delete:async()=>({data:{}})};
    export const isWebReadOnlyRequest=()=>false;`,
  '@/lib/desktopBridge': `const MODE=new URLSearchParams(location.search);
    const purchases=MODE.get('old')==='1'?{}:{productSuppliers:async(ids)=>{window.__calls.bought.push(ids);return ${JSON.stringify(boughtRows)}.filter(r=>ids.includes(r.product_id))}};
    export const isDesktopRuntime=()=>false;export const desktopBridge=()=>({purchases,catalog:{}});`,
  '@/features/products/productApi': `const CARDS=${JSON.stringify(cards)};
    export const productApi={get:async(id)=>{window.__calls.cards.push(id);if(!CARDS[id])throw new Error('Товар не знайдено');return{data:CARDS[id]}}};`,
  '@/components/ui/Toast': `export const toast={error(){},success(){},warning(){},info(){}};export function ToastContainer(){return null}`,
}
const entry = `
import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useParams}from'react-router-dom';
import{SiteOrdersTab}from'/src/features/site/SiteOrdersTab.tsx';import'/src/index.css';
function Card(){const{id}=useParams();return <div data-product-page={id}>Картка товару {id}</div>}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/site']}><Routes>
  <Route path="/site" element={<div className="p-2"><SiteOrdersTab/></div>}/><Route path="/products/:id" element={<Card/>}/></Routes></MemoryRouter>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', 'lucide-react', 'zustand'] },
  server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'site-order-supply-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:site-order-supply.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:site-order-supply.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        if (id === '\0' + key || normalized.endsWith('/src/' + key.slice(2) + '.ts') || normalized.endsWith('/src/' + key.slice(2) + '.tsx')) return source
      }
    },
    configureServer(vite) { vite.middlewares.use('/site-order-supply-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/site-order-supply-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:site-order-supply.tsx"></script></body></html>'))
    }) },
  }],
})
const CASES = [
  { name: 'pc-owner', width: 1366, height: 768, query: '?purchase=1', purchase: true },
  { name: 'phone-cashier', width: 375, height: 667, query: '', purchase: false, phone: true },
  { name: 'pc-old-till-no-link', width: 1366, height: 768, query: '?purchase=1&old=1&down=1', purchase: true, old: true, down: true },
]
const results = []
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await chromium.launch({ headless: true })
  try {
    for (const item of CASES) {
      const context = await browser.newContext({ viewport: { width: item.width, height: item.height }, hasTouch: !!item.phone, isMobile: !!item.phone })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(base + 'site-order-supply-test' + item.query)
      const label = item.name
      await page.locator('[data-site-orders] button').first().click({ timeout: process.env.CI ? 30000 : 15000 })
      const card = page.locator('[data-site-order-card]')
      await card.waitFor()
      const part = (id, key) => card.locator(`[data-site-order-item="${id}"] [data-product-supply-part="${key}"]`)
      // Чекаємо відповіді каси й постачальників: останній рядок, який має зʼявитись у цьому сценарії.
      await part(MAKER, 'now').waitFor()

      // 1. Назва відкриває картку товару; товар не з програми — без посилання, з позначкою.
      const links = await card.locator('[data-site-order-product-link]').evaluateAll(nodes => nodes.map(node => node.getAttribute('href')))
      assert.deepEqual(links, [`/products/${MAKER}`, `/products/${INTERNAL}`, `/products/${GONE}`], `${label}: посилання на картки`)
      assert.match(await card.locator('li', { hasText: 'Шина сайту' }).innerText(), /не з програми/, `${label}: позначка «не з програми»`)
      assert.equal(await card.locator('li', { hasText: 'Шина сайту' }).locator('a, [data-product-supply]').count(), 0, `${label}: товар не з програми без посилання`)

      // 2. Артикул і залишок із картки каси.
      const maker = await card.locator(`[data-site-order-item="${MAKER}"]`).innerText()
      assert.match(maker, /W79s/, `${label}: артикул картки`)
      assert.match(await part(MAKER, 'stock').innerText(), /На складі:\s*7 шт/, `${label}: залишок`)

      // 3. У кого купували: з бази каси одним запитом на всі товари; стара каса — рядка просто немає.
      const calls = await page.evaluate(() => window.__calls)
      if (item.old) {
        assert.equal(await card.locator('[data-product-supply-part="bought"]').count(), 0, `${label}: «купували» без нової дії каси`)
        assert.deepEqual(calls.bought, [], `${label}: стару касу не питаємо`)
      } else {
        assert.match(await part(MAKER, 'bought').innerText(), /Купували:\s*Автокомфорт 04\.12\.2026.*Технікс 22\.11\.2026/s, `${label}: у кого купували`)
        assert.match(await part(INTERNAL, 'bought').innerText(), /Vitol 17\.11\.2026/, `${label}: у кого купували (другий товар)`)
        assert.match(await part(GONE, 'bought').innerText(), /накладних на цей товар немає/, `${label}: накладних немає`)
        assert.deepEqual(calls.bought, [[MAKER, INTERNAL, GONE]], `${label}: один запит «купували» на всі товари`)
      }

      // 4. У кого є зараз: лише той самий номер із залишком; за внутрішнім кодом постачальників не питаємо.
      assert.deepEqual(calls.search, ['W79s'], `${label}: постачальників питаємо лише за артикулом виробника`)
      if (item.down) assert.match(await part(MAKER, 'now').innerText(), /немає звʼязку — не перевірено/, `${label}: немає звʼязку`)
      else {
        const now = await part(MAKER, 'now').innerText()
        assert.match(now, /У постачальників зараз:\s*Омега 5 шт/, `${label}: у кого є зараз`)
        assert.doesNotMatch(now, /GPL|Автотехнікс/, `${label}: без залишку й чужий номер не показуємо`)
      }
      assert.equal(await part(INTERNAL, 'now').count(), 0, `${label}: внутрішній код — без «у постачальників»`)

      // 5. Картки вже немає — кажемо прямо, сторінка не падає.
      assert.match(await part(GONE, 'gone').innerText(), /товару вже немає в базі/, `${label}: зникла картка`)

      // 6. Закупку бачить лише той, кому дозволено.
      const all = await card.innerText()
      if (item.purchase) { if (!item.old) assert.match(all, /закупка 270,00/, `${label}: закупка з правом`) }
      else assert.doesNotMatch(all, /закупка/i, `${label}: закупка без права`)

      // 7. Нічого не їде вбік: назва переноситься, кількість і ціна лишаються в межах картки.
      const fit = await page.evaluate(() => {
        const box = document.querySelector('[data-site-order-card]').getBoundingClientRect()
        const wide = [...document.querySelectorAll('[data-site-order-card] li, [data-site-order-card] li *')].filter(node => { const r = node.getBoundingClientRect(); return r.right > box.right + 1 || r.left < box.left - 1 })
        return { doc: document.documentElement.scrollWidth, view: window.innerWidth, wide: wide.length }
      })
      assert.ok(fit.doc <= fit.view && fit.wide === 0, `${label}: позиції виходять за картку (${JSON.stringify(fit)})`)
      if (shots) await page.screenshot({ path: path.join(shots, `site-order-${item.name}.png`) })

      // 8. Натискання на назву відкриває картку саме цього товару.
      await card.locator('[data-site-order-product-link]').first().click()
      await page.locator(`[data-product-page="${MAKER}"]`).waitFor()
      assert.deepEqual(errors, [], label)
      results.push(label)
      await context.close()
    }
  } finally { await browser.close() }
  console.log(JSON.stringify({ passed: true, checked: results.length, cases: results }))
} finally { await server.close() }
