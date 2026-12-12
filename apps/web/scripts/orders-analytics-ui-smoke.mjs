// «Аналітика → Замовлення» (12.12.2026): справжня сторінка, підставний головний ПК. Без живих даних і мережі.
// ORDER_SHOTS=<тека> — зберегти знімки ПК і телефона.
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
const { chromium } = await import('playwright')
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const mocks = {
  '@/lib/desktopBridge': 'export const desktopBridge=()=>window.fixture.bridge?{orders:{analytics:input=>window.fixture.read(input)}}:undefined',
  '@/lib/utils': "export const formatMoney=n=>(n/100).toFixed(2)+' грн';export const formatDate=d=>d.split('-').reverse().join('.')",
  '@/lib/businessDate': "export const businessDateKey=()=> '2026-12-12';export const businessDateRangeUtc=(from,to)=>({from:from+'T00:00:00Z',to:to+'T23:59:59.999Z'})",
  '@/components/Layout': "export const Layout=({children,title})=><main className='analytics-content p-4'><h1 className='text-xl font-bold mb-3'>{title}</h1>{children}</main>",
  '@/features/analytics/ReportSourceNote': "export const ReportSourceNote=()=><p className='text-xs text-gray-400 mb-2'>Дані: локальна база</p>",
  '@/components/ui': "export const Card=({children,className})=><div className={'rounded-xl border p-4 '+(className??'')}>{children}</div>;export const Button=({children,onClick,disabled,icon,className,...rest})=><button className={'rounded-lg border px-3 py-1 text-sm '+(className??'')} disabled={disabled} onClick={onClick} {...rest}>{icon}{children}</button>",
  'react-router-dom': "import React from 'react';export const Link=({children,to,...rest})=>React.createElement('a',{href:to,...rest},children)",
}
const entry = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import Page from '/src/features/analytics/OrdersAnalyticsPage.tsx';
import '/src/index.css';
const root=createRoot(document.getElementById('root'));
const f=window.fixture={bridge:true,requests:[],key:0,report:{
 period:{from:'2026-12-01',to:'2026-12-12'},
 summary:{created:24,created_sum:11944500,drafts:3,drafts_sum:229000,handed:3,handed_sum:173000,handed_profit:41000,profit_unknown_lines:1,canceled:7,canceled_sum:1030000,prepayments:2,prepayments_sum:350000},
 stages:[{stage:'drafts',orders:3,sum:229000},{stage:'to_order',orders:5,sum:1922000},{stage:'ordered',orders:25,sum:11944500},{stage:'ready',orders:1,sum:45000},{stage:'in_work',orders:1,sum:510000}],
 days:[{day:'2026-12-12',created:24,created_sum:9800000,handed:1,handed_sum:45000},{day:'2026-12-11',created:1,created_sum:120000,handed:2,handed_sum:128000}],
 suppliers:[{supplier:'Автотехнікс',lines:36,qty:52,buy_sum:5420000,waiting:30},{supplier:'Технікс',lines:11,qty:14,buy_sum:910000,waiting:9},{supplier:'Не вказано',lines:9,qty:12,buy_sum:390600,waiting:9}],
 managers:[{manager:'Ельдар',orders:20,sum:9900000,handed:2,handed_sum:128000,profit:30000},{manager:'Олексій',orders:4,sum:2044500,handed:1,handed_sum:45000,profit:11000}],
 sources:[{source:'walk_in',orders:19,sum:9000000},{source:'mobile_draft',orders:5,sum:2944500}]}};
