// 30.11.2026 (власник: «в сайті є ключ Serper, але немає меню для роботи з фотографіями… показуються галереєю, усі вже
// вибрані галочкою; яка не подобається — знімаю; в кінці „Зберегти“; зверху вибираю категорію або всі, 100, 500, 1000»).
// Справжня вкладка «Сайт → Фото ШІ» на вигаданих даних, без мережі й без платних запитів:
//  - лічильники; запуск за категорією й кількістю лише після підтвердження з найбільшою можливою сумою;
//  - галерея: усе відмічено; зняли одне фото й один товар цілком → «Зберегти все» шле рівно ці рішення;
//  - ручний пошук товару відкриває вікно пошуку фото; на телефоні сторінка не їде вбік.
//   node apps/web/scripts/site-photo-ai-ui-smoke.mjs [тека для знімків]
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null
if (shots) mkdirSync(shots, { recursive: true })

const pic = color => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="${color}"/></svg>`)
const photo = (id, color) => ({ id, url: pic(color), thumb_url: pic(color), source_page: null })
const REVIEW = [
  { product_id: 'p1', name: 'Фільтр оливний MANN W79', photos: [photo('p1a', '#f59e0b'), photo('p1b', '#fbbf24')] },
  { product_id: 'p2', name: 'Свічка запалювання NGK BKR6E довга назва для перевірки вузького екрана', photos: [photo('p2a', '#60a5fa'), photo('p2b', '#3b82f6')] },
  { product_id: 'p3', name: 'Колодки гальмівні передні', photos: [photo('p3a', '#f87171')] },
]
const STATUS = { keys: { serper: true, serper_hint: '…abcd', ai: true }, settings: { photos_per_product: 2, require_white: true, forbid_text: true, min_size: 600, night_only: false },
  usage: { serper_today: 3, ai_today: 9, serper_month: 40, ai_month: 150, usd_month: 0.6 }, job: null, review: 3, unapplied: 4, applied: 27, can_edit_keys: true }

const modules = {
  '@/lib/api': `const STATUS=${JSON.stringify(STATUS)};const REVIEW=${JSON.stringify(REVIEW)};
    export const api={get:async p=>{window.fx.reads.push(p);if(p.includes('/photo-ai/status'))return{data:{...STATUS,job:window.fx.job,review:window.fx.decided?0:3}};
        if(p.includes('/photo-ai/review'))return{data:{products:window.fx.decided?[]:REVIEW,waiting:3}};throw Error('Unexpected read '+p)},
      post:async(p,body)=>{window.fx.posts.push([p,body]);if(p.endsWith('/jobs')){window.fx.job={id:'j1',mode:body.mode,status:'running',stop_reason:null,stop_text:null,total:body.products.length,done:0,found:0,serper_calls:0,ai_calls:0,ai_usd:0,waiting_until:null,created_at:'2026-11-30T20:00:00Z',finished_at:null};return{data:{job:window.fx.job,skipped:0}}}
        if(p.endsWith('/decide')){if(body.product_id==='p3')window.fx.decided=true;return{data:{approved:body.approve.length,rejected:0}}}
        if(p.endsWith('/settings'))return{data:body};throw Error('Unexpected write '+p)}};`,
  '@/components/TillOnly': `export const useMainPcLink=()=>({state:'online',ready:true});`,
  '@/lib/desktopBridge': `export const isDesktopRuntime=()=>false;export const desktopBridge=()=>null;`,
  '@/features/photoAi/photoAiApply': `export const canCollectBatch=()=>true;export const hasTillCatalog=()=>false;export const runApplyApproved=async()=>null;
    export const collectTillBatch=async(want,category)=>{window.fx.collected.push([want,category??null]);return Array.from({length:Math.min(want,7)},(_,i)=>({id:'00000000-0000-4000-8000-00000000000'+i,name:'Товар '+i,sku:null,brand:null}))};`,
  '@/features/admin/adminApi': `export const adminApi={listCategories:async()=>({data:[{id:'c2',name:'Фільтри',sort_order:2},{id:'c1',name:'Автохімія',sort_order:1}]})};`,
  '@/features/products/productApi': `export const productApi={search:async q=>{window.fx.searches.push(q);return{data:[{id:'p9',name:'Лампа H7 Osram',sku:'64210',photo_url:null},{id:'p8',name:'Лампа H7 Philips',sku:'12972',photo_url:'https://x/y.webp'}]}}};`,
  '@/features/photoAi/PhotoAiCardModal': `import React from 'react';export function PhotoAiCardModal({product,hasPhoto,onClose}){return <div role="dialog" data-manual-modal>{product.name}|{String(hasPhoto)}<button onClick={onClose}>x</button></div>}`,
  '@/components/ui/Toast': `export const toast=Object.assign(m=>window.fx.messages.push(m),{error:m=>window.fx.errors.push(m),warning:m=>window.fx.messages.push(m),success:m=>window.fx.messages.push(m)});export function ToastContainer(){return null}`,
}
const entry = `
import React from 'react';import{createRoot}from'react-dom/client';import'/src/index.css';
window.fx={reads:[],posts:[],collected:[],searches:[],messages:[],errors:[],job:null,decided:false};
const{SitePhotoAiTab}=await import('/src/features/site/SitePhotoAiTab.tsx');
createRoot(document.getElementById('root')).render(<div className="p-3"><SitePhotoAiTab/></div>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'] },
  server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'site-photo-ai-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:site-photo-ai.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:site-photo-ai.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        const file = '/src/' + key.slice(2)
        if (id === '\0' + key || normalized.endsWith(file + '.ts') || normalized.endsWith(file + '.tsx')) return transformWithEsbuild(source, 'mock.tsx', { loader: 'tsx', jsx: 'automatic' })
      }
    },
    configureServer(vite) { vite.middlewares.use('/site-photo-ai-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/site-photo-ai-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:site-photo-ai.tsx"></script></body></html>'))
    }) },
  }],
})

