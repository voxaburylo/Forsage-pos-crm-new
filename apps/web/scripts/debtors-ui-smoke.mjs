async function checkPaymentColor(button){
  await button.evaluate(el=>el.blur())
  await button.page().mouse.move(1,1)
  await button.page().waitForFunction(el=>getComputedStyle(el).backgroundColor==='rgb(255, 208, 0)' && getComputedStyle(el).color==='rgb(0, 0, 0)',await button.elementHandle(),{timeout:4000})
}
// Browser exercise of the customer list, protected debt dialog and sidebar navigation. Synthetic IPC only.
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
  '@/stores/authStore': 'const getState=()=>({session:{user:{id:"operator",app_metadata:{role:sample.role}}}});export const useAuthStore=Object.assign(fn=>fn?fn(getState()):getState(),{getState})',
  '@/stores/posStore': 'export const usePOSStore={getState:()=>({customer:null})}',
  '@/features/products/productApi':'export const requestDesktopSync=()=>{}',
  '@/lib/desktopBridge':'export const desktopBridge=()=>window.forsageDesktop;export const isDesktopRuntime=()=>!!window.forsageDesktop',
  '@/lib/staffRights':'export const useStaffRights=()=>({})',
  '@/lib/api':'export const api={get(){throw Error("External API")}}',
  '@/components/ui/Toast':'export const ToastContainer=()=>null;export const toast={error:m=>sample.errors.push(m),success:m=>sample.messages.push(m)}',
  '@/lib/auth':'export const signOut=async()=>{throw Error("Unexpected sign out")}',
  '@/features/site/siteGateway':'export const useSiteUnseenCount=()=>0',
  '@/features/site/siteAccess':'export const useSiteSection=()=>({allowed:false})',
  '@/features/inventory/pickingApi':'export const PICKING_STATUSES=[];export const inPickingQueue=()=>false',
  '@/components/BuildBadge':'export const BuildBadge=()=>null',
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
  sample.statements=[]
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{
    if(sample.blockCopy)throw Error('Permission denied')
    sample.clip=text
  }}})
  if(role==='manager')navigator.clipboard.write=async ([item])=>{
    sample.itemWrite=true
    if(sample.blockCopy)throw Error('Permission denied')
    const blob=await item.getType('text/plain')
    sample.clip=await blob.text()
  }
  rows[0].card_barcode='2977123456787'
  rows[1].card_barcode='2906700000013'
  rows[6].phone='+380670000001'
  rows[7].card_barcode='0000000014'
  rows[114].card_barcode='7712345678'
  const get=id=>rows.find(c=>c.id===id)
  window.forsageDesktop={
    orders:{count:async()=>0},
    staff:{myRights:async()=>({order_debt:sample.role==='manager',adjust_debt:role==='owner'})},
    pos:{
      listCustomers:async({page,per_page,has_debt})=>{
        sample.pages.push(page)
        if (sample.readFail && page===2) throw Error('Перервано завантаження')
        const data=rows.filter(c=>!has_debt||c.debt_balance>0)
        return {data:structuredClone(data.slice((page-1)*per_page,page*per_page)),pagination:{page,total:data.length,total_pages:Math.ceil(data.length/per_page),per_page}}
      },
      getCustomer:async id=>({...get(id)}),
      customerHistory:async (id,kind)=>{
        if(kind!=='open-debt')throw Error('Unexpected history call')
        sample.statements.push(id)
        const balance=get(id).debt_balance
        const receipt={kind:'receipt',sale_id:'private-id',sale_number:'T-109',order_number:'109',
          issued_at:'2026-12-09T22:40:00.000Z',amount:52000,reason:'private'}
        const data=id==='client-0' ? [
          receipt,{...receipt,sale_id:'second',sale_number:'T-115',order_number:'115',issued_at:'2026-12-16T09:00:00.000Z',amount:65000},
          {...receipt,sale_id:'third',sale_number:'1607',order_number:null,issued_at:'2026-12-16T10:00:00.000Z',amount:20000},
          {kind:'manual',amount:8000}
        ] : [{kind:'unallocated',amount:balance}]
        return {customer_id:id,balance,data,has_more:false}
      },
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
const server=await createServer({cacheDir:createSmokeCache(),configFile:false,root:path.join(root,'apps/web'),logLevel:'error',
  // Keep the lazy debtor view and the sidebar on the same React instance throughout the run.
  optimizeDeps:{entries:[],include:['react','react/jsx-runtime','react/jsx-dev-runtime','react-dom','react-dom/client','react-router-dom','zustand','lucide-react','@capacitor/core','@capacitor/preferences','@capacitor-mlkit/barcode-scanning']},
  esbuild:{jsx:'automatic'},resolve:{alias:{'@':path.join(root,'apps/web/src')}},server:{host:'127.0.0.1',port:0,hmr:false,watch:null},plugins:[tailwindcss(),{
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
   page.setDefaultTimeout(process.env.CI ? 30000 : 10000)
   await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(base).origin?r.continue():(errors.push('Unexpected request'),r.abort()))
   await page.addInitScript(bootstrap,role)
   await page.goto(base+'debtors-test')
   if (width < 768) await page.getByRole('button',{name:'Меню',exact:true}).click()
   await page.getByRole('navigation').getByRole('link',{name:'Боржники',exact:true}).click()
   await page.waitForFunction(()=>document.querySelectorAll('[data-debtor]').length===115)
   await page.locator('[data-debtor]').first().getByRole('button',{name:'Погасити'}).waitFor()
   if (role==='owner') await page.getByRole('button',{name:/Дії з боргом/}).first().waitFor()
   assert.equal(await page.getByRole('heading',{name:'Боржники',exact:true}).count(),1)
   assert.equal(await page.locator('[data-sub-nav-tabs]').count(),0)
   assert.equal(await page.locator('nav [aria-current="page"]').textContent(),'Боржники')
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
   assert.equal(await page.locator('[data-debt-balance]').evaluateAll(els=>new Set(els.slice(0,4).map(el=>el.getBoundingClientRect().right)).size),1)
   assert.ok(await page.locator('[data-debtor]').first().getByRole('button',{name:'Погасити'}).evaluate((el,min)=>el.offsetHeight>=min && el.offsetWidth < el.parentNode.offsetWidth/2,width<768?44:36))
   assert.equal(await page.getByRole('button',{name:'Скоригувати борг'}).count(),0)
   assert(await page.evaluate(()=>[...document.querySelectorAll('[data-debtor]')].every(e=>e.scrollWidth<=e.clientWidth+1)))
   return page
 }
 for(const [role,width] of [['owner',1280],['manager',390],['cashier',320]]){
   const debtor=await open(role,width)
   const balance=debtor.locator('[data-debt-balance]')
   const details=debtor.locator('[data-debt-statement]')
   assert.deepEqual(await debtor.evaluate(()=>window.sample.statements),[])
   await balance.first().click()
   const copy=details.getByRole('button',{name:'Скопіювати звірку'})
   await copy.waitFor()
   assert.equal(await details.locator('li').count(),4)
   assert.equal(await debtor.evaluate(()=>document.documentElement.scrollWidth),width)
   assert.ok(await details.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
   await shot(debtor,'statement-'+width)
   await copy.click()
   await details.getByText('Скопійовано').waitFor()
   const text=await debtor.evaluate(()=>window.sample.clip)
   if(role==='manager')assert.equal(await debtor.evaluate(()=>window.sample.itemWrite),true)
   assert.match(text,/Замовлення №109 від 10\.12\.2026[\s\S]*Чек №1607[\s\S]*Загальний борг — 1\s450,00/)
   assert.doesNotMatch(text,/private/)
   await balance.nth(1).click()
   await details.getByText('Без розподілу за чеками').waitFor()
   assert.equal(await details.count(),1)
   await debtor.evaluate(()=>{window.sample.blockCopy=true})
   await copy.click()
   const manual=details.getByRole('textbox')
   await manual.waitFor()
   assert.match(await manual.inputValue(),/834,50/)
   await debtor.evaluate(()=>{window.sample.rows[1].debt_balance--;window.sample.clip='';window.sample.blockCopy=false})
   await copy.click()
   await details.getByRole('alert').waitFor()
   assert.equal(await debtor.evaluate(()=>window.sample.clip),'')
   assert.equal(await debtor.evaluate(()=>window.sample.writes.length+window.sample.changes.length),0)
   await debtor.close()
 }
 const page=await open('owner',1280)
 const btn=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'}).first()
 for(const width of [320,390,768,1366]){
   const ui=await open('cashier',width)
   if(width>=768)await ui.evaluate(()=>{document.documentElement.style.fontSize='120%'})
   const enter=ui.locator('[data-open-repayment]').nth(36)
   await enter.scrollIntoViewIfNeeded()
   await enter.focus()
   await enter.evaluate(el=>el.addEventListener('click',()=>{window.place=el.getBoundingClientRect().top},{capture:true,once:true}))
   await enter.click()
   await ui.getByLabel('Сума погашення, грн').fill('1')
   const given=ui.getByLabel('Отримано готівкою')
   await given.fill('5')
   await ui.evaluate(()=>{
     Object.defineProperty(visualViewport,'height',{configurable:true,value:385})
     visualViewport.dispatchEvent(new Event('resize'))
   })
   await ui.waitForFunction(()=>document.querySelector('[data-modal-layer]').style.height==='385px')
   await ui.waitForFunction(()=>{
     const footer=document.querySelector('[data-debt-footer]').getBoundingClientRect()
     const field=document.querySelector('[aria-label="Отримано готівкою"]').getBoundingClientRect()
     return footer.bottom<=385 && field.bottom<=footer.top && field.top>=0
   })
   assert.match(await ui.locator('[data-confirm-debt]').innerText(),/Погасити\s*1,00/)
   assert.ok(await ui.locator('[data-confirm-debt]').evaluate(el=>el.contains(document.elementFromPoint(el.getBoundingClientRect().left+8,el.getBoundingClientRect().top+9))))
   if(shots && width<=390)await ui.screenshot({clip:{x:0,y:0,width,height:385},path:path.join(shots,'keyboard-'+width+'.png'),animations:'disabled'})
   await ui.evaluate(()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'))})
   await btn(ui,'Скасувати').click()
   await ui.waitForFunction(()=>document.querySelectorAll('[data-open-repayment]')[36]===document.activeElement)
   await ui.waitForFunction(()=>Math.abs(window.place-document.activeElement.getBoundingClientRect().top)<5)
   assert.equal(await ui.evaluate(()=>window.sample.writes.length),0)
   await ui.close()
 }
 const waitClosed=p=>p.locator('[data-debt-dialog]').waitFor({state:'hidden'})
 const more=p=>btn(p,/Дії з боргом/)
 await shot(page,'debtors')
 await more(page).click()
 await btn(page,'Скоригувати борг').waitFor()
 assert.equal(await btn(page,'Скоригувати борг').evaluate(el=>el===document.activeElement),true)
 await page.keyboard.press('Escape')
 assert.equal(await more(page).getAttribute('aria-expanded'),'false')
 assert.equal(await more(page).evaluate(el=>el===document.activeElement),true)
 assert.deepEqual(await page.evaluate(()=>[window.sample.writes.length,window.sample.changes.length]),[0,0])
 const search=page.getByLabel('Пошук боржника')
 for (const term of ['7712345678','0000000115','Тестовий клієнт 115','129,00']){
   await search.fill(term)
   assert.equal(await page.locator('[data-debtor]').count(),1,term)
   await page.getByText('Тестовий клієнт 115',{exact:true}).waitFor()
   if (term==='7712345678') {
     assert.match(await page.locator('[data-debtor-match=exact]').textContent(),/Картка ··5678/)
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
 assert.equal((await amount.inputValue()).replace(/\s/g,' '),'1 450,00')
 await amount.fill('1450,01')
 assert(await page.locator('[data-confirm-debt]').isDisabled())
 await amount.fill('600,00')
 const received=page.getByLabel('Отримано готівкою')
 await received.fill('599,99')
 assert(await page.locator('[data-confirm-debt]').isDisabled())
 assert.match(await page.locator('[data-order-change]').innerText(),/Бракує\s*0,01/)
 await received.fill('1000')
 assert.match(await page.locator('[data-order-change]').innerText(),/Решта\s*400,00/)
 await shot(page,'debt-cash-change')
 await btn(page,'Термінал').click()
 assert.equal(await received.count(),0)
 await checkPaymentColor(page.locator('[data-confirm-debt]'))
 await shot(page,'partial')
 await page.locator('[data-confirm-debt]').dblclick()
 await waitClosed(page)
 assert.deepEqual(await page.evaluate(()=>window.sample.writes.map(w=>[w.amount,w.method,w.expected_debt])),[[60000,'card',145000]])
 await more(page).click()
 await btn(page,'Скоригувати борг').click()
 await page.getByLabel('Новий залишок боргу, грн').fill('800,25')
 assert(await btn(page,'Перевірити зміни').isDisabled())
 await page.getByLabel('Причина коригування').fill('Звірено початковий борг за актом СТО')
 await btn(page,'Перевірити зміни').dblclick()
 assert.equal(await page.evaluate(()=>window.sample.changes.length),0)
 await shot(page,'adjust')
 await btn(page,'Назад').click()
 assert.equal(await page.evaluate(()=>window.sample.changes.length),0)
 await btn(page,'Перевірити зміни').click()
 await btn(page,'Підтвердити коригування').click()
 await waitClosed(page)
 assert.deepEqual(await page.evaluate(()=>window.sample.changes.map(w=>[w.expected_debt,w.debt_balance])),[[85000,80025]])
 await search.fill('2977123456787')
 await btn(page,'Погасити').click()
 await page.locator('[data-confirm-debt]').click()
 await waitClosed(page)
 assert.equal(await page.evaluate(()=>window.sample.rows[0].debt_balance),0)
 await search.fill('')
 await page.waitForFunction(()=>document.querySelectorAll('[data-debtor]').length===114)
 await btn(page,'Погасити').click()
 await amount.fill('200')
 await page.evaluate(()=>{window.sample.rows[1].debt_balance-=400})
 await page.locator('[data-confirm-debt]').click()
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
 await page.getByRole('navigation').getByRole('link',{name:'Клієнти',exact:true}).click()
 await page.locator('[data-debtors]').waitFor({state:'detached'})
 await page.close()
 for(const width of [320,768]){
   const p=await open('owner',width)
   await p.evaluate(()=>{window.sample.rows[0].debt_balance=2147483647;window.sample.rows[0].full_name='МайстерняДужеДовгаНазваБезПробілів'.repeat(2)})
   await btn(p,'Оновити борги').click()
   const first=p.locator('[data-debtor]').first()
   await first.getByText(/МайстерняДужеДовгаНазва/).waitFor()
   assert(await first.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
   assert.equal(await p.locator('[data-debt-balance]').evaluateAll(els=>new Set(els.slice(0,3).map(el=>el.getBoundingClientRect().right)).size),1)
   await more(p).click()
   await btn(p,'Скоригувати борг').click()
   await p.getByLabel('Новий залишок боргу, грн').waitFor()
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
   await btn(p,'Скасувати').click()
   assert.deepEqual(await p.evaluate(()=>[window.sample.writes.length,window.sample.changes.length]),[0,0])
   await p.close()
 }
 for(const [role,width] of [['cashier',375],['manager',320]]){
   const p=await open(role,width)
   await btn(p,'Погасити').waitFor()
   assert.equal(await p.getByRole('button',{name:/Дії з боргом/}).count(),0)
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
     await btn(p,'Відкрити зміну').dblclick()
     assert.equal(await p.evaluate(()=>window.sample.writes.length),0)
   }
   await p.getByLabel('Сума погашення, грн').fill('25,50')
   await p.getByLabel('Отримано готівкою').fill('50')
   assert.match(await p.locator('[data-order-change]').innerText(),/Решта\s*24,50/)
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
   if(role==='manager')await shot(p,'phone-debt-cash')
   await btn(p,'Переказ').click()
   if(role==='cashier'){await checkPaymentColor(p.locator('[data-confirm-debt]'));await shot(p,'phone-pay')}
   await p.evaluate(()=>{window.sample.lost=true})
   await p.locator('[data-confirm-debt]').click()
   await btn(p,'Звірити з касою').click()
   await p.getByText(/Борг змінився/).waitFor()
   assert.equal(await p.evaluate(()=>window.sample.writes.length),1)
   assert.equal(await p.evaluate(()=>window.sample.rows[0].debt_balance),142450)
   await p.close()
 }
 assert.deepEqual(errors,[])
 console.log('PASS 115 debtors, 2 pages, search, access, personal shift, partial/full repayment, edit with reason, stale, lost reply, retry, sidebar, 320/375/768/1280 px. No live writes.')
}finally{await browser?.close();await server.close()}
