import { useEffect, useState } from 'react'
import { supplierApi } from './supplierApi'

export const ADVANCE_NOTE = 'Зараховано аванс постачальника'

/** 24.12.2026: оплата скасованої накладної лишається за постачальником. Суму рахує головний ПК; стара збірка каси її не віддає — тоді 0. */
export function useSupplierAdvance(supplierId: string | null | undefined, version?: unknown) {
  const [state, setState] = useState<{ id: string; amount: number; failed: boolean }>({ id: '', amount: 0, failed: false })
  useEffect(() => {
    if (!supplierId) return
    let cancelled = false
    supplierApi.getDebts().then(res => {
      if (cancelled) return
      const amount = Number(res.data?.advances?.find(row => row.supplier_id === supplierId)?.amount ?? 0)
      setState({ id: supplierId, amount: Math.max(0, amount), failed: false })
    }).catch(() => { if (!cancelled) setState({ id: supplierId, amount: 0, failed: true }) })
    return () => { cancelled = true }
  }, [supplierId, version])
  // Відповідь по попередньому постачальнику не переноситься на нового.
  return supplierId && state.id === supplierId ? state : { id: supplierId ?? '', amount: 0, failed: false }
}

/** Скільки накладної закриє аванс і скільки лишиться доплатити. */
export function advanceSplit(total: number, available: number, enabled: boolean) {
  const used = enabled ? Math.min(Math.max(0, total), Math.max(0, available)) : 0
  return { used, payable: total - used, left: Math.max(0, available) - used }
}
