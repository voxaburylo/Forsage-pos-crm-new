import type { ButtonHTMLAttributes } from 'react'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline' | 'danger-outline'
type Size = 'sm' | 'md' | 'lg'

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  loading?: boolean
  icon?: React.ReactNode
}

const VARIANTS: Record<Variant, string> = {
  primary:        'bg-accent hover:bg-accent-dark text-black font-semibold',
  secondary:      'bg-white border border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50',
  danger:         'bg-red-500 hover:bg-red-600 text-white font-semibold',
  ghost:          'text-gray-600 hover:bg-gray-100',
  outline:        'bg-white border border-gray-300 text-gray-700 hover:border-gray-400 hover:bg-gray-50',
  'danger-outline': 'bg-white border border-red-300 text-red-600 hover:bg-red-50 hover:border-red-400',
}

const SIZES: Record<Size, string> = {
  // 22.12.2026 (слово власника «8 виправ», QA Ж6): на телефоні мала кнопка була ≈28 px заввишки — не влучити пальцем.
  // До 767 px — щонайменше 40 px; на ПК без змін.
  sm: 'px-3 py-1.5 text-xs rounded-lg max-md:min-h-10',
  md: 'px-4 py-2.5 text-sm rounded-lg',
  lg: 'px-6 py-3 text-base rounded-xl min-h-[56px]',
}

/**
 * 29.11.2026 (огляд кнопок): жовтий головної кнопки (.bg-accent в index.css) задано поза шарами Tailwind і він перемагав
 * будь-який колір із className — червоне «Скасувати замовлення» у вікні підтвердження, зелені «Видати клієнту» й
 * «Оплата / видача в касі» виходили жовтими (білий текст на жовтому). Кнопка зі своїм фоном у className не бере жовтий фон.
 */
function primaryClass(className: string): string {
  return /(^|\s)bg-/.test(className) ? 'font-semibold' : VARIANTS.primary
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  icon,
  children,
  disabled,
  className = '',
  ...props
}: Props) {
  const look = variant === 'primary' ? primaryClass(className) : VARIANTS[variant]
  return (
    <button
      {...props}
      disabled={disabled || loading}
      className={`
        inline-flex items-center justify-center gap-2 transition-colors
        disabled:opacity-50 disabled:cursor-not-allowed
        ${look} ${SIZES[size]} ${className}
      `}
    >
      {loading ? (
        <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
        </svg>
      ) : icon}
      {children}
    </button>
  )
}
