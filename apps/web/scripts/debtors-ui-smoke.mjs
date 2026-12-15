// Browser exercise of the customer list, protected debt dialog and tab routing. Synthetic IPC only.
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root,'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const mocks = {
  '@/stores/authStore': 'const getState=()=>({session:{user:{id:"operator",app_metadata:{role:sample.role}}}});export const useAuthStore=Object.assign(fn=>fn(getState()),{getState})',
  '@/stores/posStore': 'export const usePOSStore={getState:()=>({customer:null})}',
  '@/features/products/productApi':'export const requestDesktopSync=()=>{}',
  '@/lib/desktopBridge':'export const desktopBridge=()=>window.forsageDesktop;export const isDesktopRuntime=()=>!!window.forsageDesktop',
  '@/lib/staffRights':'export const useStaffRights=()=>({})',
  '@/lib/api':'export const api={get(){throw Error("External API")}}',
  '@/components/ui/Toast':'export const ToastContainer=()=>null;export const toast={error:m=>sample.errors.push(m),success:m=>sample.messages.push(m)}',
  '@/components/Sidebar':'export const Sidebar=()=>null',
  '@/components/DataFreshness':'export const DataFreshness=()=>null',
  '@/components/AnalyticsNav':'export const AnalyticsNav=()=>null',
}
const entry=`
 import {createRoot} from 'react-dom/client'
 import {MemoryRouter} from 'react-router-dom'
 import Customers from '/src/features/customers/CustomersPage.tsx'
 import '/src/index.css'
 createRoot(document.querySelector('#root')).render(<MemoryRouter initialEntries={['/customers']}><Customers/></MemoryRouter>)
`
function bootstrap(role){
  const sample=window.sample={role,messages:[],errors:[],writes:[],changes:[],pages:[],shift:role!=='manager'}
  const rows=Array.from({length:115},(_,i)=>({
    id:'client-'+i,full_name:['СТО «Тест-драйв»','Тестовий клієнт Марія','Майстерня «Зразок»','Тестовий клієнт Андрій'][i]??'Тестовий клієнт '+(i+1),
    phone:'00000'+String(i+1).padStart(5,'0'),debt_balance:[145000,83450,51200,37500][i]??(30000-i*150),
    card_barcode:'QA224-'+(i+1),client_status:i===0||i===2?'sto':'client',deposit_balance:0,
  }))
  sample.rows=rows
  rows[0].card_barcode='2977123456787'
  rows[1].card_barcode='2906700000013'
  rows[6].phone='+380670000001'
  rows[7].card_barcode='0000000014'
  rows[114].card_barcode='7712345678'
  const get=id=>rows.find(c=>c.id===id)
  window.forsageDesktop={
    staff:{myRights:async()=>({order_debt:sample.role==='manager',adjust_debt:role==='owner'})},
    pos:{
      listCustomers:async({page,per_page,has_debt})=>{
        sample.pages.push(page)
        if (sample.readFail && page===2) throw Error('Перервано завантаження')
        const data=rows.filter(c=>!has_debt||c.debt_balance>0)
        return {data:structuredClone(data.slice((page-1)*per_page,page*per_page)),pagination:{page,total:data.length,total_pages:Math.ceil(data.length/per_page),per_page}}
      },
      getCustomer:async id=>({...get(id)}),
      getOpenShift:async()=>sample.shift?{id:'shift-1',cashier_id:'operator',status:'open'}:null,
      openShift:async()=>{sample.shift=true;return 'shift-1'},
      payDebt:async body=>{
        const row=get(body.customer_id)
        if(body.shift_id!=='shift-1'||body.user_id!=='operator'||!body.operation_id)throw Error('Некоректна зміна')
        if(body.expected_debt!==row.debt_balance)throw Error('Борг змінився')
        sample.writes.push(body);row.debt_balance-=body.amount
        if(sample.lost){sample.lost=false;throw Error('Немає підтвердження')}
        return {data:{...row}}
      },
      adjustDebt:async body=>{
        if(role!=='owner'||!body.reason.trim()||!body.operation_id)throw Error('Недостатньо прав')
        const row=get(body.customer_id)
        if(row.debt_balance!==body.expected_debt) throw Error('Борг змінився')
        sample.changes.push(body);row.debt_balance=body.debt_balance
        return {data:{...row}}
      },
    },
  }
}
const server=await createServer({cacheDir:createSmokeCache(),configFile:false,root:path.join(root,'apps/web'),logLevel:'error',esbuild:{jsx:'automatic'},resolve:{alias:{'@':path.join(root,'apps/web/src')}},server:{host:'127.0.0.1',port:0,hmr:false,watch:null},plugins:[tailwindcss(),{
  name:'debtors-fixture',enforce:'pre',
  resolveId(id){if(id==='virtual:debtors.tsx'||Object.hasOwn(mocks,id))return '\0'+id},
  async load(id){
    let source=id==='\0virtual:debtors.tsx'?entry:id.startsWith('\0')?mocks[id.slice(1)]:null
    for(const [k,m] of Object.entries(mocks))if(id.replaceAll('\\','/').replace(/\.tsx?$/,'').endsWith('/src/'+k.slice(2)))source=m
    if(source)return transformWithEsbuild(source,'fixture.tsx',{loader:'tsx',jsx:'automatic'})
  },
  configureServer(instance){instance.middlewares.use('/debtors-test',async(_req,res)=>{
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(await instance.transformIndexHtml('/debtors-test','<!doctype html><html><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:debtors.tsx"></script></body></html>'))
  })}
}]})
let browser
const errors=[]
const shots = process.env.DEBT_SHOTS
const shot = (page,name) => shots ? page.screenshot({path:path.join(shots,name+'.png'),animations:'disabled'}) : null
try{
 await server.listen()
 browser=await chromium.launch({headless:true})
 const base=server.resolvedUrls.local[0]
 const open = async (role,width) => {
   const page=await browser.newPage({viewport:{width,height:width>500?825:784}})
   page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
   page.on('response',r=>{if(r.status()>=400)console.error(r.status(),new URL(r.url()).pathname)})
   page.setDefaultTimeout(10000)
   await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(base).origin?r.continue():(errors.push('Unexpected request'),r.abort()))
   await page.addInitScript(bootstrap,role)
   await page.goto(base+'debtors-test')
   await page.getByRole('link',{name:'Боржники',exact:true}).click()
   await page.waitForFunction(()=>document.querySelectorAll('[data-debtor]').length===115)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
   assert(await page.evaluate(()=>[...document.querySelectorAll('[data-debtor]')].every(e=>e.scrollWidth<=e.clientWidth+1)))
   return page
 }
 const page=await open('owner',1280)
 const btn=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'}).first()
 const waitClosed=p=>p.locator('[data-debt-dialog]').waitFor({state:'hidden'})
 await btn(page,'Редагувати').waitFor()
 await shot(page,'debtors')
 const search=page.getByLabel('Пошук боржника')
 for (const term of ['7712345678','0000000115','Тестовий клієнт 115','129,00']){
   await search.fill(term)
   assert.equal(await page.locator('[data-debtor]').count(),1,term)
   await page.getByText('Тестовий клієнт 115',{exact:true}).waitFor()
   if (term==='7712345678') {
     assert.match(await page.locator('[data-debtor-match=exact]').innerText(),/Картка ··5678/)
     await shot(page,'card-exact')
     await btn(page,'Погасити').click()
     await page.locator('[data-debt-dialog]').getByText('Картка ··5678').waitFor()
     await btn(page,'Скасувати').click()
     assert.equal(await page.evaluate(()=>window.sample.writes.length),0)
   }
 }
 await search.fill('0670000001')
 assert.equal(await page.locator('[data-debtor]').count(),1)
 assert.match(await page.locator('[data-debtor-match=exact]').textContent(),/Телефон/)
 await page.getByText('Тестовий клієнт 7',{exact:true}).waitFor()
 await search.fill('0000000014')
 await page.getByText(/Кілька точних збігів/).waitFor()
 assert.equal(await page.locator('[data-debtor-match=exact]').count(),2)
 assert.equal(await page.evaluate(()=>window.sample.writes.length),0)
 await search.fill('')
 await btn(page,'Погасити').click()
 const amount=page.getByLabel('Сума погашення, грн')
 await amount.fill('1450,01')
 assert(await btn(page,/Прийняти/).isDisabled())
 await amount.fill('600,00')
 await btn(page,'Картка').click()
 await shot(page,'partial')
 await btn(page,/Прийняти/).dblclick()
 await waitClosed(page)
 assert.deepEqual(await page.evaluate(()=>window.sample.writes.map(w=>[w.amount,w.method,w.expected_debt])),[[60000,'card',145000]])
 await btn(page,'Редагувати').click()
 await page.getByLabel('Новий залишок боргу, грн').fill('800,25')
 assert(await btn(page,'Перевірити зміни').isDisabled())
 await page.getByLabel('Причина коригування').fill('Звірено початковий борг за актом СТО')
 await btn(page,'Перевірити зміни').click()
 await shot(page,'adjust')
 await btn(page,'Назад').click()
 assert.equal(await page.evaluate(()=>window.sample.changes.length),0)
 await btn(page,'Перевірити зміни').click()
 await btn(page,'Підтвердити коригування').click()
 await waitClosed(page)
 assert.deepEqual(await page.evaluate(()=>window.sample.changes.map(w=>[w.expected_debt,w.debt_balance])),[[85000,80025]])
 await search.fill('2977123456787')
 await btn(page,'Погасити').click()
 await btn(page,/Прийняти/).click()
 await waitClosed(page)
 assert.equal(await page.evaluate(()=>window.sample.rows[0].debt_balance),0)
 await search.fill('')
 await page.waitForFunction(()=>document.querySelectorAll('[data-debtor]').length===114)
 await btn(page,'Погасити').click()
 await amount.fill('200')
 await page.evaluate(()=>{window.sample.rows[1].debt_balance-=400})
 await btn(page,/Прийняти/).click()
 await page.getByText('Борг змінився',{exact:true}).waitFor()
 assert.equal(await page.evaluate(()=>window.sample.writes.length),2)
 await btn(page,'Скасувати').click()
 await page.waitForFunction(()=>!document.querySelector('[aria-label="Оновити борги"]').disabled)
 await page.evaluate(()=>{window.sample.readFail=true})
 await btn(page,'Оновити борги').click()
 await page.getByText('Перервано завантаження',{exact:false}).first().waitFor()
 assert.equal(await page.locator('[data-debtor]').count(),0)
 await page.evaluate(()=>{window.sample.readFail=false})
 await btn(page,'Повторити').click()
 await page.waitForFunction(()=>document.querySelectorAll('[data-debtor]').length===114)
 await page.getByRole('link',{name:'Клієнти',exact:true}).click()
 await page.locator('[data-debtors]').waitFor({state:'detached'})
 await page.close()
 for(const [role,width] of [['cashier',375],['manager',320]]){
   const p=await open(role,width)
   await btn(p,'Погасити').waitFor()
   assert.equal(await p.getByRole('button',{name:'Редагувати'}).count(),0)
   if (role==='cashier')await shot(p,'phone')
   const look=p.getByLabel('Пошук боржника')
   await look.fill('0670000001')
   await p.getByText('Тестовий клієнт 7',{exact:true}).waitFor()
   assert.equal(await p.locator('[data-debtor]').count(),1)
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
   if(role==='cashier')await shot(p,'phone-exact')
   await look.fill('')
   await btn(p,'Погасити').click()
   if(role==='manager'){
     await btn(p,'Відкрити зміну').click()
     assert.equal(await p.evaluate(()=>window.sample.writes.length),0)
   }
   await p.getByLabel('Сума погашення, грн').fill('25,50')
   await btn(p,'Переказ').click()
   if(role==='cashier')await shot(p,'phone-pay')
   await p.evaluate(()=>{window.sample.lost=true})
   await btn(p,/Прийняти/).click()
   await btn(p,'Звірити з касою').click()
   await p.getByText(/Борг змінився/).waitFor()
   assert.equal(await p.evaluate(()=>window.sample.writes.length),1)
   assert.equal(await p.evaluate(()=>window.sample.rows[0].debt_balance),142450)
   await p.close()
 }
 assert.deepEqual(errors,[])
 console.log('PASS 115 debtors, 2 pages, search, access, personal shift, partial/full repayment, edit with reason, stale, lost reply, retry, 320/375/1280 px. No live writes.')
}finally{await browser?.close();await server.close()}
