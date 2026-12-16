// Actual order form; all services and storage belong to isolated browser contexts.
/* global fixture */
import { Buffer } from 'node:buffer'
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..')
const require=createRequire(path.join(root,'apps/web/package.json'))
const {createServer,transformWithEsbuild}=await import(pathToFileURL(require.resolve('vite')).href)
const {default:tailwindcss}=await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const mocks={
  '@/features/orders/orderApi':'export const orderApi=window.fixture.orders',
  '@/features/products/productApi':'export const productApi={search:async q=>({data:q==="oc-90"?[{id:"p1",name:"Фільтр оливи KNECHT OC90",sku:"OC 90",retail_price:32000,purchase_price:21000,qty_on_hand:5}]:q==="20011244B"?[{id:"p79025",matched_cross_number:"20011244B",name:"Сальник распредвала Lanos Elring 505.730",sku:"79025",retail_price:18000,purchase_price:9000,qty_on_hand:7},{id:"pc2001",name:"Сальник распредвала Ланос Corteco 20011244B",sku:"20011244B",retail_price:15000,purchase_price:8000,qty_on_hand:0}]:[]})}',
  // 25.11.2026: вставка з буфера — розпізнавання без платного ШІ, лише запис, що саме йому передали.
  '@/features/orders/orderCartScreenshot':'export const CART_TEXT_INSTRUCTION="TEXT";export async function recognizeCartScreenshot(file,instruction){fixture.recognized.push({type:file.type,size:file.size,instruction:instruction??"IMAGE"});return{rows:[{name:"Фільтр оливи",sku:"oc-90",qty:"2",buy_price:"150"},{name:"Колодки дискові",sku:"XYZ-77",qty:"1",buy_price:"900"}],skipped:0}}',
  '@/features/customers/customerApi':'export const customerApi=window.fixture.customers',
  '@/features/customers/customerVehiclesApi':'export const customerVehiclesApi=window.fixture.vehicles',
  '@/features/suppliers/supplierApi':'export const supplierApi={list:async()=>({data:fixture.suppliers??[]}),create:({name})=>new Promise(resolve=>{(fixture.creating??=[]).push(name);fixture.link=()=>resolve({data:{name,id:"technics"}})})}',
  '@/features/admin/adminApi':'export const adminApi={getSettings:async()=>({data:{quick_percents:[]}})}',
  '@/features/admin/pricingApi':'export const pricingApi={autoRetail:()=>new Promise(resolve=>fixture.resolvePrice=resolve)}',
  // 30.11.2026: таблиця «Де є» читає товари постачальників — у сценарії клавіатури вони вигадані, в решті сценаріїв порожні.
  '@/lib/api':'export const api={get:p=>String(p).includes("search?q=WAIT900")?new Promise(resolve=>{(fixture.waiting??=[]).push(resolve)}):String(p).includes("search?q=DOWN900")?Promise.reject(new Error("offline")):String(p).includes("/supplier-offers/search")?Promise.resolve({data:(fixture.offersFor?fixture.offersFor(decodeURIComponent(String(p).split("q=")[1]||"")):null)??fixture.offers??[]}):String(p).includes("/supplier-offers/crosses")?Promise.resolve({data:{query:"",pending:false,crosses:(fixture.crossesFor?fixture.crossesFor(decodeURIComponent(String(p).split("q=")[1]||"")):null)??[]}}):new Promise((resolve,reject)=>fixture.vinRequests.push({resolve,reject}))}',
  '@/lib/vehicleOcr':'export const recognizeVehicleImage=()=>new Promise((resolve,reject)=>fixture.photoRequests.push({resolve,reject}))',
  '@/stores/authStore':'export const useAuthStore=select=>select({session:{user:{id:"staff",app_metadata:{tenant_id:"test"}}}})',
  '@/components/ui/Toast':'export const toast={error:m=>fixture.errors.push(m),warning:m=>fixture.warnings.push(m),success:m=>fixture.messages.push(m)};export function ToastContainer(){return null}',
  // Як у програмі: сторінку гортає блок <main> (Layout), а не вікно — від цього залежить закріплена нижня панель бланка.
  '@/components/Layout':'export function Layout({children,title,actions}){return <main id="app-main-scroll" style={{height:"100vh",overflowY:"auto"}}><h1>{title}</h1>{actions}{children}</main>}',
}
const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useLocation}from'react-router-dom';import Form from '/src/features/orders/OrderFormPage.tsx';import '/src/index.css';function Location(){return <div data-testid="location">{useLocation().pathname}</div>}createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={[fixture.route]}><Location/><Routes><Route path='/orders/new' element={<Form/>}/><Route path='/orders/:id/edit' element={<Form/>}/><Route path='*' element={<p>Saved destination</p>}/></Routes></MemoryRouter>);`
const bootstrap=`
window.forsageDesktop={};window.fixture={recognized:[],errors:[],warnings:[],messages:[],writes:[],lookups:[],photoRequests:[],vinRequests:[],mode:window.testMode??'normal',route:window.testRoute??'/orders/new'};
const a={id:'a',full_name:'Перший клієнт',phone:'111',debt_balance:0},b={id:'b',full_name:'Другий клієнт',phone:'222',debt_balance:0};
fixture.base={id:'order',status:'lead',updated_at:'r1',customer_id:'a',customer:a,vehicle_info:{make:'Old',model:'Original',vin:'OLDVIN'},total:10000,total_paid:0,items:[{id:'line',name:'Фільтр тестовий',sku:'W67',qty:2,sell_price:5000,buy_price:3000,source_type:'supplier',item_status:'pending',item_type:'product'}]};
if(fixture.mode==='supplier'){
  fixture.suppliers=[{id:'omega',name:'Омега'}]
  Object.assign(fixture.base.items[0],{supplier_id:'omega',name:'Фільтр тестовий (Омега)',sku:'W6789'})
  fixture.offers=['Омега','Автотехнікс'].map((supplier,i)=>({supplier,supplier_id:i?null:'omega',number:'W6789',external_id:'w'+i,name:'Фільтр тестовий',retail_price:5000+i*500,purchase_price:3000+i*500,total_qty:9,stock:[{warehouse:'Київ',qty:9,days_to_ship:1}]}))
  const saved=localStorage.getItem('test:saved')
  if(saved){fixture.base=JSON.parse(saved);fixture.suppliers.push({id:'technics',name:'Автотехнікс'})}
}
if(fixture.mode==='note'){
  Object.assign(fixture.base,{customer_id:null,customer:null,order_number:122,vehicle_info:{vin:'WVWZZZ1JZXW000001',draft_note:{name:'Микола',phone:'0970000000'}},
    comment:'Самовивіз',items:[{id:'lamp',name:'Лампа',qty:1},{id:'filter',name:'Фільтр',qty:1}]})
}
if(fixture.mode==='deposit'){
  Object.assign(fixture.base,{ total_amount:40000, discount_amount:2000, total_paid:5000 })
  Object.assign(fixture.base.items[0], {name:'Стартер QA',product_id:'warehouse-qa',sell_price:15000,core_deposit_amount:5000,source_type:'warehouse'})
}
fixture.customers={list:async params=>({data:params?.search?[a,b].filter(c=>c.phone.includes(params.search)||c.full_name.includes(params.search)):[a,b]}),get:id=>new Promise(resolve=>fixture.resolveCustomer=()=>resolve({data:id==='a'?a:b}))};
fixture.vehicles={list:id=>id==='a'?new Promise(resolve=>fixture.resolveOldVehicle=()=>resolve({data:[{id:'old',customer_id:'a',brand:'Old',model:'Original',vin:'OLDVIN'}]})):Promise.resolve({data:[{id:'new',customer_id:'b',brand:'New',model:'Current',vin:'NEWVIN'}]})};
// 05.12.2026 (пакет 171): покинутий новий бланк при відкритті сам записується чернеткою. У сценаріях відновлення головний ПК
// «недоступний» для цього запису — бланк відкривається з покинутими рядками, як і раніше; запис чернетки — окремий сценарій «autodraft».
fixture.autoDrafts=[];
fixture.orders={get:async()=>({data:structuredClone(fixture.base)}),create:body=>String(body.operation_id??'').startsWith('auto-draft-')&&fixture.mode!=='autodraft'?(fixture.autoDrafts.push(body),Promise.reject(Error('Hub unavailable'))):fixture.save(undefined,body),update:(id,body)=>fixture.save(id,body),updateStatus:async()=>{throw Error('Unexpected activation')},getSaveResult:async(op,id)=>{fixture.lookups.push({op,id});if(fixture.mode==='offline')throw Error('Hub unavailable');return JSON.parse(localStorage.getItem('test:saved')??'null')}};
fixture.save=async(id,body)=>{fixture.writes.push({id,body});await new Promise(r=>setTimeout(r,40));if(fixture.mode==='conflict')throw Error('Замовлення змінив інший працівник');if(fixture.mode==='offline')throw Error('Reply unavailable');const saved={...fixture.base,...body,id:id??'created',updated_at:'r2'};localStorage.setItem('test:saved',JSON.stringify(saved));if(fixture.mode==='lost')throw Error('Reply lost');return {data:saved}};
fixture.key='forsage:order-form:v1:test:staff:'+(fixture.route.includes('/edit')?'order':'new')+':';
if(window.testMode==='keys'){localStorage.setItem('test:seeded','1');fixture.crossesFor=q=>/zz-?900/i.test(q)?[{code:'YY-100',brand:'ANALOGBRAND',replacement_type:null,ours:[],supplier:[{external_id:'y1',number:'YY-100',brand:'ANALOGBRAND',name:'Сайлентблок аналог s',image_url:null,retail_price:38000,purchase_price:27000,total_qty:4,supplier:'Омега',supplier_id:'s1',stock:[{warehouse:'Львів 2',city:null,qty:4,days_to_ship:1}]}]},{code:'0',brand:'ZEROBRAND',replacement_type:null,ours:[],supplier:[{external_id:'z0',number:'0',brand:'ZEROBRAND',name:'Товар без номера s',image_url:null,retail_price:10000,total_qty:9,supplier:'Автотехнікс',supplier_id:'s3',stock:[{warehouse:'Київ',city:null,qty:9,days_to_ship:1}]}]}]:null;fixture.offers=[{supplier:'GPL',supplier_id:'s2',external_id:'g1',number:'ZZ-900',brand:'TESTBRAND',name:'Сайлентблок тестовий ZZ-900',image_url:null,retail_price:41000,purchase_price:30000,total_qty:3,product_id:null,stock:[{warehouse:'ПЛТВ',city:null,qty:3,days_to_ship:5}]},{supplier:'Омега',supplier_id:'s1',external_id:'1',number:'ZZ-900',brand:'TESTBRAND',name:'Сайлентблок тестовий ZZ-900',image_url:null,retail_price:45000,total_qty:7,product_id:null,stock:[{warehouse:'Київ 1',city:'Київ',qty:7,days_to_ship:2}]}]}
if(!localStorage.getItem('test:seeded')){localStorage.setItem('test:seeded','1');if(window.testCorrupt)localStorage.setItem(fixture.key,'broken');else if(!fixture.route.includes('/edit'))localStorage.setItem(fixture.key,JSON.stringify({version:1,data:{items:[{name:'Фільтр тестовий',sku:'W67',qty:'2',sell_price:'50',buy_price:'30',supplier_id:'',source_type:'supplier'}],step:3}}));}
if(fixture.mode==='vehicle') {const draft=JSON.parse(localStorage.getItem(fixture.key));Object.assign(draft.data,{step:2,selectedCustomer:a,customerId:'a',showAddVehicle:true,newVehVin:'WVWZZZ1JZXW000001',newVehBrand:'Volkswagen',newVehModel:'Original',newVehYear:'2001',loadedVehicleInfo:{make:'Before',model:'Photo',vin:'BEFOREPHOTO'}});localStorage.setItem(fixture.key,JSON.stringify(draft));}
`
const server=await createServer({cacheDir:createSmokeCache(),configFile:false,root:path.join(root,'apps/web'),logLevel:'error',
  optimizeDeps:{entries:[],noDiscovery:true,include:['react','react/jsx-runtime','react/jsx-dev-runtime','react-dom','react-dom/client','react-router-dom','lucide-react','zustand','zustand/middleware','zustand/shallow']},
  esbuild:{jsx:'automatic'},resolve:{dedupe:['react','react-dom'],alias:{'@':path.join(root,'apps/web/src')}},server:{host:'127.0.0.1',port:0,hmr:false,watch:null},plugins:[tailwindcss(),{
  name:'order-recovery-fixture',enforce:'pre',resolveId(id){if(id==='virtual:order-recovery.tsx'||Object.hasOwn(mocks,id))return '\0'+id},
  async load(id){if(id==='\0virtual:order-recovery.tsx')return transformWithEsbuild(entry,'fixture.tsx',{loader:'tsx',jsx:'automatic'});let source=id.startsWith('\0')?mocks[id.slice(1)]:undefined;for(const[name,mock]of Object.entries(mocks))if(id.replaceAll('\\','/').replace(/\.tsx?$/,'').endsWith('/src/'+name.slice(2)))source=mock;if(source)return transformWithEsbuild(source,'mock.tsx',{loader:'tsx',jsx:'automatic'})},
  configureServer(server){server.middlewares.use('/order-recovery-test',async(_req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(await server.transformIndexHtml('/order-recovery-test','<html><body><div id="root"></div><script>'+bootstrap+'</script><script type="module" src="/@id/__x00__virtual:order-recovery.tsx"></script></body></html>'))})},
}]})
let browser
try{
  await server.listen();browser=await chromium.launch({headless:true});const base=server.resolvedUrls.local[0],errors=[],blocked=[]
  const setup=async(mode='normal',route='/orders/new',corrupt=false)=>{
    const page=await browser.newPage({viewport:{width:1400,height:1000}})
    page.on('pageerror',error=>{errors.push(error.message);console.error(error.message)})
    await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(base).origin?r.continue():(blocked.push(r.request().url()),r.abort()))
    await page.addInitScript(({mode,route,corrupt})=>{window.testMode=mode;window.testRoute=route;window.testCorrupt=corrupt},{mode,route,corrupt})
    await page.goto(base+'order-recovery-test')
    if(corrupt)await page.getByRole('alert').waitFor()
    else if(mode==='note')await page.locator('[data-order-draft-checklist]').waitFor()
    else await page.getByLabel('Кількість',{exact:true}).waitFor()
    return page
  }
  const save=p=>p.getByRole('button',{name:/^(Зберегти чернетку|Зберегти зміни)$/})
  const checkRegister = async (page, screen) => {
    const button = page.locator('[data-order-form-submit]')
    await button.waitFor()
    assert.ok(await button.isEnabled())
    await page.mouse.move(1, 1)
    await page.waitForFunction(() => {
      const control = document.querySelector('[data-order-form-submit]')
      return control && getComputedStyle(control).backgroundColor === 'rgb(255, 208, 0)' && getComputedStyle(control).color === 'rgb(0, 0, 0)'
    }, null, { timeout: 4000 })
    assert.ok(await button.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    if (shots) await page.screenshot({path:path.join(shots,'register-'+screen+'.png'),animations:'disabled'})
  }
  const phoneForm=await setup()
  await phoneForm.setViewportSize({width:375,height:812})
  await phoneForm.getByRole('button',{name:'Далі',exact:true}).last().click()
  await checkRegister(phoneForm,'phone')
  await phoneForm.close()
  const waitSaved=p=>p.waitForFunction(()=>document.querySelector('[data-testid=location]').textContent==='/orders/created'||document.querySelector('[data-testid=location]').textContent==='/orders/order')
  const changed=await setup('supplier','/orders/order/edit')
  const choice=changed.getByLabel('Джерело позиції 1')
  await choice.locator('option').filter({hasText:'Автотехнікс'}).waitFor({state:'attached'})
  assert.match(await choice.inputValue(),/Омега/)
  await choice.selectOption({index:await choice.evaluate(el=>[...el.options].findIndex(o=>o.text.includes('Автотехнікс')))})
  await changed.keyboard.press('Control+s')
  await changed.waitForFunction(()=>!!fixture.link)
  assert.equal(await changed.evaluate(()=>fixture.writes.length),0)
  await changed.evaluate(()=>fixture.link())
  await waitSaved(changed)
  assert.deepEqual(await changed.evaluate(()=>fixture.creating),['Автотехнікс'])
  assert.equal(await changed.evaluate(()=>fixture.writes.length),1)
  const savedLine=await changed.evaluate(()=>fixture.writes[0].body.items[0])
  assert.equal(savedLine.supplier_id,'technics')
  assert.equal(savedLine.name,'Фільтр тестовий')
  await changed.reload()
  await choice.locator('option[value^="offer:"]').filter({hasText:'Автотехнікс'}).waitFor({state:'attached'})
  assert.match(await choice.inputValue(),/Автотехнікс/)
  await choice.selectOption('supplier')
  await changed.locator('[data-order-line-supplier] input').first().fill('Техникс')
  await changed.waitForFunction(()=>document.querySelector('[data-order-line-source] select').value.includes('Автотехнікс'))
  await save(changed).click()
  await waitSaved(changed)
  assert.equal(await changed.evaluate(()=>fixture.writes[0].body.items[0].supplier_id),'technics')
  await changed.close()
  // Reformatting a selected SKU and typing it in the name must not run a second supplier search.
  const manualLine=await setup('supplier','/orders/order/edit')
  const source=manualLine.getByLabel('Джерело позиції 1')
  await source.locator('option').filter({hasText:'Автотехнікс'}).waitFor({state:'attached'})
  await manualLine.getByLabel(/^Продаж, грн/).fill('47,25')
  await manualLine.getByLabel(/^Закупка, грн/).fill('28,15')
  await source.selectOption({index:await source.evaluate(el=>[...el.options].findIndex(o=>o.text.includes('Автотехнікс')))})
  const skuInput=manualLine.locator('[data-order-line-sku]')
  await skuInput.fill('W-6789')
  await skuInput.press('Tab')
  const titleInput=manualLine.locator('input[data-order-line-name]')
  await titleInput.fill('W6789')
  await manualLine.getByRole('button',{name:'Оформити замовлення',exact:true}).click()
  await manualLine.waitForFunction(()=>!!fixture.link)
  await manualLine.evaluate(()=>fixture.link())
  await waitSaved(manualLine)
  const checkedLine=()=>manualLine.evaluate(()=>fixture.writes.map(w=>{
    const {name,sku,supplier_id,buy_price,sell_price}=w.body.items[0]
    return [name,sku,supplier_id,buy_price,sell_price]
  }))
  assert.deepEqual(await checkedLine(),[['W6789','W-6789','technics',2815,4725]])
  await manualLine.reload()
  await titleInput.fill('Важіль s (Автотехнікс)')
  await save(manualLine).click()
  await waitSaved(manualLine)
  await manualLine.reload()
  await titleInput.waitFor()
  await save(manualLine).click()
  await waitSaved(manualLine)
  assert.deepEqual(await checkedLine(),[['Важіль s (Автотехнікс)','W-6789','technics',2815,4725]])
  await manualLine.reload()
  await skuInput.fill('oc-90')
  await skuInput.press('Tab')
  await manualLine.waitForFunction(()=>document.querySelector('input[data-order-line-name]')?.value==='Фільтр оливи KNECHT OC90')
  assert.equal(await manualLine.getByLabel(/^Закупка, грн/).inputValue(),'210.00')
  assert.equal(await manualLine.getByLabel(/^Продаж, грн/).inputValue(),'320.00')
  await manualLine.close()
  const deposit=await setup('deposit','/orders/order/edit')
  await deposit.locator('[data-order-line-sum]').filter({hasText:/застава/}).first().waitFor()
  const rendered=await deposit.locator('body').innerText()
  assert.match(rendered, /застава\s+100[,.]00/)
  assert.match(rendered, /400[,.]00/)
  assert.match(rendered, /330[,.]00/)
  assert.match(await deposit.locator('[data-order-form-total]').innerText(), /До сплати:\s*330[,.]00/)
  assert.match(await deposit.locator('[data-order-lines-title]').innerText(), /1 поз\. · к-сть 2/)
  if(shots)await deposit.screenshot({path:path.join(shots,'order-with-deposit.png')})
  await deposit.close()
  // The draft is a source list. Checking a line never inserts a product or attaches a contact.
  const note=await setup('note','/orders/new?draftId=order')
  const checklist=note.locator('[data-order-draft-checklist]')
  const sourceButton=checklist.getByRole('button',{name:/Чернетка/})
  assert.equal(await sourceButton.getAttribute('aria-expanded'),'false')
  await sourceButton.click()
  assert.equal(await checklist.getByText('Микола · 0970000000').count(),1)
  assert.equal(await checklist.getByText('Самовивіз').count(),0)
  const header=note.locator('[data-order-form-header]')
  const verifyContact=async container=>{
    const text=await container.innerText()
    for(const value of ['Микола','0970000000','WVWZZZ1JZXW000001'])assert.ok(text.includes(value),value+' absent from visible order')
  }
  await verifyContact(header)
  await checklist.getByRole('checkbox',{name:'Лампа'}).check()
  assert.equal(await note.locator('[data-order-line]').count(),0)
  await checklist.getByRole('button',{name:'Додати до замовлення: Фільтр'}).click()
  assert.equal(await checklist.getByRole('button',{name:'Фільтр у замовленні'}).isDisabled(),true)
  assert.equal(await note.locator('[data-order-line]').count(),1)
  const sourceKey=await note.evaluate(()=>fixture.key+'draftId=order')
  await note.waitForFunction(key=>JSON.parse(localStorage.getItem(key))?.data.items.length===1,sourceKey)
  await note.evaluate(key=>{
    const cached=JSON.parse(localStorage.getItem(key))
    cached.data.manualContact={name:'',phone:''}
    localStorage.setItem(key,JSON.stringify(cached))
  },sourceKey)
  await note.reload()
  await checklist.getByText('2/2').waitFor()
  await verifyContact(header)
  assert.equal(await sourceButton.getAttribute('aria-expanded'),'false')
  await sourceButton.click()
  await note.setViewportSize({width:360,height:780})
  await note.locator('[data-order-phone-header]').waitFor()
  await verifyContact(note.locator('[data-order-phone-header]'))
  await checklist.getByText('Самовивіз').waitFor()
  assert.ok(await checklist.evaluate(panel=>panel.getBoundingClientRect().bottom<=document.querySelector('[data-order-phone-header]').getBoundingClientRect().top))
  assert.ok(await note.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
  if(shots)await note.screenshot({path:path.join(shots,'order-note-phone.png')})
  await checklist.getByRole('button',{name:/Чернетка/}).click()
  assert.equal(await checklist.getByRole('checkbox').count(),0)
  await note.setViewportSize({width:1400,height:900})
  await note.locator('[data-order-form-total]').waitFor()
  await checklist.getByRole('button',{name:/Чернетка/}).click()
  if(shots)await note.screenshot({path:path.join(shots,'order-note-desktop.png')})
  await save(note).click();await waitSaved(note)
  assert.deepEqual(await note.evaluate(()=>fixture.writes.map(({id,body})=>[id??null,body.customer_id,body.parent_draft_id,body.vehicle_info,body.items.map(row=>row.name)])),
    [[null,null,'order',{vin:'WVWZZZ1JZXW000001',draft_contact:{name:'Микола',phone:'0970000000'}},['Фільтр']]])
  await note.close()
  console.log('PASS: draft checklist survives reload, stays above the phone editor, and saves only added lines')
  const durable=await setup()
  await durable.getByLabel('Кількість',{exact:true}).fill('98')
  await durable.waitForFunction(()=>JSON.parse(localStorage.getItem(fixture.key)).data.items[0].qty==='98')
  await durable.evaluate(()=>sessionStorage.clear());await durable.reload()
  assert.equal(await durable.getByLabel('Кількість',{exact:true}).inputValue(),'98')
  await save(durable).evaluate(button=>{button.click();button.click()});await waitSaved(durable)
  assert.deepEqual(await durable.evaluate(()=>fixture.writes.map(w=>w.body.items[0].qty)),[98])
  assert.equal(await durable.evaluate(()=>localStorage.getItem(fixture.key)),null);await durable.close()
  // 05.12.2026 (пакет 171): головний ПК на зв'язку — покинутий новий бланк стає чернеткою, «+» відкриває чистий бланк.
  const drafted=await browser.newPage({viewport:{width:1400,height:1000}})
  drafted.on('pageerror',error=>{errors.push(error.message);console.error(error.message)})
  await drafted.route('**/*',r=>new URL(r.request().url()).origin===new URL(base).origin?r.continue():(blocked.push(r.request().url()),r.abort()))
  await drafted.addInitScript(()=>{window.testMode='autodraft';window.testRoute='/orders/new'})
  await drafted.goto(base+'order-recovery-test')
  await drafted.waitForFunction(()=>fixture.writes.length===1&&localStorage.getItem(fixture.key)===null)
  await drafted.getByRole('button',{name:'Новий рядок'}).waitFor()
  await drafted.locator('[data-order-line]').waitFor({state:'detached'})
  assert.equal(await drafted.getByLabel('Кількість',{exact:true}).count(),0)
  assert.deepEqual(await drafted.evaluate(()=>{const w=fixture.writes[0];return {id:w.id??null,source:w.body.source,status:w.body.initial_status??null,name:w.body.items[0].name,qty:w.body.items[0].qty,op:/^auto-draft-/.test(w.body.operation_id)}}),{id:null,source:'mobile_draft',status:null,name:'Фільтр тестовий',qty:2,op:true})
  assert.ok(await drafted.evaluate(()=>fixture.messages.some(m=>m.includes('Чернетки'))))
  console.log('PASS: an abandoned new form is written as a draft and the form opens clean');await drafted.close()
  const lost=await setup('lost');await save(lost).click();await waitSaved(lost)
  assert.equal(await lost.evaluate(()=>fixture.writes.length),1);assert.equal(await lost.evaluate(()=>fixture.lookups.length),1);await lost.close()
  const offline=await setup('offline');await offline.getByLabel('Кількість',{exact:true}).fill('7');await save(offline).click()
  await offline.waitForFunction(()=>fixture.lookups.length===1)
  assert.equal(await offline.getByLabel('Кількість',{exact:true}).isDisabled(),true)
  await offline.evaluate(()=>sessionStorage.clear());await offline.reload()
  await offline.getByRole('button',{name:'Перевірити збереження',exact:true}).waitFor()
  assert.equal(await offline.getByLabel('Кількість',{exact:true}).inputValue(),'7')
  assert.equal(await offline.getByLabel('Кількість',{exact:true}).isDisabled(),true)
  await offline.evaluate(()=>{fixture.mode='normal';localStorage.setItem('test:saved',JSON.stringify({...fixture.base,id:'created'}))})
  await offline.getByRole('button',{name:'Перевірити збереження',exact:true}).click();await waitSaved(offline)
  assert.equal(await offline.evaluate(()=>fixture.writes.length),0);await offline.close()
  const absent=await setup('offline');await save(absent).click();await absent.waitForFunction(()=>fixture.lookups.length===1)
  await absent.evaluate(()=>fixture.mode='normal');await absent.getByRole('button',{name:'Перевірити збереження',exact:true}).click()
  await absent.waitForFunction(()=>!document.querySelector('fieldset').disabled)
  assert.equal(await absent.getByLabel('Кількість',{exact:true}).inputValue(),'2')
  await save(absent).click();await waitSaved(absent);assert.equal(await absent.evaluate(()=>fixture.writes.length),2);await absent.close()
  const corrupt=await setup('normal','/orders/new',true)
  assert.match(await corrupt.getByRole('alert').innerText(),/не перезаписано/)
  assert.equal(await corrupt.evaluate(()=>localStorage.getItem(fixture.key)),'broken');assert.equal(await corrupt.evaluate(()=>fixture.writes.length),0);await corrupt.close()
  const edit=await setup('normal','/orders/order/edit')
  await edit.getByRole('button',{name:'Змінити клієнта',exact:true}).click()
  await edit.getByRole('button',{name:/Другий клієнт/}).click()
  await edit.waitForFunction(()=>document.body.textContent.includes('New Current'))
  await edit.evaluate(()=>{fixture.resolveCustomer();fixture.resolveOldVehicle()})
  await edit.getByLabel('Кількість',{exact:true}).fill('5');await save(edit).click();await waitSaved(edit)
  assert.deepEqual(await edit.evaluate(()=>fixture.writes.map(w=>({customer:w.body.customer_id,vin:w.body.vehicle_info.vin,version:w.body.expected_updated_at,qty:w.body.items[0].qty}))),[{customer:'b',vin:'NEWVIN',version:'r1',qty:5}]);await edit.close()
  const conflict=await setup('conflict','/orders/order/edit');await conflict.getByLabel('Кількість',{exact:true}).fill('11');await save(conflict).click()
  await conflict.waitForFunction(()=>fixture.errors.some(e=>e.includes('інший працівник')))
  assert.equal(await conflict.getByLabel('Кількість',{exact:true}).inputValue(),'11');await conflict.reload()
  assert.equal(await conflict.getByLabel('Кількість',{exact:true}).inputValue(),'11')
  assert.equal(await conflict.evaluate(()=>JSON.parse(localStorage.getItem(fixture.key)).data.loadedOrderVersion),'r1');await conflict.close()
  const price=await setup()
  await price.getByLabel('Націнка позиції 1',{exact:true}).selectOption('table')
  await price.waitForFunction(()=>typeof fixture.resolvePrice==='function')
  await price.getByLabel('Продаж, грн',{exact:true}).fill('75')
  await price.evaluate(()=>fixture.resolvePrice({data:{retail_price:9000}}))
  await save(price).click();await waitSaved(price)
  assert.equal(await price.evaluate(()=>fixture.writes[0].body.items[0].sell_price),7500);await price.close()
  const vehicle=await setup('vehicle')
  const photo=p=>p.locator('input[type=file][capture]').setInputFiles({name:'vin.png',mimeType:'image/png',buffer:Buffer.from('mock photo')})
  const decode=p=>p.getByRole('button',{name:/Декодувати/})
  const vinPage=await setup('vehicle')
  await vinPage.context().setOffline(true)
  for (const label of ['Марка / Бренд','Модель','Рік випуску']) await vinPage.getByLabel(label,{exact:true}).fill('')
  await vinPage.getByLabel('VIN-код (17 знаків)').fill('WDF63960513000001')
  await decode(vinPage).click()
  assert.equal(await vinPage.getByLabel('Марка / Бренд').inputValue(),'Mercedes-Benz')
  assert.equal(await vinPage.getByLabel('Модель',{exact:true}).inputValue(),'Vito')
  assert.equal(await vinPage.getByLabel('Рік випуску').inputValue(),'')
  if(shots)await vinPage.screenshot({path:path.join(shots,'vin-pc.png')})
  await vinPage.getByLabel('Модель',{exact:true}).fill('Vito 111')
  await decode(vinPage).click()
  assert.equal(await vinPage.getByLabel('Модель',{exact:true}).inputValue(),'Vito 111')
  assert.equal(await vinPage.evaluate(()=>fixture.vinRequests.length),0)
  await vinPage.close()
  await photo(vehicle);await vehicle.waitForFunction(()=>fixture.photoRequests.length===1)
  await vehicle.getByLabel('Модель',{exact:true}).fill('Manually corrected')
  await vehicle.evaluate(()=>fixture.photoRequests[0].resolve({vin:'OTHER',make:'Wrong',model:'Stale',year:1990}))
  await vehicle.waitForTimeout(150)
  assert.equal(await vehicle.getByLabel('Модель',{exact:true}).inputValue(),'Manually corrected','late photo must not replace manual model')
  assert.equal(await vehicle.getByLabel('VIN-код (17 знаків)').inputValue(),'WVWZZZ1JZXW000001')
  await save(vehicle).click();await waitSaved(vehicle)
  assert.equal(await vehicle.evaluate(()=>fixture.writes[0].body.vehicle_info.model),'Manually corrected')
  await vehicle.close()
  // A later photo wins even when earlier recognition completes/errors out of order.
  const latest=await setup('vehicle')
  await photo(latest);await photo(latest);await latest.waitForFunction(()=>fixture.photoRequests.length===2)
  await latest.evaluate(()=>fixture.photoRequests[0].reject(Error('obsolete photo error')))
  await latest.waitForTimeout(100)
  assert.equal(await latest.getByText('Розпізнавання…',{exact:true}).count(),1)
  assert.equal(await latest.evaluate(()=>fixture.errors.length),0)
  await latest.evaluate(()=>fixture.photoRequests[1].resolve({vin:'WVWZZZ1JZXW000002',make:'Confirmed brand',model:'New photo',year:2015}))
  await latest.waitForFunction(()=>document.querySelector('input[placeholder="Rio"]').value==='New photo')
  assert.equal(await latest.getByLabel('Марка / Бренд').inputValue(),'Confirmed brand','VIN prefix hint must not replace recognized brand')
  await latest.getByLabel('Модель',{exact:true}).fill('After OCR correction')
  await latest.getByLabel('Рік випуску').fill('2016')
  await save(latest).click();await waitSaved(latest)
  assert.deepEqual(await latest.evaluate(()=>fixture.writes[0].body.vehicle_info),{vin:'WVWZZZ1JZXW000002',make:'Confirmed brand',model:'After OCR correction',year:2016})
  await latest.close()
  const outOfOrder=await setup('vehicle')
  await photo(outOfOrder);await photo(outOfOrder)
  await outOfOrder.waitForFunction(()=>fixture.photoRequests.length===2)
  await outOfOrder.evaluate(()=>fixture.photoRequests[1].resolve({vin:'CURRENTVIN',make:'Current',model:'Latest'}))
  await outOfOrder.waitForFunction(()=>document.querySelector('input[placeholder="Rio"]').value==='Latest')
  await outOfOrder.evaluate(()=>fixture.photoRequests[0].resolve({vin:'STALEVIN',make:'Old',model:'Obsolete'}))
  await outOfOrder.waitForTimeout(100)
  assert.equal(await outOfOrder.getByLabel('Модель',{exact:true}).inputValue(),'Latest');await outOfOrder.close()
  // Every manually edited vehicle field invalidates in-flight decoding, including edit-and-revert.
  for(const [label,value]of [['VIN-код (17 знаків)','WVWZZZ1JZXW000003'],['Марка / Бренд','Manual brand'],['Модель','Manual model'],['Рік випуску','2020']]){
    const edited=await setup('vehicle');await decode(edited).click();await edited.waitForFunction(()=>fixture.vinRequests.length===1)
    await edited.getByLabel(label,{exact:true}).fill(value)
    await edited.evaluate(()=>fixture.vinRequests[0].resolve({data:{make:'Stale make',model:'Stale model',year:'1990'}}))
    await edited.waitForTimeout(100);assert.equal(await edited.getByLabel(label,{exact:true}).inputValue(),value)
    assert.equal(await edited.getByLabel('Модель',{exact:true}).inputValue(),label==='Модель'?value:'Original')
    assert.equal(await decode(edited).isDisabled(),false);await edited.close()
  }
  // Cancel suppresses stale errors and successful OCR does not replace the chosen car until saved.
  const cancelled=await setup('vehicle');await photo(cancelled);await cancelled.waitForFunction(()=>fixture.photoRequests.length===1)
  await cancelled.getByRole('button',{name:'Скасувати',exact:true}).click()
  await cancelled.evaluate(()=>fixture.photoRequests[0].reject(Error('late cancelled error')))
  await cancelled.waitForTimeout(100);assert.equal(await cancelled.evaluate(()=>fixture.errors.length),0)
  await cancelled.getByRole('button',{name:/^(Додати авто|Додати новий автомобіль)$/}).click();await photo(cancelled)
  await cancelled.waitForFunction(()=>fixture.photoRequests.length===2)
  await cancelled.evaluate(()=>fixture.photoRequests[1].resolve({vin:'NOTSELECTED',make:'Photo',model:'Preview'}))
  await cancelled.waitForFunction(()=>document.querySelector('input[placeholder="Rio"]').value==='Preview')
  await cancelled.getByRole('button',{name:'Скасувати',exact:true}).click()
  await save(cancelled).click();await waitSaved(cancelled)
  assert.equal(await cancelled.evaluate(()=>fixture.writes[0].body.vehicle_info.vin),'BEFOREPHOTO');await cancelled.close()
  const switched=await setup('vehicle');await photo(switched);await switched.waitForFunction(()=>fixture.photoRequests.length===1)
  await switched.getByRole('button',{name:'Змінити клієнта',exact:true}).click()
  await switched.getByRole('button',{name:/Другий клієнт/}).click()
  await switched.waitForFunction(()=>document.body.textContent.includes('New Current'))
  await switched.evaluate(()=>fixture.photoRequests[0].resolve({vin:'WRONGCLIENT',make:'Wrong',model:'Old photo'}))
  await save(switched).click();await waitSaved(switched)
  assert.equal(await switched.evaluate(()=>fixture.writes[0].body.customer_id),'b')
  assert.equal(await switched.evaluate(()=>fixture.writes[0].body.vehicle_info.vin),'NEWVIN');await switched.close()
  const savedDuringRead=await setup('vehicle');await photo(savedDuringRead)
  await savedDuringRead.waitForFunction(()=>fixture.photoRequests.length===1)
  await save(savedDuringRead).click();await waitSaved(savedDuringRead)
  await savedDuringRead.evaluate(()=>fixture.photoRequests[0].resolve({vin:'LATE',make:'Late',model:'Unloaded'}))
  await savedDuringRead.waitForTimeout(100)
  assert.equal(await savedDuringRead.evaluate(()=>fixture.writes[0].body.vehicle_info.vin),'WVWZZZ1JZXW000001')
  assert.equal(await savedDuringRead.evaluate(()=>fixture.messages.some(m=>m.includes('LATE'))),false);await savedDuringRead.close()
  // 25.11.2026: Ctrl+V у вікні замовлення поза полями — текст розпізнається й розкладається по полях;
  // у поле вводу текст вставляється як завжди; картинка з буфера — як скриншот кошика.
  const pasted=await setup()
  await pasted.evaluate(()=>{const dt=new DataTransfer();dt.setData('text/plain','Фільтр оливи OC-90  2 шт  150 грн\nКолодки дискові XYZ-77  1 шт  900 грн');document.body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})
  await pasted.waitForFunction(()=>fixture.recognized.length===1)
  assert.deepEqual(await pasted.evaluate(()=>({type:fixture.recognized[0].type,instruction:fixture.recognized[0].instruction})),{type:'image/png',instruction:'TEXT'})
  await pasted.waitForFunction(()=>{const items=JSON.parse(localStorage.getItem(fixture.key))?.data?.items??[];return items.some(i=>i.product_id==='p1')&&items.some(i=>i.sku==='XYZ-77')})
  const placed=await pasted.evaluate(()=>JSON.parse(localStorage.getItem(fixture.key)).data.items.map(i=>({name:i.name,sku:i.sku,qty:i.qty,source:i.source_type,product:i.product_id??null,sell:i.sell_price,buy:i.buy_price})))
  assert.deepEqual(placed.slice(-2),[
    {name:'Фільтр оливи KNECHT OC90',sku:'OC 90',qty:'2',source:'warehouse',product:'p1',sell:'320.00',buy:'210.00'},
    {name:'Колодки дискові',sku:'XYZ-77',qty:'1',source:'supplier',product:null,sell:'0',buy:'900'}])
  assert.ok(await pasted.evaluate(()=>fixture.messages.some(m=>m.includes('з тексту')&&m.includes('на складі: 1'))))
  await pasted.getByLabel('Кількість',{exact:true}).first().evaluate(input=>{const dt=new DataTransfer();dt.setData('text/plain','Просто текст у полі');input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})
  await pasted.waitForTimeout(300)
  assert.equal(await pasted.evaluate(()=>fixture.recognized.length),1,'text pasted into a field is not recognized')
  await pasted.evaluate(()=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array([137,80,78,71])],'cart.png',{type:'image/png'}));document.body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})
  await pasted.waitForFunction(()=>fixture.recognized.length===2)
  assert.equal(await pasted.evaluate(()=>fixture.recognized[1].instruction),'IMAGE')
  await pasted.getByRole('button',{name:'Скрин або буфер'}).click()
  assert.equal(await pasted.getByRole('button',{name:'Вставити з буфера'}).count(),1)
  const rowsBefore=await pasted.locator('[data-order-line]').count()
  const [chooser]=await Promise.all([pasted.waitForEvent('filechooser'),pasted.getByRole('button',{name:'Скрин кошика'}).click()])
  assert.equal(chooser.isMultiple(),true)
  await chooser.setFiles(['cart-1.png','cart-2.png'].map(name=>({name,mimeType:'image/png',buffer:Buffer.from(name)})))
  await pasted.waitForFunction(before=>fixture.recognized.length===4 && document.querySelectorAll('[data-order-line]').length===before+4,rowsBefore)
  assert.deepEqual(await pasted.evaluate(()=>fixture.recognized.slice(2).map(photo=>photo.instruction)),['IMAGE','IMAGE'])
  assert.equal(await pasted.locator('[data-order-items-header] input[type=file]').inputValue(),'','same files can be selected again')
  await pasted.close()
  // 30.11.2026 (план замовлень, пакет А): новий бланк без миші. Курсор — у пошуку клієнта; Enter вибирає єдиного знайденого;
  // на складі порожньо — Enter бере перший рядок «Де є»; «Новий рядок» ставить курсор у назву; панель «Оформити» видно одразу.
  // Після ущільнення форма вміщується на більшості моніторів. Починаємо з низького вікна для перевірки прокрутки.
  // Empty comments and controls are now a single row. Keep the viewport shorter than the compact form.
  const keys=await browser.newPage({viewport:{width:1400,height:300}})
  keys.on('pageerror',error=>{errors.push(error.message);console.error(error.message)})
  await keys.route('**/*',r=>new URL(r.request().url()).origin===new URL(base).origin?r.continue():(blocked.push(r.request().url()),r.abort()))
  await keys.addInitScript(()=>{window.testMode='keys';window.testRoute='/orders/new'})
  await keys.goto(base+'order-recovery-test')
  await keys.locator('[data-order-customer-search]').waitFor()
  await keys.waitForFunction(()=>document.activeElement?.hasAttribute('data-order-customer-search'))
  const bar=keys.locator('[data-order-form-actions]')
  const barInView=()=>keys.evaluate(()=>{const r=document.querySelector('[data-order-form-actions]').getBoundingClientRect();const sc=document.getElementById('app-main-scroll');return{long:sc.scrollHeight>sc.clientHeight+200,top:Math.round(r.top),bottom:Math.round(r.bottom),height:Math.round(r.height),view:Math.round(sc.getBoundingClientRect().bottom),scroll:Math.round(sc.scrollTop)}})
  const atTop=await barInView()
  assert.ok(atTop.long,'the form is longer than the screen: '+JSON.stringify(atTop))
  assert.ok(atTop.scroll<=40&&atTop.top>=0&&atTop.bottom<=atTop.view,'the bar is visible without scrolling: '+JSON.stringify(atTop))
  assert.ok(atTop.height<=70,'the bar is one row high: '+JSON.stringify(atTop))
  assert.equal(await bar.getByRole('button',{name:'Оформити замовлення',exact:true}).isVisible(),true)
  await keys.setViewportSize({width:1400,height:800})
  const regularBar=await barInView()
  assert.ok(regularBar.top>=0 && regularBar.bottom<=regularBar.view && regularBar.height<=70)
  // Телефон клієнта набирається там, де стоїть курсор; один знайдений — Enter вибирає.
  await keys.keyboard.type('222');await keys.waitForFunction(()=>document.getElementById('root').innerText.includes('Другий клієнт')&&!document.getElementById('root').innerText.includes('Перший клієнт'))
  await keys.keyboard.press('Enter')
  await keys.waitForFunction(()=>!document.querySelector('[data-order-customer-search]')&&document.activeElement?.getAttribute('placeholder')?.startsWith('Артикул'))
  // У власній базі нічого, у постачальника є — Enter кладе рядок «під замовлення» з першого рядка «Де є».
  await keys.keyboard.type('ZZ-900')
  await keys.waitForFunction(()=>[...document.querySelectorAll('button[data-avail-pick]')].some(b=>b.offsetParent!==null))
  // 05.12.2026 (власник: «перевантажено… вбив каталожний номер — саме він і підтягується»): за номером — один стислий
  // Сам товар та підтверджені аналоги разом, без нульових номерів. Детальне порівняння лише на запит.
  await keys.locator('[data-search-rows]').getByText('ANALOGBRAND YY-100').waitFor()
  const focusBox=keys.locator('[data-order-search-table]')
  assert.equal(await focusBox.getAttribute('data-search-focus'),'exact')
  const focusText=(await focusBox.innerText()).replace(/\s+/g,' ')
  assert.match(focusText,/За номером.*TESTBRAND ZZ-900.*Сайлентблок тестовий.*GPL.*Омега.*410,00.*Аналоги.*YY-100/,'the item itself: '+focusText)
  for(const noise of['ZEROBRAND','ПЛТВ','Київ 1','дн.','Наш склад'])assert.equal(focusText.includes(noise),false,'the focused search is free of «'+noise+'»: '+focusText)
  assert.equal(await focusBox.locator('table').count(),0)
  if(shots)await keys.screenshot({path:path.join(shots,'order-search-focus-pc.png')})
  await keys.locator('[data-search-compare]').click()
  await keys.waitForFunction(()=>document.querySelector('[data-order-search-table]')?.textContent?.includes('YY-100'))
  await focusBox.locator('table').waitFor()
  for(const text of ['Наш склад','Омега','GPL']) assert.ok((await focusBox.locator('thead').textContent()).includes(text))
  await keys.setViewportSize({width:390,height:844})
  await focusBox.locator('tbody').getByText('Омега',{exact:true}).first().waitFor()
  assert.ok(await focusBox.evaluate(box=>box.scrollWidth<=box.clientWidth+1),'comparison fits a phone')
  await keys.setViewportSize({width:1400,height:800})
  assert.equal((await focusBox.innerText()).includes('дн.'),false,'the full table has no delivery terms either')
  await keys.locator('[data-search-close-comparison]').click()
  assert.equal(await focusBox.locator('table').count(),0)
  assert.equal(await keys.locator('input[placeholder^="Артикул"]').inputValue(),'ZZ-900')
  await keys.locator('input[placeholder^="Артикул"]').first().focus()
  await keys.keyboard.press('Enter')
  await keys.waitForFunction(()=>[...document.querySelectorAll('input[data-order-line-name]')].some(i=>i.value.includes('Сайлентблок тестовий')))
  assert.equal(await keys.evaluate(()=>document.activeElement?.getAttribute('placeholder')?.startsWith('Артикул')),true,'the cursor stays in the search for the next part')
  // 04.12.2026: Enter кладе найдешевшого постачальника (GPL 410 грн, хоч Омега й швидша); у рядку — список «Де взяти»
  // від найменшої ціни й підказка про швидший склад; вибір Омеги міняє ціну, дату й хвіст назви; хрестик стирає назву.
  const first=keys.locator('[data-order-line]').nth(0), src=first.locator('[data-order-line-source] select').first(), hint=first.locator('[data-order-line-source-hint]').first()
  assert.equal(await first.getByLabel(/^Продаж, грн/).inputValue(),'410.00')
  await checkRegister(keys,'pc')
  await keys.waitForFunction(()=>document.querySelectorAll('[data-order-line-source] select option').length>=3)
  const labels=await src.locator('option').allInnerTexts()
  // 05.12.2026 (власник: «склад, на якому є запчастина, без строків поставки — ми їх і так знаємо»): строків немає ні в списку, ні в підказці.
  // 05.12.2026 (пакет 169, власник: «Автотехнікс, Омега чи свій — один пункт, Київ, Дніпро не треба»): постачальник і ціни.
  assert.deepEqual(labels,['GPL · 410 грн · закупка 300 грн','Омега · 450 грн','Під замовлення — постачальника вкажу сам'],'sources: '+JSON.stringify(labels))
  assert.equal(await src.evaluate(el=>el.selectedOptions[0].textContent.startsWith('GPL')),true,'the chosen source is GPL')
  assert.equal(await hint.count(),0,'the cheapest source needs no hint')
  await src.selectOption({index:1})
  assert.equal(await first.getByLabel(/^Продаж, грн/).inputValue(),'450.00')
  assert.equal((await first.locator('input[data-order-line-name]').inputValue()) === 'Сайлентблок тестовий ZZ-900 TESTBRAND',true)
  assert.equal(await hint.innerText(),'Є дешевше на 40 грн: GPL')
  await src.selectOption({index:0})
  assert.equal((await first.locator('input[data-order-line-name]').inputValue()) === 'Сайлентблок тестовий ZZ-900 TESTBRAND',true)
  assert.equal(await src.evaluate(el=>el.selectedOptions[0].textContent.startsWith('GPL')),true)
  assert.equal(await first.locator('[data-order-line-supplier]').count(),0)
  assert.match(await first.locator('[data-offer-price]').innerText(),/410.*450/)
  if(shots)await keys.screenshot({path:path.join(shots,'order-line-source-pc.png')})
  await first.locator('[data-order-line-name-clear]').first().click()
  assert.equal(await first.locator('input[data-order-line-name]').inputValue(),'')
  assert.equal(await keys.evaluate(()=>document.activeElement===document.querySelectorAll('input[data-order-line-name]')[0]),true,'the cursor is in the cleared name')
  // 05.12.2026 (пакет 167): хрестик очищає весь рядок — товару, цін і складів постачальника в ньому більше немає.
  assert.equal(await first.getByLabel(/^Продаж, грн/).inputValue(),'0','the cross clears the prices too')
  assert.equal((await src.locator('option').allInnerTexts()).some(text=>text.includes('GPL')||text.includes('Омега')),false,'no supplier warehouses in a cleared line')
  await keys.keyboard.type('Сайлентблок тестовий вручну s')
  await keys.locator('input[placeholder^="Артикул"]').first().focus()
  await keys.waitForTimeout(300)
  assert.equal(await first.locator('input[data-order-line-name]').inputValue(),'Сайлентблок тестовий вручну s','a manual name is not rewritten')
  await keys.locator('input[placeholder^="Артикул"]').first().focus()
  // «Новий рядок» — курсор у назві нового рядка.
  await keys.getByRole('button',{name:'Новий рядок'}).click()
  await keys.waitForFunction(()=>{const all=[...document.querySelectorAll('input[data-order-line-name]')];return all.length===2&&document.activeElement===all[1]})
  await keys.keyboard.type('Втулка стабілізатора')
  // Пакет Б: клієнт і авто — одним рядком над пошуком; «Специфікації» на ПК немає.
  assert.match(await keys.locator('[data-order-form-header]').innerText(),/Другий клієнт[\s\S]*222/)
  assert.equal(await keys.getByRole('button',{name:'Змінити клієнта'}).isEnabled(),true)
  await keys.getByRole('button',{name:'Скрин або буфер'}).click()
  await keys.getByRole('button',{name:'Скрин кошика'}).waitFor()
  await keys.getByRole('button',{name:'Вставити з буфера'}).waitFor()
  await keys.keyboard.press('Escape')
  assert.equal(await keys.locator('[data-order-paste-clipboard]').count(),0)
  await keys.getByLabel('Дії із замовленням').click()
  await keys.getByRole('button',{name:'Відкинути незбережені правки'}).click()
  await keys.getByRole('button',{name:'Продовжити редагування'}).click()
  assert.equal(await keys.locator('[data-order-line]').count(),2)
  assert.equal(await keys.getByText('Специфікація замовлення').count(),0)
  // Закупку ввели — ціна продажу сама за сіткою; людина виправила — програма більше не чіпає.
  const manual=keys.locator('[data-order-line]').nth(1)
  await manual.getByLabel('Закупка, грн').fill('100');await manual.getByLabel('Кількість',{exact:true}).focus()
  await keys.waitForFunction(()=>typeof fixture.resolvePrice==='function');await keys.evaluate(()=>{fixture.resolvePrice({data:{retail_price:18000}});fixture.resolvePrice=null})
  await keys.waitForFunction(()=>document.querySelectorAll('[data-order-line]')[1].querySelector('[data-sell-auto]'))
  assert.equal(await manual.getByLabel(/^Продаж, грн/).inputValue(),'180')
  await manual.getByLabel(/^Продаж, грн/).fill('175');await manual.getByLabel('Закупка, грн').fill('120');await manual.getByLabel('Кількість',{exact:true}).focus()
  await keys.waitForTimeout(300)
  assert.equal(await keys.evaluate(()=>fixture.resolvePrice),null,'a manual price is not recalculated')
  assert.equal(await manual.getByLabel(/^Продаж, грн/).inputValue(),'175')
  assert.equal(await manual.locator('[data-sell-auto]').count(),0)
  // Панель лишається на місці посеред довгої сторінки й не виходить за екран у її кінці.
  await keys.setViewportSize({width:1400,height:480})
  await keys.evaluate(()=>document.getElementById('app-main-scroll').scrollTo(0,300));const middle=await barInView()
  assert.ok(middle.scroll>0&&middle.bottom<=middle.view&&middle.bottom>=middle.view-2,'the bar sticks to the bottom while scrolling: '+JSON.stringify(middle))
  await keys.evaluate(()=>{const sc=document.getElementById('app-main-scroll');sc.scrollTo(0,sc.scrollHeight)});const end=await barInView()
  assert.ok(end.top>=0&&end.bottom<=end.view,'the bar is inside the screen at the end: '+JSON.stringify(end))
  await keys.setViewportSize({width:1400,height:800})
  // Підказка «вкажіть закупку» стоїть під рядком і не зсуває його кнопки.
  // Третій рядок — без закупки: на ньому видно підказку.
  await keys.getByRole('button',{name:'Новий рядок'}).click();await keys.keyboard.type('Пильник s')
  await keys.waitForFunction(()=>document.querySelectorAll('input[data-order-line-name]').length===3)
  const rowLayout=await keys.evaluate(()=>{const name=[...document.querySelectorAll('input[data-order-line-name]')][2];const row=name.closest('[data-order-line]');const warn=row.querySelector('[data-order-line-price]');const trash=row.querySelector('button[aria-label^="Видалити позицію"]');return{warn:!!warn,warnTop:Math.round(warn?.getBoundingClientRect().top??0),nameTop:Math.round(name.getBoundingClientRect().top),trashTop:Math.round(trash.getBoundingClientRect().top)}})
  assert.ok(rowLayout.warn&&Math.abs(rowLayout.trashTop-rowLayout.nameTop)<=14&&rowLayout.warnTop>rowLayout.trashTop+10,'the warning is below the row, the row buttons stay in the row: '+JSON.stringify(rowLayout))
  // 30.11.2026 (власник: «вбиваємо артикул — і з бази підтягується назва… копіювати і вставляти артикули»).
  // Артикул зі словом-виробника в назві рядка → назва, виробник, постачальник і ціни з бази постачальників.
  await keys.evaluate(()=>{const w79={supplier:'Омега',supplier_id:null,external_id:'w79',number:'W79',brand:'MANN-FILTER',name:'Фільтр оливний двигуна RENAULT LOGAN',image_url:null,retail_price:31500,purchase_price:22000,total_qty:20,product_id:null,stock:[{warehouse:'Київ 6',city:'Київ',qty:5,days_to_ship:2}]};fixture.offerQueries=[];fixture.offersFor=q=>{fixture.offerQueries.push(q);return /w79/i.test(q)?[w79]:/QQ-404/.test(q)?[]:null}})
  await keys.getByRole('button',{name:'Новий рядок'}).click();await keys.keyboard.type('ман W79');await keys.keyboard.press('Enter')
  await keys.waitForFunction(()=>[...document.querySelectorAll('input[data-order-line-name]')].some(i=>i.value.startsWith('Фільтр оливний двигуна RENAULT LOGAN MANN-FILTER W79')))
  const named=keys.locator('[data-order-line]').last()
  assert.equal(await named.getByLabel(/^Продаж, грн/).inputValue(),'315.00')
  // 05.12.2026 (пакет 167): рядок за номером отримує ще й склад найдешевшого постачальника та закупку.
  assert.equal(await named.locator('input[data-order-line-name]').inputValue(),'Фільтр оливний двигуна RENAULT LOGAN MANN-FILTER W79 (Омега)')
  assert.equal(await named.getByLabel('Закупка, грн').inputValue(),'220.00')
  assert.ok(await keys.evaluate(()=>fixture.messages.some(m=>m.includes('Підставлено: Фільтр оливний двигуна RENAULT LOGAN'))))
  // 04.12.2026 (власник про сальник Corteco: «має брати інформацію з каси, не з сервера»): наша картка без залишку
  // стає рядком одразу — не товар постачальника і не аналог, що лежить на складі; про аналог програма каже.
  await keys.evaluate(()=>{const before=fixture.offersFor;fixture.offersFor=q=>/20011244/i.test(q)?[{supplier:'Омега',supplier_id:null,external_id:'c2001',number:'20011244B',brand:'CORTECO',name:'Ущільнювач вала ПОСТАЧАЛЬНИКА',image_url:null,retail_price:19900,purchase_price:12000,total_qty:9,product_id:null,stock:[{warehouse:'Київ 6',city:'Київ',qty:9,days_to_ship:2}]}]:before(q)})
  await keys.getByRole('button',{name:'Новий рядок'}).click();await keys.keyboard.type('Corteco 20011244B');await keys.keyboard.press('Enter')
  await keys.waitForFunction(()=>[...document.querySelectorAll('input[data-order-line-name]')].some(i=>i.value==='Сальник распредвала Ланос Corteco 20011244B'))
  const cardNames=await keys.locator('input[data-order-line-name]').evaluateAll(nodes=>nodes.map(n=>n.value))
  assert.equal(cardNames.some(n=>n.includes('ПОСТАЧАЛЬНИКА')||n.includes('Elring')),false,'neither the supplier row nor the analog replaces our card: '+JSON.stringify(cardNames))
  assert.ok(await keys.evaluate(()=>fixture.messages.some(m=>m.includes('Наша картка, під замовлення: Сальник распредвала Ланос Corteco 20011244B')&&m.includes('Аналог є на нашому складі (7 шт): Сальник распредвала Lanos Elring 505.730'))),'the shelf analog is named')
  // Звичайна назва словами нічого не шукає (рядок «Пильник s» вище лишився як був).
  assert.equal(await keys.evaluate(()=>fixture.offerQueries.some(q=>q.includes('Пильник'))),false)
  // Список артикулів, вставлений у поле пошуку: наш склад, постачальник і не знайдений — три позиції, без платного розпізнавання.
  const recognizedBefore=await keys.evaluate(()=>fixture.recognized.length)
  await keys.locator('input[placeholder^="Артикул"]').evaluate(input=>{const dt=new DataTransfer();dt.setData('text/plain','oc-90\nmann W79\nQQ-404');input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})
  await keys.waitForFunction(()=>fixture.warnings.some(m=>m.includes('Додано позицій: 3')))
  const lineNames=await keys.locator('input[data-order-line-name]').evaluateAll(nodes=>nodes.map(n=>n.value))
  assert.ok(lineNames.includes('Фільтр оливи KNECHT OC90'),'our own card from the list: '+JSON.stringify(lineNames))
  assert.equal(lineNames.filter(n=>n.startsWith('Фільтр оливний двигуна RENAULT LOGAN MANN-FILTER W79')).length,2,'the supplier row from the list: '+JSON.stringify(lineNames))
  assert.equal(lineNames.filter(n=>n==='QQ-404').length,1,'an unknown article stays as typed: '+JSON.stringify(lineNames))
  assert.ok(await keys.evaluate(()=>fixture.warnings.some(m=>m.includes('з нашого складу — 1')&&m.includes('від постачальників — 1')&&m.includes('не знайдено — 1'))))
  assert.equal(await keys.evaluate(()=>fixture.recognized.length),recognizedBefore,'a list of articles is not sent to the paid recognition')
  assert.equal(await keys.locator('input[placeholder^="Артикул"]').inputValue(),'','the pasted list does not stay in the search field')
  // 05.12.2026 (власник: «стрілочка зліва на початку вводу номенклатури — вибираю аналог, тоді й артикул міняється»):
  // стрілка стоїть перед назвою; список — аналоги номера рядка без «нульових» номерів; вибір міняє назву, артикул і ціну,
  // кількість лишається.
  const swap=keys.locator('[data-order-line]').nth(0), arrow=swap.locator('[data-order-line-analogs] > button')
  // 05.12.2026 (пакет 167): рядок вище очищено хрестиком; номер, вписаний в «Артикул / OEM», знову робить його товаром.
  await swap.locator('[data-order-line-sku]').fill('ZZ-900');await swap.getByLabel('Кількість',{exact:true}).focus()
  await keys.waitForFunction(()=>document.querySelector('input[data-order-line-name]').value === 'Сайлентблок тестовий ZZ-900 TESTBRAND')
  assert.equal(await swap.getByLabel(/^Продаж, грн/).inputValue(),'410.00','the number typed into the article field fills the cleared line again')
  await swap.getByLabel('Кількість',{exact:true}).fill('3')
  const arrowAt=await swap.evaluate(row=>{const a=row.querySelector('[data-order-line-analogs] > button').getBoundingClientRect(),n=row.querySelector('input[data-order-line-name]').getBoundingClientRect();return{right:Math.round(a.right),nameLeft:Math.round(n.left),dy:Math.round(Math.abs(a.top+a.height/2-n.top-n.height/2))}})
  assert.ok(arrowAt.right<=arrowAt.nameLeft&&arrowAt.dy<=4,'the arrow stands to the left of the name, in its row: '+JSON.stringify(arrowAt))
  assert.equal(await swap.locator('[data-order-line-sku]').inputValue(),'ZZ-900')
  await arrow.click()
  const analogList=swap.locator('[data-order-line-analog-list]')
  await analogList.locator('[data-order-line-analog]').first().waitFor()
  const analogText=(await analogList.innerText()).replace(/\s+/g,' ')
  assert.match(analogText,/Аналоги для ZZ-900: 1.*ANALOGBRAND YY-100.*Сайлентблок аналог s.*Омега.*380,00/,'the analog list: '+analogText)
  assert.equal(analogText.includes('ZEROBRAND')||analogText.includes('дн.'),false,'no zero numbers and no delivery terms: '+analogText)
  if(shots)await keys.screenshot({path:path.join(shots,'order-line-analogs-pc.png')})
  await analogList.locator('[data-order-line-analog]').first().click()
  assert.equal(await analogList.count(),0,'the list closes after the choice')
  assert.equal(await swap.locator('input[data-order-line-name]').inputValue(),'Сайлентблок аналог s ANALOGBRAND YY-100')
  assert.equal(await swap.locator('[data-order-line-sku]').inputValue(),'YY-100')
  assert.equal(await swap.getByLabel(/^Продаж, грн/).inputValue(),'380.00')
  assert.equal(await swap.getByLabel('Закупка, грн').inputValue(),'270.00')
  assert.equal(await swap.getByLabel('Кількість',{exact:true}).inputValue(),'3')
  // A late supplier reply must not overwrite the price entered after the article.
  const numberField=swap.locator('[data-order-line-sku]')
  const clientPrice=swap.getByLabel(/^Продаж, грн/)
  await numberField.fill('WAIT900');await numberField.press('Enter')
  await keys.waitForFunction(()=>fixture.waiting?.length)
  await clientPrice.fill('355')
  await keys.evaluate(()=>fixture.waiting.splice(0).forEach(resolve=>resolve({data:[{...fixture.offers[0],number:'WAIT900',name:'Повільна відповідь'}]})))
  await keys.waitForFunction(()=>document.querySelector('[data-order-line-name]').value.startsWith('Повільна відповідь'))
  assert.equal(await clientPrice.inputValue(),'355')
  await numberField.fill('DOWN900');await numberField.press('Enter')
  await swap.getByText(/Номер не перевірено/).waitFor()
  assert.equal(await swap.locator('input[data-order-line-name]').inputValue(),'DOWN900')
  assert.equal(await swap.getByLabel('Закупка, грн').inputValue(),'0')
  assert.equal(await swap.getByLabel('Кількість',{exact:true}).inputValue(),'3')
  assert.equal(await keys.evaluate(()=>fixture.writes.length),0);await keys.close()
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
  console.log('PASS: new form by keyboard (cursor in the customer search, Enter picks the only customer and the first where-is-it row, new line focuses its name), bottom bar sticks from the first screen in one row; clipboard text/image paste placed by article (stock vs supplier), field paste untouched; durable restart, double click/final quantity, lost reply, pending restart/check-only recovery, absent result retry, corrupt storage, late customer/garage response, stale version retained, manual price protected; vehicle OCR/decode manual corrections, out-of-order photos, stale errors, cancel, client switch, save/unmount, authoritative edited vehicle payload; no live services or DB.')
}finally{await browser?.close();await server.close()}
