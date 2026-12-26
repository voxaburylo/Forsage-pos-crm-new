interface Props {
  children: React.ReactNode
  className?: string
  padding?: 'none' | 'sm' | 'md' | 'lg'
  onClick?: React.MouseEventHandler<HTMLDivElement>
}

const PADDING = { none: '', sm: 'p-4', md: 'p-6', lg: 'p-8' }

export function Card({ children, className = '', padding = 'md', onClick }: Props) {
  // Білий фон і сіра рамка перемагали колір із className: жовті попередження й кольорові картки виходили білими (26.12.2026, п. 35).
  const background = /(^|\s)bg-/.test(className) ? '' : 'bg-white '
  const borderColor = /(^|\s)border-(?!\d|[trblxy](-|\s|$))/.test(className) ? '' : 'border-gray-100 '
  return (
    <div onClick={onClick} className={`${background}rounded-xl shadow-sm border ${borderColor}${PADDING[padding]} ${className}`}>
      {children}
    </div>
  )
}
