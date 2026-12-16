import { describe, expect, it } from 'vitest'
import { vehicleInfoWithCars } from './orderCars'
import { draftCar, draftFormContact, draftPreview, orderContact, originalRequest, quickDraftChecked, quickDraftList, quickDraftVehicle, quickDraftVin, unlinkedContact, viewedQuickDraft, withDraftList } from './quickDraft'
import { orderFormHasInput, readOrderFormDraft, writeOrderFormDraft } from './orderFormDraft'

const note = {status:'lead',vehicle_info:quickDraftVehicle(' test123 ',[' Шарова ', '', 'Наконечник','Шарова'])}

describe('the handwritten checklist belongs to one draft only',()=>{
  it('retains just the optional contact after registration without creating a customer or a vehicle',()=>{
    const contact=unlinkedContact(null,'  Ігор  ','  0000000012  ')
    const draft={status:'lead',vehicle_info:{draft_list:['деталь'],...contact}}
    expect(orderContact(draft)).toEqual({name:'Ігор',phone:'0000000012'})
    expect(draftCar({...draft.vehicle_info,vin:undefined})?.draft_contact).toBeUndefined()
    expect(withDraftList(null,draft,true)).toEqual(draft.vehicle_info)
    expect(withDraftList(null,draft,false)).toEqual(contact)
    expect(withDraftList({vin:'TEST',...contact},null,false)).toEqual({vin:'TEST',...contact})
    expect(withDraftList(null,draft,false,'chosen')).toBeNull()
    expect(orderContact({...draft,customer_id:'chosen'})).toEqual({name:'',phone:''})
    expect(orderContact({...draft,customer:{phone:'123'}})).toEqual({name:'',phone:'123'})
  })
  it('transfers a legacy note and repairs an empty cached contact without copying a linked card',()=>{
    const contact={name:'Сергій',phone:'0000000001'}
    const legacy={status:'lead',vehicle_info:{vin:'VIN1',draft_note:contact}}
    expect(draftFormContact(legacy,orderContact())).toEqual(contact)
    expect(withDraftList({vin:'VIN1'},legacy,false)).toEqual({vin:'VIN1',draft_contact:contact})
    expect(quickDraftVin(legacy,'vin1','','card')).toBe('VIN1')
    expect(quickDraftVin(legacy,'vin1','card','other')).toBe('')
    expect(draftFormContact({...legacy,customer_id:'card',customer:{phone:'123'}})).toEqual(orderContact())
    expect(draftFormContact({...legacy,status:'new'})).toEqual(orderContact())
    expect(withDraftList(null,legacy,false,'card')).toBeNull()
  })
  it('keeps each field independent and rejects malformed saved values',()=>{
    expect(unlinkedContact(null,'Оля',' ')).toEqual({draft_contact:{name:'Оля'}})
    expect(unlinkedContact(null,'','+3')).toEqual({draft_contact:{phone:'+3'}})
    expect(unlinkedContact(null,' ','')).toEqual({})
    expect(unlinkedContact('id','Оля','+3')).toEqual({})
    expect(orderContact({vehicle_info:{draft_contact:{phone:38,name:[]}}})).toEqual({name:'',phone:''})
    const saved={version:1,data:{items:[],manualContact:{phone:38,name:'Ігор'}}}
    expect(()=>readOrderFormDraft('d',{getItem:()=>JSON.stringify(saved)})).toThrow(/не перезаписано/)
  })
  it('keeps the list ordered, even with two equal names, and ignores blank separators',()=>{
    expect(quickDraftList(note)).toEqual(['Шарова','Наконечник','Шарова'])
    expect(draftPreview(note)).toBe('Шарова · Наконечник · Шарова')
    expect(draftCar(note.vehicle_info)).toEqual({vin:'TEST123'})
  })
  it('distinguishes an intentionally empty note from an ordinary form and needs no car',()=>{
    const empty={status:'lead',vehicle_info:quickDraftVehicle(' ',[])}
    expect(quickDraftList(empty)).toEqual([])
    expect(quickDraftList({status:'lead',vehicle_info:null})).toBeNull()
    expect(quickDraftList({status:'lead',vehicle_info:{vin:'A'}})).toBeNull()
    expect(quickDraftList({status:'lead',vehicle_info:{draft_list:[{}]}})).toBeNull()
    expect(withDraftList(null,empty,true)).toEqual({draft_list:[]})
    expect(draftCar(empty.vehicle_info)).toBeNull()
    expect(withDraftList(null,empty,false)).toBeNull()
  })
  it.each(['new','ready','completed','archived','canceled'])('does not attach a note to %s',status=>{
    const active={...note,status}
    expect(quickDraftList(active)).toBeNull()
    expect(withDraftList(note.vehicle_info,active,true)).toEqual({vin:'TEST123'})
  })
  it('retains the positions, VIN and extra car assignments on save and clears just the checklist when registered',()=>{
    const checked={...note,vehicle_info:{...note.vehicle_info,draft_checked:[0,0,-1,1.5,99,2]}}
    const car=vehicleInfoWithCars({vin:'TEST456'},[{id:'part',car_key:'next'}],[{key:'next',car:'Авто',vin:'NEXT'}])
    const saved=withDraftList(car,checked,true)
    expect(saved).toMatchObject({vin:'TEST456',draft_list:note.vehicle_info.draft_list,draft_checked:[0,2],
      cars:[{key:'next',vin:'NEXT',item_ids:['part']}]})
    expect(withDraftList(saved,checked,false)).toEqual(car)
    expect(quickDraftChecked({status:'quoted',vehicle_info:saved})).toEqual([0,2])
  })
  it('keeps the request in the same order after activation and a further edit, outside the active checklist',()=>{
    const source=originalRequest(note)
    const vehicle_info=withDraftList({vin:'TEST123'},note,false,'client',undefined,source)
    const active={status:'new',vehicle_info}
    expect(originalRequest(active)).toEqual(source)
    expect(quickDraftList(active)).toBeNull()
    expect(draftCar(vehicle_info)).toEqual({vin:'TEST123'})
    expect(withDraftList(null,null,true,null,undefined,originalRequest(active))).toEqual({draft_list:source})
  })
  it('retains a VIN on first selection and clears the previous customer’s data on a switch',()=>{
    expect(quickDraftVin(note,'test123','','a')).toBe('TEST123')
    expect(quickDraftVin(note,'test123','a','a')).toBe('TEST123')
    expect(quickDraftVin(note,'test123','a','b')).toBe('')
    expect(quickDraftVin(null,'test123','','a')).toBe('')
  })
  it('recovers the checklist with a form after restart without creating a sale line',()=>{
    const draftHint={...note,id:'one',items:[],vehicle_info:{...note.vehicle_info,draft_checked:[1]}}
    const form={draftHint,items:[],loadedOrderVersion:'version'}
    const data=new Map<string,string>()
    const memory={setItem:(key:string,value:string)=>data.set(key,value),getItem:(key:string)=>data.get(key)??null}
    expect(orderFormHasInput(form)).toBe(true)
    expect(writeOrderFormDraft('one',form,memory)).toBe(true)
    expect(readOrderFormDraft('one',memory)).toEqual(form)
    expect(readOrderFormDraft('two',memory)).toBeNull()
  })
  it('reads the fresh note after a simple visit but protects an unfinished selection or comment',()=>{
    const draftHint={...note,id:'d',items:[],customer_id:null,updated_at:'old'}
    const form={draftHint,items:[],customerId:'',comment:'',loadedVehicleInfo:{vin:'TEST123'}} as unknown as NonNullable<Parameters<typeof viewedQuickDraft>[0]>
    expect(viewedQuickDraft(form,'d')).toBe(draftHint)
    expect(viewedQuickDraft(form,'b')).toBeNull()
    expect(viewedQuickDraft({...form,comment:'hello'},'d')).toBeNull()
    expect(viewedQuickDraft({...form,items:[{name:'new'}]},'d')).toBeNull()
    expect(viewedQuickDraft({...form,customerId:'new'},'d')).toBeNull()
  })
})
