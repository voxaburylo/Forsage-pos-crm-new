import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)

const {chromium}=createRequire(path.join(root,'package.json'))('playwright')
const shots=process.env.FORSAGE_QA_SCREENSHOTS
const mocks={
 '@/features/products/productApi': `export const productApi={search:async q=>{
   if(q==='bad') throw Error('offline')
   if(q==='slow') await new Promise(r=>fixture.release=r)
   return {data:[{id:q,name:'Товар '+q,sku:'SKU',retail_price:15000,qty_on_hand:1}]}
 }}`,
 '@/features/customers/customerApi': 'export const customerApi={list:async()=>({data:[]})}',
 '@/lib/staffRights':'export const useStaffRights=()=>({orders:fixture.orders})',
 '@/hooks/useViewNavigation': 'export const useViewNavigation=()=>({open:route=>fixture.opened=route})',
 '@/components/Layout':'export function Layout({title,children}){return <main className="p-4"><h1>{title}</h1>{children}</main>}',
 '@/stores/authStore':'export const useAuthStore=sel=>sel({session:{user:{app_metadata:{role:fixture.role||"owner"}}}})',
 '@/lib/desktopBridge':`export const isDesktopRuntime=()=>true;export const desktopBridge=()=>({pos:{createCashOperation:async()=>{},listOpenShifts:async()=>{if(fixture.fail)throw Error("Помилка читання");return [{id:"1",cashier_id:"test",cashier_name:"Тест",opened_at:"2026-12-13T06:00:00Z",expected_cash:15000}]},listClosedShifts:async()=>[{id:"c",cashier_id:"x",cashier_name:"Минулий",opened_at:"2026-12-25T06:00:00Z",closed_at:"2026-12-25T16:00:00Z",handed_over:200000,left_in_drawer:50000,variance:-5000,notes:"бракує"}],closeShift:async(...args)=>{fixture.writes.push(args)}}})`,
 '@/lib/api':'export const api={get:async()=>{if(fixture.fail)throw Error("Немає зв’язку");return {data:[{id:"1",customer:{full_name:"Тест"},product:{sku:"Q",name:"Передні колодки",retail_price:40000,qty_on_hand:2},status:"waiting",created_at:"2026-12-13"}]}}}',
 '@/features/pos/cashOperationApi':'export const cashOperationApi={journal:async()=>{if(fixture.fail)throw Error("Помилка читання");return {scope:"day",shift_id:"1",total_in:15000,total_out:5000,drawers:[{shift_id:"1",cashier_id:"test",cashier_name:"Тест",amount:160000}],rows:[{id:"a",shift_id:"1",type:"out",kind:"salary_payout",source:"cashbox",amount:5000,note:"Виплата",created_by:"test",cashier_name:"Тест",created_at:"2026-12-26T08:00:00Z"},{id:"b",shift_id:"1",type:"in",kind:"cash_in",source:"change_fund",amount:15000,note:null,created_by:"test",cashier_name:"Тест",created_at:"2026-12-26T07:00:00Z"}]}},create:async(...args)=>{fixture.writes.push(args)}}',
 '@/features/pos/shiftApi':'export const shiftApi={current:async()=>({data:{id:"1"}})}'
}
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import{MemoryRouter} from 'react-router-dom';import '/src/index.css'
import {ToastContainer} from '/src/components/ui/Toast.tsx'
import Cash from '/src/features/cashflow/CashflowPage.tsx'
import Shifts from '/src/features/cashflow/OpenShiftsPage.tsx'
import Waiting from '/src/features/waitlist/WaitlistPage.tsx'
import {CommandPalette} from '/src/components/CommandPalette.tsx'
function Palette() { React.useEffect(()=>{fixture.mounted=true},[]); return <CommandPalette/> }
const Screen={cash:Cash,shifts:Shifts,wait:Waiting,search:Palette}[fixture.kind]
createRoot(document.getElementById('root')).render(<MemoryRouter><Screen/><ToastContainer/></MemoryRouter>)`
const fixtureScript = (state) => `<script>window.fixture=${JSON.stringify(state)}</script>`
const server = await createServer({ cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } }, server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'customer-cashflow-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:cashflow.tsx' || Object.hasOwn(mocks, id)) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:cashflow.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      let source = id.startsWith('\0') ? mocks[id.slice(1)] : undefined
      for (const [name, mock] of Object.entries(mocks)) if (id.replaceAll('\\', '/').replace(/\.tsx?$/, '').endsWith('/src/' + name.slice(2))) source = mock
      if (source) return transformWithEsbuild(source, 'mock.tsx', { loader: 'tsx', jsx: 'automatic' })
    },
    configureServer(server) { server.middlewares.use('/cashflow-test', async (req, res) => {
      const state = JSON.parse(decodeURIComponent(new URL(req.url, 'http://x').searchParams.get('state') ?? '%7B%7D'))
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await server.transformIndexHtml('/cashflow-test', '<html><body><div id="root"></div>' + fixtureScript(state) + '<script type="module" src="/@id/__x00__virtual:cashflow.tsx"></script></body></html>'))
    }) },
  }] })

let browser
try {
  await server.listen(); browser = await chromium.launch({ headless: true })
  const base = server.resolvedUrls.local[0], errors = [], blocked = []
  async function open(view, state, mode = '', extra = '') {
    const page = await browser.newPage({ viewport: { width: 1280, height: 960 } })
    page.setDefaultTimeout(25000)
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin
      ? route.continue() : (blocked.push(route.request().url()), route.abort()))
    page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,300))})
    await page.goto(base + 'cashflow-test?view=' + view + '&mode=' + mode + extra + '&state=' + encodeURIComponent(JSON.stringify(state)))
    return page
  }




  for (const kind of ['shifts','cash','wait']) {
    const page = await open(kind, {kind,fail:true,writes:[]})
    await page.setViewportSize({width:390,height:790})
    const retry = page.getByRole('button', {name:'Повторити'})
    await retry.waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /Відкритих змін немає|Немає очікувань|Внесення готівки|0,00/)
    const capture = async name => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (shots) await page.screenshot({path:path.join(shots,name+'.png'), fullPage:true})
    }
    await capture(kind+'-offline')
    await page.evaluate(() => { fixture.fail=false })
    await retry.click()
    const start = kind==='wait' ? page.getByText('Передні колодки') : page.getByRole('button',{name:kind==='cash'?'Внесення готівки':'Закрити зміну'})
    await start.waitFor()
    await capture(kind+'-ok')
    if (kind !== 'wait') {
      await start.click()
      const input = kind==='cash' ? page.locator('input[inputmode=decimal]') : page.getByLabel(/Готівка фактично/)
      const save = page.getByRole('button',{name:kind==='cash'?'Внести':'Закрити',exact:true})
      if (kind === 'cash') {
        const text = await page.locator('body').innerText()
        for (const part of ['У касі зараз','1 600,00','Зарплата','Розмін у касу','Операції всіх касирів за сьогодні']) assert(text.replace(/\u00a0/g,' ').includes(part), part)
      } else {
        const text = (await page.locator('[data-closed-shifts]').innerText()).replace(/\u00a0/g,' ')
        for (const part of ['Минулий','здано 2 000,00','лишилось 500,00','нестача 50,00']) assert(text.includes(part), part)
        // Сума не підставляється, а різницю видно до закриття; чужу зміну без пояснення не закрити.
        assert.equal(await input.inputValue(), '')
        await input.fill('100'); await page.getByLabel('Лишити на розмін, ₴').fill('40')
        const difference = (await page.locator('[data-shift-difference]').innerText()).replace(/\u00a0/g,' ')
        assert.match(difference, /Нестача 50,00/); assert.match(difference, /Здати власнику: 60,00/)
        await save.click(); assert.equal(await page.evaluate(()=>fixture.writes.length),0)
        await page.getByLabel(/Чому закриваєте замість касира/).fill('забув закрити')
      }
      for (const v of ['1e2','24.999','0.009']) {
        await input.fill(v)
        await save.click()
        assert.equal(await page.evaluate(()=>fixture.writes.length),0)
      }
      if (kind === 'shifts') await page.getByLabel('Лишити на розмін, ₴').fill('')
      await input.fill('10,05')
      await save.click()
      await page.waitForFunction(()=>fixture.writes.length===1)
      const written = await page.evaluate(()=>fixture.writes[0])
      assert(written.includes(1005))
      if (kind === 'shifts') assert.equal(written[4], 0, 'нічого не вказано на розмін — здати все')
    }
    await page.close()
  }
  // Same shortcuts and permissions as the cashier's menu. Older responses cannot replace the next search.
  for (const orders of [true, false]) {
    const page = await open('search', {kind:'search',role:'cashier',orders})
    await page.waitForFunction(()=>fixture.mounted)
    await page.keyboard.press('Control+k')
    const search = page.getByRole('dialog').getByRole('textbox')
    await search.waitFor()
    assert.equal(await page.getByRole('button',{name:'Замовлення',exact:true}).count(), Number(orders))
    assert.equal(await page.getByRole('button',{name:'Збірка замовлень',exact:true}).count(),1)
    assert.equal(await page.getByRole('button',{name:'Працівники',exact:true}).count(),0)
    await search.fill('приход')
    await page.getByText('Поступлення товарів',{exact:true}).waitFor()
    await search.fill('bad')
    await page.getByText('Не вдалося перевірити товари.').waitFor()
    await search.fill('slow')
    await page.waitForFunction(()=>typeof fixture.release === 'function')
    await search.fill('P224')
    await page.getByText('Товар P224',{exact:true}).waitFor()
    await page.evaluate(()=>fixture.release())
    await page.waitForTimeout(80)
    assert.equal(await page.getByText('Товар slow',{exact:true}).count(),0)
    await search.press('Enter')
    assert.equal(await page.evaluate(()=>fixture.opened),'/products/P224')
    await page.close()
  }
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
  console.log('PASS: shifts, cash, waiting list, retry, invalid and comma input, quick search and rights')
} finally { await browser?.close(); await server.close() }
