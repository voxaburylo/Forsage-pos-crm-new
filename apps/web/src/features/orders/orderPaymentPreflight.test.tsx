import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { OrderPaymentDialog } from '@/features/pos/OrderPaymentDialog'
import { issuePaymentRefusal, paymentIssueRights } from './orderPaymentPreflight'

const { bridge } = vi.hoisted(() => ({ bridge: vi.fn() }))
vi.mock('@/lib/desktopBridge', () => ({ desktopBridge: bridge, isDesktopRuntime: () => true }))

describe('payment with handover on a connected till', () => {
  beforeEach(() => { bridge.mockReset() })

  it('rejects an older or missing capability before a payment can begin', async () => {
    const addPayment = vi.fn()
    bridge.mockReturnValue({ orders: { addPayment } })
    await expect(paymentIssueRights()).rejects.toThrow('Оплату не записано')
    for (const flag of [false, undefined, 'true']) {
      bridge.mockReturnValue({ staff: { myRights: async () => ({ order_issue: true, order_issue_preflight: flag }) } })
      await expect(paymentIssueRights()).rejects.toThrow('оновіть головну касу')
    }
    expect(addPayment).not.toHaveBeenCalled()
  })

  it('checks every attempt and never reuses rights after a disconnected or outdated response', async () => {
    const myRights = vi.fn().mockResolvedValueOnce({ order_issue_preflight: true, order_issue: false })
      .mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({})
    bridge.mockReturnValue({ staff: { myRights } })
    await expect(paymentIssueRights()).resolves.toMatchObject({ order_issue: false })
    await expect(paymentIssueRights()).rejects.toThrow('offline')
    await expect(paymentIssueRights()).rejects.toThrow('оновіть головну касу')
    expect(myRights).toHaveBeenCalledTimes(3)
  })

  it('distinguishes a definite preflight refusal from an unknown outcome', () => {
    const reason = 'Оплату не записано. Немає картки.'
    expect(issuePaymentRefusal(reason)).toBe(reason)
    expect(issuePaymentRefusal("Error invoking remote method 'desktop:orders:add-payment': Error: " + reason)).toBe(reason)
    expect(issuePaymentRefusal('Втрачено відповідь після оплати')).toBeUndefined()
  })

  it('never downgrades a requested handover to a payment if issue permission becomes unavailable', () => {
    const form = (issue: boolean) => renderToStaticMarkup(<OrderPaymentDialog number={123} name="Тест"
      total={1200} paid={0} due={1200} breakdown={null} full amount="12" amountCents={1200} unpriced={false}
      setAmount={vi.fn()} method="cash" setMethod={vi.fn()} account={0} bonus={0}
      fiscalAvailable={false} fiscal={false} setFiscal={vi.fn()}
      canIssue={false} issue={issue} setIssue={vi.fn()} shelf={false} missingProducts={1}
      error="" invalid={false} saving={false} cancel={vi.fn()} submit={vi.fn()}/>)
    expect(form(true)).toMatch(/data-confirm-order-payment[^>]* disabled=""/)
    const explicit = form(false)
    expect(explicit).not.toMatch(/data-confirm-order-payment[^>]* disabled=""/)
    expect(explicit).toContain('Прийняти без видачі')
    expect(explicit).toContain('Без картки товару')
    expect(explicit).not.toContain('Оплатити і видати товар')
  })
})
