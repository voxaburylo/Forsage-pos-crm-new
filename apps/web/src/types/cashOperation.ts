export type CashOperationType = 'in' | 'out'

export interface CashOperation {
  id:         string
  shift_id:   string
  type:       CashOperationType
  amount:     number   // копійки
  note:       string | null
  created_by: string
  created_at: string
  /** Вид руху й джерело; каса, старша за 26.12.2026, їх не віддає. */
  kind?: 'cash_in' | 'cash_out' | 'salary_payout' | 'supplier_payment'
  source?: string | null
  cashier_name?: string | null
}

/** «Каса та витрати»: касиру — його зміна, власнику й адміністратору — усі касири за сьогодні. */
export interface CashJournal {
  scope: 'shift' | 'day'
  shift_id: string | null
  rows: CashOperation[]
  total_in: number
  total_out: number
  drawers: Array<{ shift_id: string; cashier_id: string; cashier_name: string | null; amount: number }>
}

export interface CashSummary {
  total_in:  number   // копійки
  total_out: number   // копійки
  net:       number   // копійки
}
