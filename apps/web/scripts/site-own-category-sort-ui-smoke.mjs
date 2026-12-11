// 11.12.2026, слово власника: «у Сайті ШІ-помічник має вміти теж розкладати по категоріях, тільки гібридно, для економії
// токенів: ті товари, які й так зрозуміло що це, наприклад шини чи АКБ, — автосортування, а ті, що незрозуміло, — ШІ».
// Справжня вкладка «ШІ-помічник» розділу «Сайт» зі штучними відповідями сервера й каси, на телефоні й ПК. Перевіряє:
// є готове завдання «Наші товари по категоріях»; відповідь показує картку з підсумком по категоріях (а не тисячі рядків);
// «Підтвердити (N)» бере перелік із сервера в цю мить і віддає касі лише категорію; після запису — підсумок словами;
// без звʼязку з головним ПК нічого не запитується й не записується. Жодних живих даних, мережі й ШІ.
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { chromium } = await import('playwright')
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const shot = process.argv.find(arg => arg.startsWith('--screenshot='))?.slice('--screenshot='.length)

const categories = [{ id: 'c-filters', name: 'Фільтри', sort_order: 1 }, { id: 'c-akb', name: 'АКБ', sort_order: 2 }, { id: 'c-tires', name: 'Шини', sort_order: 3 }, { id: 'c-cooling', name: 'Система охолодження', sort_order: 4 }]
const items = [
  { product_id: 'p1', category_id: 'c-filters' }, { product_id: 'p2', category_id: 'c-filters' }, { product_id: 'p3', category_id: 'c-akb' },
  { product_id: 'p4', category_id: 'c-tires' }, { product_id: 'p5', category_id: 'c-cooling' },
]
const summary = {
  total: 9, placed: 5, by_program: 4, by_ai: 1, unsure: 3, waiting_kinds: 1, waiting_products: 1, asked_kinds: 3, needs_new: 2, new_names: [{ name: 'Аксесуари', count: 2 }],
  groups: [
    { category_id: 'c-filters', category: 'Фільтри', count: 2, samples: ['Фільтр масляний MANN W79 LOGAN дуже довга назва товару для перевірки обрізання рядка на телефоні', 'Фільтр повітряний KNECHT LX 1000'] },
    { category_id: 'c-akb', category: 'АКБ', count: 1, samples: ['АКБ EXTREME PREMIUM (EXT600) ПРАВ [+] 12V'] },
    { category_id: 'c-tires', category: 'Шини', count: 1, samples: ['Шина 205/55R16 91V ROSAVA s'] },
    { category_id: 'c-cooling', category: 'Система охолодження', count: 1, samples: ['Радиатор отопителя алюминиевый Ланос'] },
  ],
}
const action = { id: 'seo_own_1', kind: 'own_category_sort', title: 'Категорії для наших товарів: 5', summary, more_groups: 0 }
const reply = 'Товарів без категорії 9. Чотири розклав без ШІ, один — за рішенням ШІ. Три лишаються без категорії, для двох із них підхожої категорії немає.'
const modules = {
  '@/lib/api': `window.calls=[];export const api={
    get:async(url)=>{window.calls.push(['GET',url]);if(url.endsWith('/own-category-sort'))return{data:{items:${JSON.stringify(items)},summary:${JSON.stringify(summary)}}};return{data:null}},
    post:async(url,body)=>{window.calls.push(['POST',url,body]);return{data:{reply:${JSON.stringify(reply)},actions:[${JSON.stringify(action)}]}}}}`,
  '@/lib/desktopBridge': `window.till=[];const catalog={
    agentFingerprints:async ids=>{window.till.push(['fingerprints',ids]);return ids.map(id=>({product_id:id,fingerprint:'f-'+id,name:'Товар '+id,category_id:null}))},
    agentApply:async input=>{window.till.push(['apply',input]);return{updated:input.items.length,skipped:[],backupPath:'backup.db'}}};
    export function desktopBridge(){return new URLSearchParams(location.search).has('nobridge')?null:{catalog}}`,
  '@/features/admin/adminApi': `export const adminApi={listCategories:async()=>({data:${JSON.stringify(categories)}})}`,
  '@/features/products/productApi': `export function requestDesktopSync(){window.synced=(window.synced||0)+1}`,
  '@/features/site/SiteTextJobPanel': `export function SiteTextJobPanel(){return null}`,
  '@/features/site/SiteSimpleTabs': `export const SITE_SETTING_FIELDS=[]`,
  '@/components/ui/Toast': `window.toasts=[];export const toast={error(text){window.toasts.push(['error',text])},success(text){window.toasts.push(['success',text])},warning(text){window.toasts.push(['warning',text])}};export function ToastContainer(){return null}`,
}
const entry = `
import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import'/src/index.css';
import{SiteSeoAssistantTab}from'/src/features/site/SiteSeoAssistantTab.tsx';
createRoot(document.getElementById('root')).render(<MemoryRouter><div className="p-3"><SiteSeoAssistantTab/></div></MemoryRouter>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'site-own-sort-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:site-own-sort.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:site-own-sort.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        if (id === '\0' + key || normalized.endsWith('/src/' + key.slice(2) + '.ts') || normalized.endsWith('/src/' + key.slice(2) + '.tsx'))
          return transformWithEsbuild(source, 'mock.tsx', { loader: 'tsx', jsx: 'automatic' }).then(result => result.code)
      }
    },
    configureServer(vite) { vite.middlewares.use('/site-own-sort-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/site-own-sort-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:site-own-sort.tsx"></script></body></html>'))
    }) },
  }],
})
const results = []
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await chromium.launch({ headless: true })
  try {
    for (const size of [{ name: 'iphone', width: 390, height: 844 }, { name: 'pc', width: 1366, height: 768 }]) {
      const label = size.name
      // Свій контекст на кожен розмір: розмова живе в памʼяті браузера й не має перейти з одного прогону в інший.
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height } })
      const page = await context.newPage()
      const errors = []; page.on('pageerror', error => errors.push(String(error)))
      await page.goto(base + 'site-own-sort-test')
      const quick = page.locator('[data-site-seo-quick] button', { hasText: 'Наші товари по категоріях' })
      await quick.waitFor({ timeout: 20_000 }).catch(error => { throw new Error(label + ': ' + errors.join(' | '), { cause: error }) })
      await quick.click()
      const card = page.locator('[data-site-seo-action="own_category_sort"]')
      await card.waitFor()
      const asked = await page.evaluate(() => window.calls.find(call => call[0] === 'POST'))
      assert.ok(asked[1].endsWith('/site-admin/seo-chat'), label + ': запит пішов помічникові «Сайту»')
      assert.ok(asked[2].message.includes('наші товари без категорії'), label + ': у запиті — наші товари без категорії')
      // Картка — підсумок: рядок на категорію, а не на товар.
      assert.equal(await card.locator('[data-site-own-sort-group]').count(), 4, label + ': чотири категорії')
      const text = await card.innerText()
      for (const part of ['Категорії для наших товарів: 5', 'Товарів без категорії 9: без ШІ — 4, за рішенням ШІ — 1, лишаються без категорії — 3, ще чекають ШІ — 1.',
        'Фільтри', 'АКБ EXTREME PREMIUM', 'Немає підхожої категорії для 2 товарів: ШІ назвав би її «Аксесуари» (2).', 'Змінюється лише категорія', 'Підтвердити (5)', 'Відхилити'])
        assert.ok(text.includes(part), `${label}: у картці немає «${part}»`)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: сторінка їде вбік`)
      const box = await card.boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= size.width + 1, `${label}: картка виходить за екран`)
      if (shot) await card.screenshot({ path: `${shot}-${label}-card.png` })
      // До підтвердження каса не чула нічого.
      assert.deepEqual(await page.evaluate(() => window.till), [], label + ': до підтвердження каса не зачеплена')
      // Галочка біля кожної категорії: зняли «Систему охолодження» — її товар не записується, число на кнопці менше.
      assert.equal(await card.locator('[data-site-own-sort-group] input[type=checkbox]:checked').count(), 4, label + ': усі категорії відмічені')
      const tick = card.getByLabel('Записати категорію «Система охолодження», товарів: 1')
      const tickBox = await tick.locator('xpath=ancestor::label').boundingBox()
      assert.ok(tickBox.height >= 44, `${label}: рядок із галочкою під палець (${tickBox.height} px)`)
      await tick.uncheck()
      await card.getByText('Підтвердити (4)').waitFor()
      assert.equal(await card.locator('[data-site-own-sort-group="off"]').count(), 1, label + ': знята категорія позначена')
      if (shot) await card.screenshot({ path: `${shot}-${label}-unticked.png` })
      await card.locator('[data-site-seo-confirm]').click()
      await page.waitForFunction(() => window.till.some(call => call[0] === 'apply'))
      const state = await page.evaluate(() => ({ calls: window.calls, till: window.till, synced: window.synced ?? 0, toasts: window.toasts }))
      assert.ok(state.calls.some(call => call[0] === 'GET' && call[1].endsWith('/site-admin/own-category-sort')), label + ': перелік узято із сервера в мить підтвердження')
      const sent = state.till.find(call => call[0] === 'apply')[1]
      assert.equal(sent.items.length, 4, label)
      assert.deepEqual(sent.items[0], { product_id: 'p1', fingerprint: 'f-p1', changes: { category_id: 'c-filters' } }, label + ': касі йде лише категорія')
      assert.ok(sent.items.every(item => Object.keys(item.changes).join() === 'category_id'), label + ': жодної іншої зміни картки')
      assert.ok(sent.items.every(item => item.changes.category_id !== 'c-cooling'), label + ': знята категорія не записана')
      assert.match(sent.operation_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, label + ': номер операції')
      await card.getByText('категорію поставлено 4 товарам').waitFor()
      assert.equal(await card.locator('[data-site-own-sort-group] input[type=checkbox]:not(:disabled)').count(), 0, label + ': після запису галочки не змінюються')
      assert.equal(await card.locator('[data-site-seo-confirm]').count(), 0, label + ': після запису кнопки немає')
      assert.equal(state.synced, 1, label + ': каса отримала сигнал віддати зміни')
      if (shot) await card.screenshot({ path: `${shot}-${label}-done.png` })
      await context.close()

      // Головний ПК не на звʼязку: нічого не питаємо й не пишемо, власник бачить причину словами.
      const offline = await browser.newContext({ viewport: { width: size.width, height: size.height } })
      const lost = await offline.newPage()
      await lost.goto(base + 'site-own-sort-test?nobridge=1')
      await lost.locator('[data-site-seo-quick] button', { hasText: 'Наші товари по категоріях' }).click()
      await lost.locator('[data-site-seo-action="own_category_sort"] [data-site-seo-confirm]').click()
      await lost.waitForFunction(() => window.toasts.length > 0)
      const refused = await lost.evaluate(() => ({ toasts: window.toasts, calls: window.calls, till: window.till }))
      assert.equal(refused.toasts[0][0], 'error', label)
      assert.ok(refused.toasts[0][1].includes('лише через головний ПК каси'), `${label}: причина словами, а було «${refused.toasts[0][1]}»`)
      assert.ok(!refused.calls.some(call => call[0] === 'GET' && call[1].endsWith('/own-category-sort')), label + ': без каси перелік не запитується')
      assert.deepEqual(refused.till, [], label + ': без каси нічого не записано')
      assert.equal(await lost.locator('[data-site-seo-action="own_category_sort"] [data-site-seo-confirm]').count(), 1, label + ': кнопка лишилась — можна повторити')
      await offline.close()
      results.push(`${label}: OK (картка ${Math.round(box.width)}×${Math.round(box.height)} px)`)
    }
  } finally { await browser.close() }
  console.log(results.join('\n'))
  console.log('PASS site own category sort: one summary card, the till gets only the category after confirm, nothing without the main PC')
} finally { await server.close() }