f.read=input=>{f.requests.push(input);return Promise.resolve(structuredClone(f.report))};
f.render=()=>root.render(React.createElement(Page,{key:++f.key}));
f.render();
`
const server = await createServer({ cacheDir: createSmokeCache(), configFile: false,
  root: path.join(root, 'apps/web'), logLevel: 'error', esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': path.join(root, 'apps/web/src') } }, server: { host: '127.0.0.1', port: 0 },
  plugins: [tailwindcss(), { name: 'isolated-orders-analytics', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:audit' || Object.hasOwn(mocks, id)) return '\0'+id },
    load(id) {
      if (id === '\0virtual:audit') return entry
      if (id.startsWith('\0')) return mocks[id.slice(1)]
      for (const [name, source] of Object.entries(mocks)) {
        if (name.startsWith('@/') && id.replaceAll('\\','/').replace(/\.tsx?$/, '').endsWith('/src/'+name.slice(2))) return source
      }
    },
    configureServer(server) {
      server.middlewares.use('/audit', async (_req, res) => {
        res.setHeader('content-type', 'text/html')
        res.end(await server.transformIndexHtml('/audit', '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:audit"></script></body></html>'))
      })
    },
  }],
})
let browser
try {
  await server.listen()
  const address = server.httpServer.address()
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${address.port}/audit`)
  await page.getByText('Підсумок за період', { exact: true }).waitFor()
  const first = await page.evaluate(() => window.fixture.requests[0])
  assert.deepEqual(first.period, { from: '2026-12-01', to: '2026-12-12' }, 'the report opens for this month')
  for (const title of ['Де зараз замовлення', 'По днях', 'По постачальниках', 'По менеджерах', 'По джерелах']) await page.getByText(title, { exact: true }).waitFor()
  await page.getByText('Прибуток з виданого', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-order-analytics-stages] a[href="/supplier-order"]').count(), 1, 'the stage «to order» opens supplier ordering')
  await page.getByText('Автотехнікс', { exact: true }).waitFor()
  console.log('PASS: summary, stages with links and every table are shown for this month')
  if (process.env.ORDER_SHOTS) await page.screenshot({ path: path.join(process.env.ORDER_SHOTS, 'orders-analytics-pc.png'), fullPage: true })

  await page.getByRole('button', { name: 'Сьогодні', exact: true }).click()
  await page.waitForFunction(() => window.fixture.requests.length >= 2)
  assert.deepEqual(await page.evaluate(() => window.fixture.requests.at(-1).period), { from: '2026-12-12', to: '2026-12-12' })
  console.log('PASS: the period buttons ask the main PC for the chosen days')

  const days = page.locator('[data-analytics-section="orders-days"]')
  await days.locator('[data-section-toggle]').click()
  assert.equal(await days.getAttribute('data-collapsed'), 'true')
  assert.equal(await days.locator('table').count(), 0, 'a collapsed block hides its table')
  await days.getByText('· 2 дн.').waitFor()
  await page.evaluate(() => window.fixture.render())
  await page.getByText('Підсумок за період', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-analytics-section="orders-days"]').getAttribute('data-collapsed'), 'true', 'the program remembers a collapsed block')
  await page.locator('[data-analytics-section="orders-days"] [data-section-toggle]').click()
  assert.equal(await page.locator('[data-analytics-section="orders-days"] table').count(), 1)
  console.log('PASS: a block collapses with its summary still in the header, and stays collapsed after reopening')

  const download = page.waitForEvent('download')
  await page.locator('[data-order-analytics-excel]').click()
  assert.match((await download).suggestedFilename(), /^zamovlennia_2026-12-01_2026-12-12\.xlsx$/)
  console.log('PASS: Excel downloads the report')

  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.fixture.render())
  await page.getByText('Підсумок за період', { exact: true }).waitFor()
  const layout = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }))
  assert.ok(layout.scroll <= layout.width, 'the report must not scroll sideways on a phone')
  if (process.env.ORDER_SHOTS) await page.screenshot({ path: path.join(process.env.ORDER_SHOTS, 'orders-analytics-phone.png'), fullPage: true })
  console.log('PASS: the report fits a 390px phone')

  await page.evaluate(() => { window.fixture.bridge = false; window.fixture.render() })
  await page.getByText(/Звіт рахує головний ПК/).waitFor()
  console.log('PASS: without the main PC the page says so instead of empty numbers')
  assert.deepEqual(errors, [])
} finally { await browser?.close(); await server.close() }
