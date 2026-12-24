import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'

export interface MenuItem {
  label: string
  onClick: () => void
  icon?: ReactNode
}

/**
 * Одна звичайна кнопка з меню ▾ для рідких дій (огляд кнопок 29.11.2026): «Імпорт», «Експорт Excel», «Експорт CSV»
 * займали в шапці «Товарів» три кнопки з семи. Меню рендериться поверх сторінки (portal), щоб шапка його не обрізала.
 */
export function MenuButton({ label, icon, items, className = '', ...data }: { label: ReactNode; icon?: ReactNode; items: MenuItem[]; className?: string; [key: `data-${string}`]: string | undefined }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>({})

  function place() {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return
    const width = 200
    // Кнопка біля нижнього краю (панель «Вибрано» в «Товарах») — меню відкривається вгору, а не за екран.
    const up = rect.bottom + 16 + items.length * 40 > window.innerHeight && rect.top > window.innerHeight / 2
    setStyle({ ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: Math.min(window.innerHeight - 8, rect.bottom + 4) }), left: Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width)), width })
  }

  useEffect(() => {
    if (!open) return
    place()
    const close = (event: MouseEvent) => {
      const target = event.target as Node
      if (ref.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', escape)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', escape)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  return (
    <>
      <button ref={ref} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)} {...data}
        className={`inline-flex items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-700 transition-colors hover:border-gray-300 hover:bg-gray-50 ${className}`}>
        {icon}{label}<ChevronDown size={13} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <div ref={menuRef} role="menu" style={style} className="fixed z-[220] rounded-xl border border-gray-100 bg-white py-1 shadow-2xl">
          {items.map(item => (
            <button key={item.label} type="button" role="menuitem" onClick={() => { setOpen(false); item.onClick() }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-50">
              {item.icon}{item.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}
