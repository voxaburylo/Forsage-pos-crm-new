import { useEffect, useState } from 'react'
import { confirmedReceipt } from './orderWriteResult'

export function IssuedReceipt({saleId,customerId}:{saleId:string; customerId:string|null}) {
  const [number,setNumber]=useState('')
  useEffect(()=>{
    let live=true
    void confirmedReceipt(saleId,customerId).then(value=>{if(live)setNumber(value)})
    return ()=>{live=false}
  },[saleId,customerId])
  return number ? <span data-issued-receipt className="block break-words text-sm font-medium text-emerald-800">Видано, чек №{number}</span> : null
}
