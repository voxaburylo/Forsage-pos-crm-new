import { desktopBridge } from '@/lib/desktopBridge'
import { durableLocalRequest } from '@/lib/durableLocalRequest'

export type PartialLines = {id:string;qty:number;verified_received?:number}[]
export type PartialQuote = Awaited<ReturnType<typeof partialIssueRequest>>['plan']
export type PartialMethod = 'cash' | 'card' | 'transfer' | 'account'

export async function partialIssueRequest(id:string, body:unknown) {
  const invoke = desktopBridge()?.orders?.partialIssue
  if (!invoke) throw Error('Перевірте з’єднання з головною касою.')
  return invoke(id,body)
}

export function confirmPartialIssue(id:string, payload:{
  updated_at?:string; expected_picked_at?:string; shift_id:string; lines:PartialLines; action:string
  token:string; amount:number; method:PartialMethod; on_debt:boolean; confirm_limit:boolean
}, repeat = false) {
  return durableLocalRequest('partial-issue:' + id, payload,
    operation_id => partialIssueRequest(id,{...payload,operation_id,confirm_repeat:repeat}))
}
