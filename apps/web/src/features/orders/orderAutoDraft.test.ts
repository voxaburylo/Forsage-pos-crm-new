import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { abandonedFormPayload, saveAbandonedForm } from './orderAutoDraft'
import { itemsByCar } from './orderCars'

const line = (name: string, extra: Record<string, string> = {}) => ({ name, sku: '', qty: '1', sell_price: '0', supplier_id: '', ...extra })

// 05.12.2026, власник: «плюс — завжди нове; кинутий бланк — просто чернетка, підказка для справжнього замовлення».
describe('abandoned new order form becomes a draft', () => {
  beforeEach(() => {
    const fake = () => {
      const store = new Map<string, string>()
      return { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value) }, removeItem: (key: string) => { store.delete(key) } }
    }
    vi.stubGlobal('localStorage', fake())
    vi.stubGlobal('sessionStorage', fake())
  })

  it('preserves the local draft until the manual supplier has a card',async()=>{
    const create = vi.fn()
    const item = line('Фільтр',{source_type:'supplier',supplier_hint:'Автотехнікс'})
    localStorage.setItem('draft','original')
    await expect(saveAbandonedForm('draft',{items:[item]},create)).rejects.toThrow(/Постачальника/)
    expect(create).not.toHaveBeenCalled()
    expect(localStorage.getItem('draft')).toBe('original')
  })

  it('lines typed by hand become a draft as they are, without prices', () => {
    const payload = abandonedFormPayload({ items: [line('Шарова'), line('Наконечник'), line('Стійка стаба ліва'), line('Пильовик'), line('  ')], comment: ' ' })
    expect(payload?.source).toBe('mobile_draft')
    expect(payload?.initial_status).toBeUndefined()
    expect(payload?.items.map(item => item.name)).toEqual(['Шарова', 'Наконечник', 'Стійка стаба ліва', 'Пильовик'])
    expect(payload?.items.every(item => item.qty === 1 && item.sell_price === 0 && item.source_type === 'supplier')).toBe(true)
    expect(payload?.comment).toBeNull()
  })

  it('a bad number does not stop the draft; an article without a name keeps the article', () => {
    const payload = abandonedFormPayload({ items: [line('', { sku: 'W79', qty: 'abc', sell_price: '1,5' })], customerId: 'c1', isUrgent: true, comment: 'дзвонити' })
    expect(payload?.items[0]).toMatchObject({ name: 'W79', sku: 'W79', qty: 1, sell_price: 150 })
    expect(payload?.customer_id).toBe('c1')
    expect(payload?.comment).toBe('[ТЕРМІНОВО] дзвонити')
  })

  it('a form without positions is not kept as a draft', () => {
    expect(abandonedFormPayload({ items: [line('')], customerId: 'c1' })).toBeNull()
  })

  it('keeps independent IDs and two car groups across an interrupted write and a reorder',async()=>{
    const form={items:[
      line('Фільтр',{local_key:'a'}),line('',{local_key:'empty',car_key:'car2'}),
      line('Наконечник',{local_key:'b',car_key:'car2'}),line('Колодки',{id:'old'}),
      line('Фільтр',{local_key:'d',car_key:'car2'}),
    ],selectedVehicle:{brand:'VW',model:'Caddy'},extraCars:[{key:'car2',car:'Trafic',vin:'VFS'}]}
    const lost=vi.fn(async (_body:unknown)=>{throw Error('interrupted')})
    await expect(saveAbandonedForm('first',form,lost)).rejects.toThrow('interrupted')
    const retry=vi.fn(async (_body:unknown)=>({data:{id:'new'} as never}))
    await saveAbandonedForm('first',form,retry)
    expect(lost.mock.calls[0][0]).toEqual(retry.mock.calls[0][0])
    const op=abandonedFormPayload(form)!
    expect(op.initial_status).toBeUndefined()
    expect(op.items).toHaveLength(4)
    expect(new Set(op.items.map(i=>i.id)).size).toBe(4)
    for (const item of op.items) expect(item.id).toMatch(/^[a-f\d-]{36}$/)
    const rows=op.items.map(i=>({...i,id:i.id!})).reverse()
    const groups=itemsByCar(rows,op.vehicle_info)
    expect(groups.map(g=>g.title)).toEqual(['VW Caddy','Trafic · VFS'])
    expect(groups.map(g=>g.items.map(i=>i.id))).toEqual([[rows[1].id,rows[3].id],[rows[0].id,rows[2].id]])
    expect(abandonedFormPayload(form)?.items[1].id).not.toBe(rows[2].id)
  })

  it('writes once with a steady operation number and clears the copy on the device', async () => {
    localStorage.setItem('k', '{"version":1}')
    const create = vi.fn(async (body: { operation_id?: string }) => ({ data: { id: 'o1', operation: body.operation_id } as never }))
    const saved = vi.fn()
    const form = { items: [line('Шарова')] }
    const [first, second] = await Promise.all([saveAbandonedForm('k', form, create, saved), saveAbandonedForm('k', form, create, saved)])
    expect(create).toHaveBeenCalledTimes(1)
    expect(saved).toHaveBeenCalledTimes(1)
    expect(first).toBe(second)
    expect(create.mock.calls[0][0].operation_id).toMatch(/^auto-draft-[0-9a-f-]{36}$/)
    expect(localStorage.getItem('k')).toBeNull()
    expect(localStorage.getItem('k:auto-draft')).toBeNull()
  })

  it('a failed write keeps the copy and the same operation number for the next try', async () => {
    localStorage.setItem('k', '{"version":1}')
    const create = vi.fn(async () => { throw new Error('offline') })
    await expect(saveAbandonedForm('k', { items: [line('Шарова')] }, create)).rejects.toThrow('offline')
    const op = localStorage.getItem('k:auto-draft')
    expect(localStorage.getItem('k')).not.toBeNull()
    const retry = vi.fn(async (body: { operation_id?: string }) => ({ data: { id: 'o1' } as never, body }))
    await saveAbandonedForm('k', { items: [line('Шарова')] }, retry)
    expect(retry.mock.calls[0][0].operation_id).toBe(op)
  })

  it('the order form opens clean and saves the abandoned one through the hook', () => {
    const page = readFileSync(new URL('./OrderFormPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("useOpenCleanForm(key, !id && !params.get('draftId')")
    expect(page).toContain('useAbandonedFormDraft({ backupKey, isNew: !id && !sourceDraftId')
    expect(page).not.toContain("window.addEventListener('pagehide'")
  })
})
