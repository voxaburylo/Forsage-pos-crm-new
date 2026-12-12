import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

/**
 * Блок «Аналітики», що згортається й розгортається стрілкою в заголовку (12.12.2026, слово власника: «зручні вкладки,
 * згортається все, розгортається»). Програма памʼятає, що згорнули, — окремо для кожного блоку на цьому компʼютері.
 * Підсумок у заголовку видно й тоді, коли блок згорнуто.
 */
const KEY = 'forsage:analytics:collapsed:'

export function sectionCollapsed(id: string): boolean {
  try { return localStorage.getItem(KEY + id) === '1' } catch { return false }
}
export function rememberCollapsed(id: string, collapsed: boolean): void {
  try { if (collapsed) localStorage.setItem(KEY + id, '1'); else localStorage.removeItem(KEY + id) } catch { /* без памʼяті — просто не памʼятаємо */ }
}

export function CollapsibleSection({ id, title, summary, actions, children, className = '' }: {
  id: string
  title: string
  /** Коротко про вміст: видно і в згорнутому блоці. */
  summary?: ReactNode
  /** Кнопки праворуч у заголовку (не згортають блок). */
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  const [collapsed, setCollapsed] = useState(() => sectionCollapsed(id))
  const toggle = () => setCollapsed(value => { rememberCollapsed(id, !value); return !value })
  return (
    <section className={'mb-4 rounded-2xl border border-gray-200 bg-white shadow-sm ' + className} data-analytics-section={id} data-collapsed={collapsed ? 'true' : 'false'}>
      <div className="flex items-center gap-2 px-4 py-3">
        <button type="button" onClick={toggle} aria-expanded={!collapsed} className="flex min-w-0 flex-1 items-center gap-2 text-left" data-section-toggle>
          <ChevronDown size={18} className={'shrink-0 text-gray-500 transition-transform ' + (collapsed ? '-rotate-90' : '')} aria-hidden />
          <span className="font-bold text-gray-900">{title}</span>
          {summary !== undefined && summary !== null && summary !== '' && <span className="min-w-0 truncate text-sm text-gray-500">· {summary}</span>}
        </button>
        {actions}
      </div>
      {!collapsed && <div className="border-t border-gray-100 px-4 py-3">{children}</div>}
    </section>
  )
}
