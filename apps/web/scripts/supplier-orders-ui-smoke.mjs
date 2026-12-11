// 29.11.2026 (власник: «замовлення треба сортувати по постачальниках, щоб я знав, у кого що замовляти, і щоб зручно було
// відправляти замовлення»; план замовлень, пакет 7). Справжній екран «Замовити постачальникам» на вигаданих даних, без
// каси й мережі: групи за постачальниками, «за останнім приходом», вибір постачальника, кількість, лист, «Замовлено».
//   node apps/web/scripts/supplier-orders-ui-smoke.mjs [тека для знімків]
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
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null
if (shots) mkdirSync(shots, { recursive: true })

const lines = [
  { item_id: 'i1', order_id: 'o1', order_number: 41, name: 'Колодки гальмівні передні TRW', sku: 'GDB1330', qty: 1, supplier_id: 'omega', supplier_name: 'Омега', customer_name: 'Петро', customer_phone: '+380000000001', created_at: '2026-11-28T09:00:00Z', product_id: 'p1', last_supplier_id: null, last_supplier_name: null },
  { item_id: 'i2', order_id: 'o2', order_number: 42, name: 'Фільтр масляний MANN W712/75', sku: 'W712/75', qty: 2, supplier_id: null, supplier_name: null, customer_name: 'Іра', customer_phone: '+380000000002', created_at: '2026-11-28T10:00:00Z', product_id: 'p2', last_supplier_id: 'vitol', last_supplier_name: 'Vitol' },
  { item_id: 'i3', order_id: 'o2', order_number: 42, name: 'Щітка склоочисника 600 мм', sku: null, qty: 1, supplier_id: null, supplier_name: null, customer_name: 'Іра', customer_phone: '+380000000002', created_at: '2026-11-28T10:00:00Z', product_id: 'p3', last_supplier_id: null, last_supplier_name: null },
]
const restock = [
  { product_id: 'p2', sku: 'W712/75', name: 'Фільтр масляний MANN W712/75', qty_on_hand: 1, reorder_point: 0, sold_30: 4, sold_90: 9, purchase_price: 19000, suggest_qty: 3, supplier_id: 'vitol', supplier_name: 'Vitol', last_received_at: '2026-11-01T00:00:00Z' },
  { product_id: 'p4', sku: 'BKR6E', name: 'Свічка запалювання NGK BKR6E', qty_on_hand: 0, reorder_point: 0, sold_30: 8, sold_90: 20, purchase_price: 12000, suggest_qty: 8, supplier_id: 'vitol', supplier_name: 'Vitol', last_received_at: '2026-11-01T00:00:00Z' },
  { product_id: 'p5', sku: 'ELIT1', name: 'Ремінь генератора 6PK1200', qty_on_hand: 0, reorder_point: 0, sold_30: 2, sold_90: 5, purchase_price: 30000, suggest_qty: 2, supplier_id: 'elit', supplier_name: 'Еліт', last_received_at: '2026-11-01T00:00:00Z' },
]
const modules = {
  '@/stores/authStore': `import{create}from'zustand';export const useAuthStore=create(()=>({loading:false,offlineMode:false,session:{user:{id:'u',user_metadata:{full_name:'Менеджер'},app_metadata:{role:'manager',tenant_id:'t'}}}}));`,
  '@/lib/auth': `export async function signOut(){}`,
  '@/lib/api': `export const api={get:async()=>({data:[]}),post:async()=>({data:{}}),put:async()=>({data:{}}),patch:async()=>({data:{}}),delete:async()=>({data:{}})};export const isWebReadOnlyRequest=()=>false;`,
  '@/lib/apiBaseUrl': `export const API_BASE_URL='https://example.test'`,
  '@/lib/desktopBridge': `const L=${JSON.stringify(lines)};window.fixture={ordered:[]};export const isDesktopRuntime=()=>true;
    export const desktopBridge=()=>({orders:{supplierLines:async()=>structuredClone(L).filter(l=>!window.fixture.ordered.includes(l.item_id)),bulkOrdered:async ids=>{window.fixture.ordered.push(...ids);return{updated:ids.length}}}});`,
  '@/features/autoPurchase/purchaseApi': `export const purchaseApi={restockNeeds:async()=>({data:${JSON.stringify(restock)}})};`,
  '@/features/suppliers/supplierApi': `export const supplierApi={list:async()=>({data:[{id:'omega',name:'Омега'},{id:'vitol',name:'Vitol'},{id:'gpl',name:'GPL'}],pagination:{}})};`,
  '@/lib/printService': `export const PrintService={printHtml:html=>{window.fixture.printed=html}};`,
  '@/features/inventory/pickingApi': `export const PICKING_STATUSES=[];export const inPickingQueue=()=>false;`,
  '@/components/ui/Toast': `export const toast={error:m=>{window.fixture.error=m},success:m=>{window.fixture.success=m},warning(){},info(){}};export function ToastContainer(){return null}`,
  '@/components/DataFreshness': `export function DataFreshness(){return null}`,
  '@/components/BuildBadge': `export function BuildBadge(){return null}`,
}
const entry = `
import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';
import Page from'/src/features/orders/SupplierOrderPage.tsx';import'/src/index.css';
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/supplier-order']}><Page/></MemoryRouter>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', 'lucide-react', 'zustand'] },
  server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'supplier-orders-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:supplier-orders.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:supplier-orders.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        if (id === '\0' + key || normalized.endsWith('/src/' + key.slice(2) + '.ts') || normalized.endsWith('/src/' + key.slice(2) + '.tsx')) return source
      }
    },
    configureServer(vite) { vite.middlewares.use('/supplier-orders-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/supplier-orders-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:supplier-orders.tsx"></script></body></html>'))
    }) },
  }],
})

try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await chromium.launch({ headless: true })
  try {
    for (const [label, viewport] of [['pk', { width: 1280, height: 900 }], ['telefon', { width: 390, height: 844 }]]) {
      const page = await browser.newPage({ viewport })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('dialog', dialog => void dialog.accept())
      await page.route('**/*', r => new URL(r.request().url()).origin === new URL(base).origin ? r.continue() : r.abort())
      await page.goto(base + 'supplier-orders-test')
      await page.locator('[data-supplier-group]').first().waitFor({ timeout: 30000 })
        .catch(async error => { console.error('page errors:', errors, '\npage text:', (await page.locator('body').innerText()).slice(-900)); throw error })
      // Групи: за абеткою, «не вказано» — в кінці; фільтр без постачальника в позиції — до Vitol «за останнім приходом».
      assert.deepEqual(await page.locator('[data-supplier-group]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-supplier-group'))), ['omega', 'vitol', 'none'])
      // 05.12.2026 (пакет 170): постачальник лише з поповненням складу (Еліт) — згорнутий в один рядок.
      assert.equal(await page.locator('[data-supplier-group="elit"]').count(), 0)
      await page.locator('[data-supplier-stock-toggle]').click()
      await page.locator('[data-supplier-group="elit"]').waitFor()
      await page.locator('[data-supplier-stock-toggle]').click()
      const vitol = page.locator('[data-supplier-group="vitol"]')
      await vitol.locator('button[aria-expanded]').click()
      assert.equal(await vitol.locator('[data-supplier-row]').count(), 2)
      assert.match(await vitol.locator('[data-supplier-row]').first().innerText(), /клієнтам 2[\s\S]*на склад 3[\s\S]*за останнім приходом/)
      assert.equal(await vitol.getByLabel('Замовити: Фільтр масляний MANN W712/75').inputValue(), '5')
      if (shots) await page.screenshot({ path: path.join(shots, `${label}-1-vitol.png`), fullPage: true })
      // 11.12.2026: «Оновити» скидає введену кількість — поле показує те саме число, що піде в лист (було: у полі 9, у листі 5).
      await vitol.getByLabel('Замовити: Фільтр масляний MANN W712/75').fill('9')
      await page.getByRole('button', { name: 'Оновити' }).click()
      await page.waitForFunction(() => document.querySelector('input[aria-label="Замовити: Фільтр масляний MANN W712/75"]')?.value === '5')
      // Кількість 0 — рядок не йде в лист; друк — без цін і клієнтів.
      await vitol.getByLabel('Замовити: Свічка запалювання NGK BKR6E').fill('0')
      await vitol.locator('[data-supplier-more] summary').click()
      await vitol.getByRole('button', { name: 'Друк' }).click()
      const printed = await page.evaluate(() => window.fixture.printed)
      assert.match(printed, /W712\/75/)
      assert.doesNotMatch(printed, /BKR6E|Іра|19000|190/)
      // Без постачальника: вибрати — і рядок переходить до його списку.
      const none = page.locator('[data-supplier-group="none"]')
      await none.locator('button[aria-expanded]').click()
      await none.getByLabel('Постачальник: Щітка склоочисника 600 мм').selectOption('gpl')
      await page.locator('[data-supplier-group="gpl"]').waitFor()
      assert.equal(await page.locator('[data-supplier-group="none"]').count(), 0)
      if (shots) await page.screenshot({ path: path.join(shots, `${label}-2-vybir.png`), fullPage: true })
      // «Замовлено» — лише позиції клієнтів цього постачальника.
      await vitol.getByRole('button', { name: /Замовлено \(1\)/ }).click()
      await page.waitForFunction(() => window.fixture.ordered.length === 1)
      assert.deepEqual(await page.evaluate(() => window.fixture.ordered), ['i2'])
      if (label === 'telefon') {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        assert.ok(overflow <= 1, 'сторінка на телефоні їде вбік на ' + overflow + ' px')
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
} finally { await server.close() }
console.log('PASS: «Замовити постачальникам» — групи за постачальниками (кирилиця/латиниця за абеткою, «не вказано» в кінці), «за останнім приходом», клієнтам + на склад одним рядком, кількість 0 не йде в лист, друк без цін і клієнтів, вибір постачальника, «Замовлено» лише для позицій клієнтів; на ПК і телефоні. Каса й мережа не використовуються.')
