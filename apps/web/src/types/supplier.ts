export interface Supplier {
  id: string
  name: string
  phone: string | null
  email: string | null
  contact_name: string | null
  notes: string | null
  is_active: boolean
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export interface SupplierFormData {
  name: string
  phone: string
  email: string
  contact_name: string
  notes: string
}

export interface SupplyInvoiceItem {
  id: string
  invoice_id: string
  product_id: string
  qty: number
  purchase_price: number
  total: number
  product?: { id: string; sku: string; name: string; unit: string; retail_price: number; barcode: string | null; storage_bin?: string | null; category_id?: string | null; photo_url?: string | null } | null
}

export type SupplyInvoiceStatus = 'draft' | 'posted' | 'cancelled'

export interface SupplyInvoice {
  price_review?: string[]
  edit_revision?: string
  id: string
  supplier_id: string | null
  invoice_number: string | null
  status: SupplyInvoiceStatus
  total: number
  paid_amount?: number
  payment_method?: 'cash' | 'card' | 'transfer' | null
  notes: string | null
  draft_payload?: Record<string, unknown> | null
  draft_saved_at?: string | null
  draft_saved_by?: string | null
  posted_by: string | null
  posted_at: string | null
  created_at: string
  updated_at: string
  supplier?: { id: string; name: string } | null
  items?: SupplyInvoiceItem[]
}

export interface SupplierDebt {
  supplier_id: string
  supplier_name: string
  supplier_phone: string | null
  total: number
  paid: number
  balance: number
  invoices: number
}

export interface SupplierDebtsResult {
  suppliers: SupplierDebt[]
  total_debt: number
  total_credit: number
  /** Оплати скасованих накладних, ще не зараховані в інші (24.12.2026). */
  advances?: Array<{ supplier_id: string; amount: number }>
}

export interface PaginatedSuppliers {
  data: Supplier[]
  pagination: { page: number; per_page: number; total: number; total_pages: number }
}

export interface PaginatedInvoices {
  data: SupplyInvoice[]
  pagination: { page: number; per_page: number; total: number; total_pages: number }
}
