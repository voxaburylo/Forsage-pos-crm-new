export interface PriceTierInfo {
  id:           string
  name:         string
  discount_pct: number
}

export interface Customer {
  id: string
  phone: string
  full_name: string | null
  email: string | null
  birth_date?: string | null
  debt_balance: number   // копійки
  deposit_balance?: number // копійки, рахунок/передплата
  loyalty_mode?: 'discount' | 'cashback'
  notes: string | null
  tags: string[]
  price_tier_id: string | null
  price_tier:    PriceTierInfo | null
  bonus_balance: number  // копійки
  vip_level: 'standard' | 'bronze' | 'silver' | 'gold'
  risk_profile: 'low' | 'medium' | 'high'
  discount_pct?: number
  client_status?: 'client' | 'sto'
  card_barcode: string | null
  primary_vin: string | null  // VIN першого авто
  car_count?: number          // скільки авто у клієнта
  // 06.12.2026 (власник: «більше інформації в рядку клієнта»): основне авто — те, що найчастіше в замовленнях
  // (primary_vin — його VIN); покупки — проведені продажі.
  main_car?: string | null
  purchases_count?: number
  purchases_total?: number    // копійки
  last_purchase_at?: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export interface CustomerSale {
  id: string
  sale_number: string
  total: number          // копійки
  payment_method: string
  status: string
  completed_at: string
}

export interface PaginatedCustomers {
  data: Customer[]
  pagination: {
    page: number
    per_page: number
    total: number
    total_pages: number
  }
}

export interface CustomerVehicle {
  id: string
  customer_id: string
  brand: string
  model: string
  year: number | null
  vin: string | null
  notes: string | null
  created_at: string
}

export const TAGS = ['VIP', 'Оптовик', 'Проблемний', 'СТО'] as const

export function debtColor(debt: number): 'red' | 'orange' | 'green' {
  if (debt > 100000) return 'red'    // > 1000 грн
  if (debt > 0)      return 'orange'
  return 'green'
}
