// Actual draft form, orders page and line picker. Synthetic services only.
import { createSmokeCache } from './ui-smoke-cache.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import path from 'node:path'
import process from 'node:process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const mocks = {
  '@/features/orders/orderApi': 'export const orderApi=fixture.orders',
  '@/features/products/productApi': 'export const productApi={search:async()=>({data:[]})};export function requestDesktopSync(){}',
  '@/features/customers/customerApi': 'export const customerApi=fixture.customers',
  '@/features/customers/customerVehiclesApi': 'export const customerVehiclesApi={list:async()=>({data:[]})}',
  '@/features/suppliers/supplierApi': 'export const supplierApi={list:async()=>({data:[]})}',
  '@/features/admin/adminApi': 'export const adminApi={getSettings:async()=>({data:{quick_percents:[]}})}',
  '@/features/admin/pricingApi': 'export const pricingApi={autoRetail:async()=>({data:null})}',
  '@/lib/api': 'export const api={get:async()=>({data:[]})}',
  '@/lib/vehicleOcr': 'export const recognizeVehicleImage=()=>{throw Error("Unexpected paid OCR")}',
  '@/stores/authStore': 'export const useAuthStore=Object.assign(select=>select(fixture.auth),{getState:()=>fixture.auth})',
  '@/components/ui/Toast': 'export const toast={error:m=>fixture.errors.push(m),warning(){},success(){}};export function ToastContainer(){return null}',
  '@/components/Sidebar': 'export function Sidebar(){return null}',
  '@/components/DataFreshness': 'export function DataFreshness(){return null}',
}
const entry = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, Outlet } from 'react-router-dom'
import { NavigationGuard } from '/src/hooks/useUnsavedChanges.ts'
import QuickDraft from '/src/features/quotes/QuickDraftPage.tsx'
import Orders from '/src/features/orders/OrdersPage.tsx'
import Form from '/src/features/orders/OrderFormPage.tsx'
import '/src/index.css'
const router = createMemoryRouter([{element:<><NavigationGuard/><Outlet/></>,children:[
  {path:'/orders', element:<Orders/>},
  {path:'/orders/new', element:<Form/>},
  {path:'/orders/:id/edit', element:<Form/>},
  {path:'/quotes/new', element:<QuickDraft/>},
  {path:'/quotes/:id', element:<QuickDraft/>},
]}], {initialEntries:['/orders?tab=drafts']})
createRoot(document.getElementById('root')).render(<RouterProvider router={router}/>)
`
const bootstrap = `
window.forsageDesktop={}
window.fixture={writes:[],errors:[],customerWrites:0,auth:{offlineMode:false,session:{user:{id:'demo',app_metadata:{role:'manager',tenant_id:'test'}}}}}
const person={id:'test',full_name:'Олена Тестова',phone:'0000000000',debt_balance:0}
fixture.customers={
  list:async filters=>({data:filters.search===person.phone?[person]:[]}),
  get:async()=>({data:person}),
  quickCreate:async()=>{fixture.customerWrites++;throw Error('Unexpected customer write')},
}
const saved=new Map()
function write(id,body){
  const old=saved.get(id)
  if(id && body.expected_updated_at!==old.updated_at)throw Error('Version mismatch')
  fixture.writes.push(structuredClone(body))
  const number=old?.order_number??saved.size+1
  const order={...old,...body,id:id??'draft-'+number,order_number:number,status:'lead',created_at:new Date().toISOString(),
    updated_at:'r'+fixture.writes.length,customer:body.customer_id?person:null,total_amount:0,total_paid:0,
    items:body.items.map((line,i)=>({...line,id:line.id??'i'+i,is_draft_note:undefined,item_status:'pending'}))}
  saved.set(order.id,order)
  return new Promise(resolve=>setTimeout(()=>resolve({data:structuredClone(order)}),40))
}
fixture.orders={
  list:async()=>({data:structuredClone([...saved.values()].reverse()),meta:{has_more:false}}),
  create:body=>write(null,body),update:write,
  get:async id=>({data:structuredClone(saved.get(id))}),
  delete:async()=>{throw Error('Unexpected deletion')},
}
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root, logLevel: 'error', esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': path.join(root, 'src') } }, server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  plugins: [tailwindcss(), {
    name: 'quick-draft-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:quick-draft.tsx' || Object.hasOwn(mocks, id)) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:quick-draft.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      let source = id.startsWith('\0') ? mocks[id.slice(1)] : undefined
      for (const [name, mock] of Object.entries(mocks)) if (id.replaceAll('\\', '/').replace(/\.tsx?$/, '').endsWith('/src/' + name.slice(2))) source = mock
      if (source) return transformWithEsbuild(source, 'mock.tsx', { loader: 'tsx', jsx: 'automatic' })
    },
    configureServer(vite) {
      vite.middlewares.use('/quick-draft-test', async (_req, res) => {
        res.setHeader('content-type', 'text/html; charset=utf-8')
        res.end(await vite.transformIndexHtml('/quick-draft-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script>' + bootstrap + '</script><script type="module" src="/@id/__x00__virtual:quick-draft.tsx"></script></body></html>'))
      })
    },
  }],
})

