import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QuickDraftCard, quickDraftPreview } from './QuickDraftCard'
import type { DraftOrderCard } from './DraftsGrid'

const lines=['Фільтр','Колодки','Шарова','Втулка','Ремінь','Щітка','Фільтр','Наконечник S-795']

describe('quick draft part matches',()=>{
  it('shows the original index, including matches with a client or compact SKU',()=>{
    for (const search of ['наконечник','СТО НАКОНЕЧНИК','s795']) {
      const rows=quickDraftPreview(lines,search)
      expect(rows[0]).toMatchObject({line:lines[7],index:7})
      expect(rows.length).toBe(5)
    }
    expect(quickDraftPreview(lines,'').map(r=>r.line)).toEqual(lines.slice(0,5))
    expect(quickDraftPreview(lines,'Олег').map(r=>r.index)).toEqual([0,1,2,3,4])
    expect(quickDraftPreview(lines,'фільтр').map(r=>r.index).slice(0,2)).toEqual([0,6])
    expect(lines[7]).toBe('Наконечник S-795')
  })
  it('keeps an existing checkmark on the correct line',()=>{
    const draft={status:'lead',order_number:7,items:[],created_at:'2026-12-14T11:11:11Z',
      vehicle_info:{draft_list:lines,draft_checked:[7]}} as unknown as DraftOrderCard
    const noop=()=>{}
    const html=renderToStaticMarkup(<QuickDraftCard draft={draft} lines={lines} search="наконечник"
      busy={false} canDelete={false} onOpen={noop} onDelete={noop} onEdit={noop}/>)
    expect(html).toMatch(/data-draft-match="1".*8\..*line-through">Наконечник S-795/)
    expect(html).toContain('Ще 3')
    expect(html).toContain('До замовлення')
  })
})
