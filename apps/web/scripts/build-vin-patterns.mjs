// Node 24 + tar, run from the repository root with the three original MVS ZIPs in a separate directory.
// node apps/web/scripts/build-vin-patterns.mjs <folder containing 2023.zip, 2024.zip and 2025.zip>
// Only aggregate codes are written. The order matters for duplicate registrations.
import { argv, platform } from 'node:process'
import { resolve, join } from 'node:path'
import {CAR_BRANDS} from '../src/features/orders/carCatalog.ts'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {writeFileSync} from 'node:fs'
import {once} from 'node:events'

if(!argv[2])throw Error('Specify the directory containing the three MVS archives')
const seen=new Set()
const counts=new Map()
for(const y of [2025,2024,2023]){
 const file=join(resolve(argv[2]),y+'.zip')
 const child=platform==='win32' ? spawn('tar.exe',['-xOf',file],{windowsHide:true}) : spawn('unzip',['-p',file])
 const ended=once(child,'close')
 const input=createInterface({input:child.stdout,crlfDelay:Infinity})
 let columns,good=0,rows=0
 const kinds={}
 for await(const row of input){
  const fields=row.replaceAll('"','').split(';')
  if(!columns){
   columns=fields
   if(!['VIN','BRAND','MODEL','KIND'].every(key=>columns.includes(key)))throw Error('Unknown column layout '+y)
   continue
  }
  if(columns.length!==fields.length)continue
  rows++
  const kind=fields[columns.indexOf('KIND')]
  kinds[kind]=(kinds[kind]??0)+1
  if(!['ЛЕГКОВИЙ','ВАНТАЖНИЙ','АВТОБУС'].includes(kind))continue
  const vin=fields[columns.indexOf('VIN')].trim().toUpperCase()
  if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)||/(.)\1{6}$/.test(vin)||seen.has(vin))continue
  const make=fields[columns.indexOf('BRAND')].trim()
  const model=fields[columns.indexOf('MODEL')].trim()
  if(!make||!model)continue
  seen.add(vin)
  const pattern=/^(WVW|WV1|WV2|WVG|WAU|VSS|TMB)/.test(vin)?vin.slice(0,8)+'*'+vin[10]:vin.slice(0,8)
  const key=[pattern,make,model].join('|')
  counts.set(key,(counts.get(key)??0)+1)
  good++
 }
 if((await ended)[0]!==0 || good===0)throw Error('Failed to read archive '+y)
 console.log(y,rows,good,counts.size,Object.entries(kinds).sort((a,b)=>b[1]-a[1]).slice(0,6))

}
const names = new Map(CAR_BRANDS.map(b=>[b.name.toUpperCase(),b.name]))
for(const make of 'BYD|Dodge|Acura|Buick|Chrysler|Cadillac|Lincoln|Ravon|RAM|MG|Isuzu|Haval|Polestar|Zeekr|Daihatsu|Lancia|JAC|Genesis|GMC|Saab|Cupra|DS|Rover|Datsun|Pontiac|Bentley|Maserati|Lifan|Daihatsu|Hummer|Suzuki|Hongqi|Aion|Maxus|Denza|NIO|XPeng|Changan|GAC|JMC|FAW|Chery|Vauxhall|Soueast|Dacia|Dongfeng|Lucid|Rivian|ГАЗ|УАЗ'.split('|'))names.set(make.toUpperCase(),make)
for(const [key,value] of Object.entries({'ВАЗ':'Lada','ЗАЗ':'ZAZ','ЗАЗ-DAEWOO':'ZAZ','SSANG YONG':'SsangYong','MERCEDES BENZ':'Mercedes-Benz','LAND-ROVER':'Land Rover'}))names.set(key,value)
const modelKey=s=>s.toUpperCase().replace(/[\s.-]/g,'')
const known=new Map(CAR_BRANDS.flatMap(b=>b.models.map(m=>[b.name+'|'+modelKey(m),m])))
function normalize(b,raw,vin=''){
 const make=names.get(b)
 let model=raw.trim().replace(/\s+/g,' ')
 if(!make||!model)return
 if(make==='BMW'){
  model=model.replace(/^([1-8])\s?\d{2}.*/, '$1 Series').replace(/^([XM][1-8])\b.*/,'$1')
  if(/^I[3-8]$/.test(model))model=model.toLowerCase()
 }
 if(make==='Mercedes-Benz'){
  if (/^W(D[BFX]|1V)63[89]/.test(vin)&&/^1\d\d\s?(CDI|D)?$/.test(model))model='VITO'
  if (/^W(D[BFX]|1V)90[1-7]/.test(vin)&&/^[2-5]\d\d\s?(CDI|D)?$/.test(model))model='SPRINTER'
  model=model.replace(/^(VITO|SPRINTER)\b.*/,'$1')
  model=model.replace(/^(SPRINTER|VITO|VIANO|GLE|GLK|GLC|ML|GLS|GL|GLA|CLA|CLS|G) ?\d.*$/,'$1')
    .replace(/^([ABCEGSV])[- ]?(\d{3}|CLASS).*$/, '$1-Class')
 }
 if(make==='Tesla')model=model.replace(/^(MODEL [3SXY]).*/,'$1')
 if(make==='Skoda')model=model.replace(/^(OCTAVIA|SUPERB|FABIA) (A[4578]|COMBI|TOUR|SCOUT|RS)\b.*/,'$1')
 if(make==='Lada')model=model.replace(/^(21\d\d)\d*.*/,'$1')
 if(make==='ZAZ')model=model.replace(/^1102.*/,'Tavria').replace(/^1103.*/,'Slavuta')
 if(make==='Renault'&&model==='MEGANE SCENIC')model='Scenic'
 if(make==='Volkswagen')model=model.replace(/^(LT|CRAFTER|CADDY|TIGUAN)\b.*/,'$1')
 if(make==='Audi')model=model.replace(/^(A\d|Q\d) (AVANT|QUATTRO|ALLROAD|E-TRON).*/,'$1')
 if(make==='Hyundai')model=model.replace(/^(SONATA|ELANTRA|ACCENT|TUCSON)\b.*/,'$1')
 if(make==='Kia'&&/^(E-)?NIRO\b/.test(model))model='NIRO'
 if(make==='Daewoo'&&model.startsWith('LANOS '))model='LANOS'
 if(vin.startsWith('Y6D')&&['Daewoo','ZAZ'].includes(make)){
  if(/^(LANOS\b|TF69Y)/.test(model))return 'ZAZ|Lanos'
  if(/^(SENS\b|TF698)/.test(model))return 'ZAZ|Sens'
 }
 model=model.replace(/ (STATION WAGON|CARAVAN|GTC|SPORTS TOURER|VARIANT|COMBI|PANORAMA|SEDAN|UNIVERSAL|HATCHBACK|WAGON|ESTATE|TOURING|4WD|AWD|4X4|CDI|HYBRID|PLUG-IN HYBRID|TSI|TDI|CRDI|[1-6][.,]\d)\b.*/,'')
 model=known.get(make+'|'+modelKey(model))??model.replace(/\b[A-Z]{4,}\b/g,s=>s[0]+s.slice(1).toLowerCase())
 if(!/^[A-Za-z0-9][A-Za-z0-9. +/-]{0,26}$/.test(model)||/^(?:OTHER|UNKNOWN|N\/A|MODEL|NA|0)$/i.test(model))return
 return make+'|'+model
}
function build(data){
 // Labels are make|model; '?' blocks an ambiguous series. The '*' suffix selects position 11.
 const groups=new Map()
 for(const [entry,count] of data){
  const [vin,b,m]=entry.split('|')
  const label=normalize(b,m,vin)??'?'
  for(const len of [3,5,6,7,8,10]){
   if(len>vin.length)continue
   const key=vin.slice(0,len)
   if(!groups.has(key))groups.set(key,new Map())
   const map=groups.get(key), choice=len===3?label.split('|')[0]:label
   map.set(choice,(map.get(choice)??0)+count)
  }
 }
 const byLabel=new Map(), chosen=new Map()
 for(const len of [3,5,6,7,8,10])for(const [key,map] of groups){
  if(key.length!==len)continue
  const [label,n]=[...map].sort((a,b)=>b[1]-a[1])[0]
  const total=[...map.values()].reduce((a,b)=>a+b,0)
  // Shorter codes need more independent vehicles and stronger agreement.
  const [min,threshold]=({3:[50,.995],5:[350,1],6:[100,.998],7:[40,.995],8:[8,.98],10:[12,.98]})[len]
  let parent
  for(let i=len-1;i>=5&&!parent;i--)parent=chosen.get(key.slice(0,i))
  const usable=label!=='?'&&n>=min&&n>=total*threshold
  const mixedPlatform=len===8&&/^(WVW|WV1|WV2|WVG|WAU|VSS|TMB)/.test(key)&&total>=40&&n<total*.95
  if(!usable && !mixedPlatform && (!parent||map.get(parent)===total||map.get(parent)>=total*.98))continue
  if(parent===label&&usable)continue
  const target=usable?label:'?'
  chosen.set(key,target)
  if(!byLabel.has(target))byLabel.set(target,[])
  byLabel.get(target).push(key)
 }
 return Object.fromEntries([...byLabel].sort().map(([label,keys])=>[label,keys.sort().join(' ')]))
}

const data = {
 source: 'МВС України, Відомості про транспортні засоби та їх власників, 2023–2025. Агреговані й нормалізовані коди. https://data.gov.ua/dataset/06779371-308f-42d7-895e-5a39833375f0 | CC BY 4.0 https://creativecommons.org/licenses/by/4.0/',
 codes: build(counts),
}
writeFileSync(join(import.meta.dirname,'../src/features/orders/vinPatterns.json'),JSON.stringify(data,null,1)+'\n')
