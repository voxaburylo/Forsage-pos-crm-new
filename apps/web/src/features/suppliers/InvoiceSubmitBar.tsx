import type { ReactNode } from 'react'
import { formatMoney } from '@/lib/utils'

/** Нижній рядок форми накладної: разом, аванс, борг і кнопки. Винесено з InvoiceFormPage.tsx 24.12.2026. */
export function InvoiceSubmitBar({ total, advance, debt, children }: { total: number | null; advance: number; debt: number; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-xl border-t border-gray-200 bg-white px-3 py-3 shadow-lg">
      {total !== null && (
        <p className="w-full text-sm text-gray-700 sm:w-auto" data-invoice-bar-total>
          Разом <strong className="whitespace-nowrap text-base text-gray-950">{formatMoney(total)}</strong>
          {advance > 0 && <> · з авансу <strong className="whitespace-nowrap text-green-700">{formatMoney(advance)}</strong></>}
          {debt > 0 && <> · у борг <strong className="whitespace-nowrap text-orange-700">{formatMoney(debt)}</strong></>}
        </p>
      )}
      {children}
    </div>
  )
}