const cases = []
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await chromium.launch({ headless: true })
  try {
    for (const view of [{ name: 'pc', width: 1366, height: 900, phone: false }, { name: 'phone', width: 390, height: 844, phone: true }]) {
      const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.phone ? 2 : 1, hasTouch: view.phone, isMobile: view.phone })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      const blocked = []
      await page.route('**/*', route => { const url = route.request().url(); return url.startsWith('data:') || new URL(url).origin === new URL(base).origin ? route.continue() : (blocked.push(url), route.abort()) })
      await page.goto(base + 'site-photo-ai-test')
      const tab = page.locator('[data-site-photo-ai]')
      await tab.locator('[data-photo-ai-product]').first().waitFor({ timeout: 30000 })
      const fx = () => page.evaluate(() => window.fx)

      // Лічильники.
      // 01.12.2026 (власник: «у вебі купа всього написано, нічого не зрозуміло, і пошук не працює»): веб без програми на ПК
      // теж має кнопку «Почати» (через головний ПК); на екрані три кроки, підсумки — одним рядком унизу.
      assert.equal(await tab.locator('[data-photo-ai-start]').isEnabled(), true, view.name + ': у вебі можна почати')
      assert.match(await tab.innerText(), /1\. Знайти фото[\s\S]*2\. Перегляньте знайдене \(3\)[\s\S]*3\. Зберегти все \(3\)/, view.name + ': три кроки')
      assert.equal(await tab.locator('[data-photo-ai-hint]').count(), 0, view.name + ': без попереджень, коли все готово')
      assert.match((await tab.locator('[data-photo-ai-counters]').innerText()).replace(/\s+/g, ' '), /Поставлено в картки: 27 · чекають картки: 4 · витрачено за 30 днів ≈ \$0\.60/, view.name + ': підсумки')
      // Галерея: три товари, усі пʼять фото відмічені; кнопка рахує товари з фото.
      assert.equal(await tab.locator('[data-photo-ai-product]').count(), 3)
      assert.equal(await tab.locator('[data-photo-ai-gallery] input[type=checkbox]:checked').count(), 5, view.name + ': усі фото вже відмічені')
      assert.equal(await tab.locator('[data-photo-ai-save-all]').innerText(), '3. Зберегти все (3)')
      if (shots) await page.screenshot({ path: path.join(shots, `site-photo-ai-${view.name}.png`), fullPage: true })

      // Запуск: категорія й кількість; платний пошук — лише після підтвердження з найбільшою сумою.
      await tab.locator('[data-photo-ai-category]').selectOption({ label: 'Фільтри' })
      // 03.12.2026: кількість товарів і фото на товар — ручним введенням; поле фото бере збережене (2).
      assert.equal(await tab.locator('[data-photo-ai-per-product]').inputValue(), '2', view.name + ': фото на товар — зі збережених налаштувань')
      await tab.locator('[data-photo-ai-size]').fill('500')
      await tab.locator('[data-photo-ai-per-product]').fill('4')
      await tab.locator('[data-photo-ai-start]').click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor({ timeout: 10000 })
      assert.match(await dialog.innerText(), /До 500 товарів, до 4 фото на товар[\s\S]*500 запитів Serper[\s\S]*3000 перевірок[\s\S]*\$12\.00/, view.name + ': видно найбільшу можливу суму')
      assert.deepEqual((await fx()).collected, [], view.name + ': до підтвердження нічого не запущено')
      await dialog.getByRole('button', { name: 'Так, почати' }).click()
      await page.waitForFunction(() => window.fx.posts.some(([path]) => path.endsWith('/jobs')))
      const state = await fx()
      assert.deepEqual(state.collected, [[500, 'c2']], view.name + ': товари зібрано з вибраної категорії')
      // Нове «фото на товар» збережено в налаштуваннях ДО запуску пошуку.
      const settingsAt = state.posts.findIndex(([path]) => path.endsWith('/settings')), jobsAt = state.posts.findIndex(([path]) => path.endsWith('/jobs'))
      assert.ok(settingsAt >= 0 && settingsAt < jobsAt, view.name + ': налаштування збережено перед запуском')
      assert.equal(state.posts[settingsAt][1].photos_per_product, 4)
      const startBody = state.posts.find(([path]) => path.endsWith('/jobs'))[1]
      assert.equal(startBody.mode, 'review'); assert.equal(startBody.products.length, 7)
      await page.waitForFunction(() => document.querySelector('[data-photo-ai-launch]')?.textContent?.includes('Шукаю: готово 0 з 7'))
      assert.equal(await tab.getByRole('button', { name: 'Зупинити' }).isVisible(), true)

      // Зняли одне фото в другого товару й усі фото третього (дотик до назви) → «Зберегти все (2)».
      await tab.locator('[data-photo-ai-product="p2"] input[type=checkbox]').first().uncheck()
      await tab.locator('[data-photo-ai-product="p3"] button').click()
      assert.equal(await tab.locator('[data-photo-ai-save-all]').innerText(), '3. Зберегти все (2)')
      await tab.locator('[data-photo-ai-save-all]').click()
      await page.waitForFunction(() => window.fx.posts.filter(([path]) => path.endsWith('/decide')).length === 3)
      assert.deepEqual((await fx()).posts.filter(([path]) => path.endsWith('/decide')).map(([, body]) => [body.product_id, body.approve]),
        [['p1', ['p1a', 'p1b']], ['p2', ['p2b']], ['p3', []]], view.name + ': рівно ті рішення, що на екрані')
      await page.waitForFunction(() => document.querySelectorAll('[data-photo-ai-product]').length === 0)

      // Ручний пошук одного товару.
      await tab.getByRole('button', { name: /Знайти фото для одного товару/ }).click()
      await tab.locator('[data-photo-ai-manual] input').fill('лампа h7')
      await tab.getByRole('button', { name: 'Знайти товар' }).click()
      await tab.getByRole('button', { name: 'Шукати фото' }).first().waitFor({ timeout: 10000 })
      assert.match(await tab.locator('[data-photo-ai-manual]').innerText(), /Лампа H7 Philips[\s\S]*фото є/)
      await tab.getByRole('button', { name: 'Шукати фото' }).nth(1).click()
      assert.equal(await page.locator('[data-manual-modal]').innerText().then(text => text.startsWith('Лампа H7 Philips|true')), true, view.name + ': вікно пошуку для вибраного товару')

      if (view.phone) {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        assert.ok(overflow <= 0, 'телефон: сторінка не їде вбік (' + overflow + ')')
      }
      assert.deepEqual(errors, [], view.name + ': помилки сторінки')
      assert.deepEqual(blocked, [], view.name + ': жодних зовнішніх запитів')
      cases.push(view.name)
      await context.close()
    }
  } finally { await browser.close() }
} finally { await server.close() }
console.log(JSON.stringify({ passed: true, cases, paidCalls: 0, externalRequests: 0 }))