let browser, page
const errors = []
const shots = process.env.DRAFT_SHOTS
const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' }) }
try {
  await server.listen()
  browser = await chromium.launch({ headless: true })
  const base = server.resolvedUrls.local[0]
  page = await browser.newPage({ viewport: { width: 320, height: 844 } })
  page.setDefaultTimeout(process.env.CI ? 30000 : 10000)
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
  page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()) })
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort())
  await page.goto(base + 'quick-draft-test', { timeout: 45000 })
  const create = page.locator('[data-order-new-draft]')
  const save = page.getByRole('button', { name: 'Зберегти', exact: true })
  const cards = page.locator('[data-draft-card]')
  const field = name => page.getByLabel(name, { exact: true })
  const write = () => save.evaluate(button => { button.click(); button.click() })
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll('main, fieldset, [data-draft-card]')].every(el => el.scrollWidth <= el.clientWidth + 1)), true)

  await create.click()
  await save.waitFor()
  await fits()
  await shot('empty-320')
  page.once('dialog', dialog => dialog.dismiss())
  await save.click()
  assert.equal(await page.evaluate(() => window.fixture.writes.length), 0)
  page.once('dialog', dialog => dialog.accept())
  await write()
  await cards.first().waitFor()
  assert.equal(await cards.count(), 1)
  assert.deepEqual(await page.evaluate(() => window.fixture.writes[0].items), [])
  assert.equal(await cards.getByText('Відкрити').count(), 0)
  await field('Пошук чернеток').fill('previous')
  await create.click()
  const vin = 'TEST0000000000001'
  const parts = 'Шарова опора\nРульовий наконечник\nЗгін рульової тяги'
  await field('VIN').fill(vin.toLowerCase())
  await field('Ім’я').fill('Андрій')
  await field('Телефон').fill('0000000000')
  await page.getByRole('button', { name: /Олена Тестова/ }).waitFor()
  await field('Запчастини').fill(parts)
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewportSize({ width, height: 844 })
    await fits()
    const [car, person, phone] = await Promise.all(['VIN','Ім’я','Телефон'].map(name => field(name).boundingBox()))
    assert.equal(person.y === phone.y, width >= 360)
    assert.equal(car.y === person.y, width >= 640)
    assert.ok((await save.boundingBox()).height >= (width < 768 ? 44 : 36))
    await shot('entry-' + width)
  }
  await write()
  const card = cards.filter({ hasText: 'Андрій' })
  await card.waitFor()
  assert.equal(await field('Пошук чернеток').inputValue(), '')
  assert.equal(await cards.count(), 2)
  assert.equal(await page.evaluate(() => window.fixture.writes.length), 2)
  assert.equal(await page.evaluate(() => window.fixture.writes[1].customer_id), null)
  assert.equal(await page.evaluate(() => window.fixture.customerWrites), 0)
  assert.ok((await card.innerText()).includes(vin))
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await fits()
    await shot('list-' + width)
  }
  await card.getByRole('button', { name: /Дії чернетки/ }).click()
  page.once('dialog', dialog => dialog.dismiss())
  await card.getByText('Видалити чернетку').click()
  await card.getByRole('button', { name: /Редагувати записку/ }).click()
  assert.equal(await field('VIN').inputValue(), vin)
  assert.equal(await field('Запчастини').inputValue(), parts)
  await field('Запчастини').fill(parts + '\nФільтр')
  await write()
  await card.getByText('Ще 1 із 4').click()
  await card.getByText('Фільтр').waitFor()
  await card.getByText('Згорнути').click()
  assert.equal(await page.evaluate(() => window.fixture.writes[2].expected_updated_at), 'r2')
  assert.equal(await cards.count(), 2)

  await create.click()
  await field('Телефон').fill('0000000000')
  await page.getByRole('button', { name: /Олена Тестова/ }).click()
  await write()
  await cards.filter({ hasText: 'Олена Тестова' }).waitFor()
  assert.equal(await page.evaluate(() => window.fixture.writes[3].customer_id), 'test')
  assert.equal(await page.evaluate(() => window.fixture.customerWrites), 0)

  await page.setViewportSize({ width: 1366, height: 880 })
  await card.getByRole('button', { name: 'Підібрати деталі' }).click()
  const checklist = page.locator('[data-order-draft-checklist]')
  await checklist.waitFor()
  const toggle = checklist.locator('button[aria-expanded]')
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
  assert.match(await checklist.innerText(), /Андрій/)
  await checklist.getByRole('checkbox', { name: 'Фільтр' }).check()
  await toggle.click()
  await toggle.click()
  assert.equal(await checklist.getByRole('checkbox', { name: 'Фільтр' }).isChecked(), true)
  await checklist.getByRole('button', { name: /Додати.*Шарова опора/ }).evaluate(button => { button.click(); button.click() })
  await page.locator('[data-order-line]').first().waitFor()
  assert.equal(await page.locator('[data-order-line] input').evaluateAll(inputs => inputs.filter(input => input.value === 'Шарова опора').length), 1)
  assert.equal(await page.evaluate(() => window.fixture.writes.length), 4)
  assert.deepEqual(await page.evaluate(() => window.fixture.errors), [])
  assert.deepEqual(errors, [])
  await shot('checklist')
  console.log('PASS quick draft creation, edit, contact selection, checklist, double clicks and 320–1366 px')
} catch (error) {
  if (page) {
    console.log((await page.locator('body').innerText({ timeout: 1000 }).catch(() => '')).slice(0, 800))
    console.log(await page.evaluate(() => window.fixture?.errors).catch(() => []))
    await shot('debug').catch(() => {})
  }
  throw error
} finally {
  await browser?.close()
  await server.close()
}
