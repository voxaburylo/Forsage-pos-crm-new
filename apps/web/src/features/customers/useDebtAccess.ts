import { useEffect, useState } from 'react'
import { desktopBridge } from '@/lib/desktopBridge'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { useAuthStore } from '@/stores/authStore'

export function useDebtAccess() {
  const user = useAuthStore(s => s.session?.user)
  const role = user?.app_metadata?.role
  const key = user?.id + ':' + role
  const [rights,setRights] = useState<{ key:string; pay:boolean; adjust:boolean }>()
  const connected = useWritesToMainPc()
  const enabled = connected && Boolean(user?.id && desktopBridge()?.pos?.getCustomer)
  useEffect(() => {
    if (!enabled) { setRights(undefined); return }
    let generation = 0
    async function read() {
      const request = ++generation
      const api = desktopBridge()
      try {
        const answer = await api?.staff?.myRights?.()
        if (request === generation) setRights({ key, pay: answer?.order_debt === true, adjust: answer?.adjust_debt === true })
      } catch { if (request === generation) setRights(undefined) }
    }
    void read()
    window.addEventListener('focus',read)
    window.addEventListener('forsage:desktop-access-changed',read)
    return () => {
      generation++
      window.removeEventListener('focus',read)
      window.removeEventListener('forsage:desktop-access-changed',read)
    }
  },[key,enabled])
  const pos = desktopBridge()?.pos
  const elevated = role === 'owner' || role === 'admin'
  const canSell = elevated || role === 'cashier' || (role === 'manager' && rights?.key === key && rights.pay)
  return {
    pay: Boolean(enabled && canSell && pos?.payDebt && pos.getOpenShift),
    adjust: Boolean(enabled && elevated && pos?.adjustDebt && rights?.key === key && rights.adjust),
  }
}
