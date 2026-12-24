import type { InvoiceRowField } from './invoiceLineFocus'
import type { LineItem } from './invoiceFormModel'
import type { InvoiceCandidate } from './aiInvoiceMatching'
import type { Product } from '@/types/product'

export type InvoiceMoneyField = 'purchase_price' | 'retail_price'

/**
 * Що вміє рядок накладної: одні й ті самі дії для таблиці на ПК (InvoiceTableRow) і картки на телефоні (InvoicePhoneRow).
 * 24.12.2026 (пакет 253): обидва вигляди винесено з InvoiceFormPage.tsx; гроші, пошук картки й запис лишились у формі.
 */
export interface InvoiceRowApi {
  saving: boolean
  canEdit: boolean
  scanGuide: boolean
  supplierId: string
  categories: Array<{ id: string; name: string }>
  quickPercents: number[]
  selected: (key: string) => boolean
  toggle: (key: string, checked: boolean) => void
  problem: { key: string | null; message: string }
  clearProblem: () => void
  askAssistant: (item: LineItem) => void
  chooseCard: (key: string, product: Product) => void
  cardSaved: (key: string, product: Product) => void
  chooseAi: (key: string, product: InvoiceCandidate | null) => void
  setAiUnit: (key: string, unit: string) => void
  setPhoto: (key: string, url: string | null) => void
  selectCategory: (value: string, key: string) => void
  update: (index: number, field: keyof LineItem, value: string | number) => void
  bindBySku: (key: string, raw: string) => void
  bindByBarcode: (key: string, raw: string) => void
  changeBarcode: (index: number, raw: string) => void
  generateBarcode: (index: number) => void
  scanKeyDown: (event: React.KeyboardEvent<HTMLInputElement>, index: number) => void
  keyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>, index: number, field: InvoiceRowField) => void
  /** Сканер спрацював у полі кількості: це наступний товар. */
  scanned: (code: string) => void
  recalcByGrid: (index: number) => void
  quickPercent: (index: number, percent: number) => void
  remove: (index: number) => void
  money: {
    value: (index: number, field: InvoiceMoneyField, kopecks: number) => string
    invalid: (index: number, field: InvoiceMoneyField) => boolean
    begin: (index: number, field: InvoiceMoneyField, kopecks: number, target: HTMLInputElement) => void
    paste: (index: number, field: InvoiceMoneyField, raw: string) => void
    change: (index: number, field: InvoiceMoneyField, raw: string) => void
    finish: (index: number, field: InvoiceMoneyField) => void
  }
}

export interface InvoiceRowProps {
  item: LineItem
  index: number
  api: InvoiceRowApi
  prices?: Array<{ supplier_id: string; supplier_name: string; price: number; date: string }>
}
