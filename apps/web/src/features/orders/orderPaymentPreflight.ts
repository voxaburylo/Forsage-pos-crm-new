import { desktopBridge } from '@/lib/desktopBridge'

/** Старий головний ПК ігнорує ознаку видачі й одразу записує платіж. */
export async function paymentIssueRights() {
  const pc = desktopBridge()
  const read = pc?.staff?.myRights
  if (!read && !pc?.orders?.addPayment) return
  const rights = await read?.()
  if (rights?.order_issue_preflight !== true) {
    throw Error('Оплату не записано. Для оплати з видачею оновіть головну касу.')
  }
  return rights
}

export function issuePaymentRefusal(message: string) {
  const text = message.replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/i, '').replace(/^Error:\s*/i, '').trim()
  return text.startsWith('Оплату не записано. ') ? text : undefined
}
