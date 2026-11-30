import type { ButtonHTMLAttributes, ReactNode } from 'react'

/**
 * «+ Новий рядок» у бланку замовлення й прихідній накладній (огляд кнопок 29.11.2026, docs/REVIEW_BUTTONS_2026-11-29.md).
 * Була суцільна жовта смуга на всю ширину — такого ж кольору, як головна кнопка «Оформити замовлення» / «Провести»,
 * і більша за неї: око бачило дві «головні» кнопки. Тепер — пунктирна рамка: видно, що це додати рядок, а не завершити.
 */
export function AddLineButton({ children, icon, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode }) {
  return (
    <button type="button" {...props}
      className={`flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl border-2 border-dashed border-yellow-400 bg-white px-4 py-2.5 text-sm font-semibold text-gray-900 transition-colors hover:bg-yellow-50 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}>
      {icon}
      {children}
    </button>
  )
}
