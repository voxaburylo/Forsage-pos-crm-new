export interface Shift {
  id: string
  cashier_id: string
  status: 'open' | 'closed'
  opening_cash: number    // копійки
  closing_cash: number | null
  expected_cash: number | null
  cash_variance: number | null
  opened_at: string
  closed_at: string | null
  notes: string | null
}

/** Минула зміна у списку «Зміни». */
export interface ClosedShift {
  id: string
  cashier_id: string
  cashier_name: string | null
  opened_at: string
  closed_at: string | null
  handed_over: number
  left_in_drawer: number | null
  variance: number | null
  notes: string | null
}

export interface ShiftReportByUser {
  user_id: string
  cash_in: number
  cash_out: number
  count: number
}

export interface ShiftReport {
  shift: Shift
  total_sales: number
  total_revenue: number   // копійки; продажі мінус повернення цієї зміни
  gross_revenue?: number
  cash_breakdown?: import('@/features/pos/shiftApi').ExpectedCash
  refund_total?: number
  payment_received_total?: number
  payment_refunded_total?: number
  payment_net_total?: number
  unassigned_refunds_count?: number
  debt_payments?: { cash: number; card: number; transfer: number }
  /** Поповнення рахунків клієнтів у цій зміні (каса, 21.12.2026) — окремо від виторгу. */
  deposit_topups?: { cash: number; card: number; transfer: number }
  deposit_payouts?: { cash: number; card: number; transfer: number }
  order_prepayments?: { paidEarlier: number; forLater: number }
  refunds_by_method?: { cash: number; card: number; transfer: number; account: number; debt: number }
  by_method: {
    cash: number
    card: number
    transfer?: number
    account?: number
    debt: number
  }
  by_user?: ShiftReportByUser[]
  sales: Array<{
    id: string
    sale_number: string
    total: number
    payment_method: string
    status: string
    completed_at: string
  }>
}
