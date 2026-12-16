import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {restoreLookup,takeLookup,transferLookup} from './orderSearchMemory'

const key='forsage:order-form:v1:shop:staff:'
const item={name:'Mann s',sku:'W79',local_key:'input-1'}
const target={id:'draft-1',updated_at:'verified',customer_id:'client'}
const lookup={query:'W79',line:'input-1',field:'sell',selected:'p:2',limit:100,replacing:'input-1'}
const form={lookup,items:[{name:'',sku:''},item],activeCar:'second',customerId:'client'}

describe('resuming a search after a draft is assigned a persistent number',()=>{
  beforeEach(()=>{
    const cache=new Map<string,string>()
    vi.stubGlobal('sessionStorage',{
      getItem:(k:string)=>cache.get(k),setItem:(k:string,v:string)=>cache.set(k,v),removeItem:(k:string)=>cache.delete(k),
    })
  })
  afterEach(()=>vi.unstubAllGlobals())
  it('binds the search to tenant, manager, customer, version and order',()=>{
    transferLookup(key+'new:',target,form,[{id:'line-2'}])
    for (const other of ['shop:another','another:staff']) {
      expect(takeLookup('forsage:order-form:v1:'+other+':draft-1:',target)).toBeUndefined()
    }
    const name=key+'draft-1:'
    expect(takeLookup(name,{...target,id:'other'})).toBeUndefined()
    const first=takeLookup(name,target)
    expect(first?.activeCar).toBe('second')
    expect(first?.lookup).toEqual({...lookup,line:'line-2',replacing:'line-2'})
    expect(restoreLookup(first?.lookup,[{id:'line-1'},{id:'line-2'}])).toMatchObject({index:1,query:'W79',selected:'p:2',limit:100})
    expect(takeLookup(name,target)).toBeUndefined()
    for(const changed of [{updated_at:'new'},{customer_id:'other'}]){
      transferLookup(key+'new:',target,form,[{id:'line-2'}])
      expect(takeLookup(name,{...target,...changed})).toBeUndefined()
    }
  })
  it('never turns a missing replacement into an addition or restores an arbitrary field',()=>{
    expect(restoreLookup(lookup,[])).toBeNull()
    expect(restoreLookup({...lookup,query:'s'.repeat(501)},[item])).toBeNull()
    expect(restoreLookup({...lookup,field:'name]'},[item])?.field).toBeUndefined()
    transferLookup(key+'new:',target,form,[])
    expect(takeLookup(key+'draft-1:',target)?.lookup).toBeUndefined()
  })
  it('keeps a saved draft usable with restricted session storage',()=>{
    vi.stubGlobal('sessionStorage',undefined)
    expect(()=>transferLookup(key+'new:',target,form,[{id:'line-2'}])).not.toThrow()
    expect(takeLookup(key+'draft-1:',target)).toBeUndefined()
  })
})
