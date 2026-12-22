import { useStaffRights } from '@/lib/staffRights'
import { navigationAllowed } from '@/lib/navigationAccess'
import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import {
  Search, Package, Users, ClipboardList, Truck, ShoppingCart, Zap, Settings,
  Plus, FileText, BarChart2, CornerDownLeft,
} from 'lucide-react'
import { useAuthStore } from '@/stores/authStore'
import { isDesktopRuntime } from '@/lib/desktopBridge'
import { productApi } from '@/features/products/productApi'
import { customerApi } from '@/features/customers/customerApi'
import { kopecksToHryvnia } from '@/types/product'

interface Item {
  id: string
  label: string
  sublabel?: string
  icon: React.ReactNode
  group: string
  run: () => void
}

interface StaticCmd {
  label: string
  icon: React.ReactNode
  to: string
  group: string
  roles?: string[]
  keywords?: string
}

const STATIC: StaticCmd[] = [
  // Перейти
  { label: 'Каса (POS)', icon: <Zap size={16} />, to: '/pos', group: 'Перейти', keywords: 'каса продаж чек', roles: ['owner', 'admin', 'manager', 'cashier'] },
  { label: 'Товари', icon: <Package size={16} />, to: '/products', group: 'Перейти', keywords: 'склад товар' },
  { label: 'Клієнти', keywords: 'клиент борг долг телефон', icon: <Users size={16} />, to: '/customers', group: 'Перейти' },
  { label: 'Боржники', keywords: 'должники клієнти борг борги долг долги погашення', icon: <Users size={16} />, to: '/customers?has_debt=true', group: 'Перейти', roles: ['owner', 'admin', 'manager', 'cashier'] },
  { label: 'Замовлення', keywords: 'заказы передоплата предоплата', icon: <ClipboardList size={16} />, to: '/orders', group: 'Перейти', roles: ['owner', 'admin', 'manager'] },
  { label: 'Постачальники', icon: <Truck size={16} />, to: '/suppliers', group: 'Перейти', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper'], keywords: 'поставщик' },
  { label: 'Поступлення товарів', icon: <FileText size={16} />, to: '/suppliers/invoices', group: 'Перейти', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper'], keywords: 'прийом приход поступление накладна накладные накладні' },
  { label: 'Збірка замовлень', icon: <ClipboardList size={16} />, to: '/inventory/picking', group: 'Перейти', roles: ['owner', 'admin', 'manager', 'storekeeper', 'cashier'], keywords: 'комплектація комірник видача сборка выдача' },
  { label: 'Інвентаризація', icon: <Package size={16} />, to: '/inventory', group: 'Перейти', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper', 'sto_viewer'], keywords: 'складські операції ревізія списання переміщення резерв инвентаризация ревизия' },
  { label: 'Чеки та касові операції', keywords: 'продажі фінанси касса расходы повернення возврат', roles: ['owner','admin','manager','cashier'], icon: <ShoppingCart size={16} />, to: '/sales', group: 'Перейти' },
  { label: 'Статистика', keywords: 'дашборд аналітика', icon: <BarChart2 size={16} />, to: '/analytics/statistics', group: 'Перейти', roles: ['owner', 'admin', 'manager'] },
  { label: 'Працівники', keywords: 'права сотрудники команда зарплата зп', icon: <Users size={16} />, to: '/staff', group: 'Перейти', roles: ['owner', 'admin'] },
  { label: 'Налаштування', keywords: 'настройки принтер', icon: <Settings size={16} />, to: '/settings', group: 'Перейти', roles: ['owner', 'admin'] },
  // Створити
  { label: 'Новий товар', icon: <Plus size={16} />, to: '/products/new', group: 'Створити', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper'], keywords: 'додати товар' },
  { label: 'Нова накладна (прийом товару)', icon: <Plus size={16} />, to: '/suppliers/invoices/new', group: 'Створити', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper'], keywords: 'прийом приход' },
  { label: 'Нове замовлення', icon: <Plus size={16} />, to: '/orders/new', group: 'Створити', roles: ['owner', 'admin', 'manager'] },
  { label: 'Новий клієнт', icon: <Plus size={16} />, to: '/customers/new', group: 'Створити' },
  { label: 'Новий постачальник', icon: <Plus size={16} />, to: '/suppliers/new', group: 'Створити', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper'] },
]

export function CommandPalette() {
  const navigate = useNavigate()
  const { open: openView } = useViewNavigation('/products')
  const session = useAuthStore((s) => s.session)
  const role = (session?.user?.app_metadata?.role as string) ?? 'cashier'

  const [open, setOpen] = useState(false)
  const rights = useStaffRights()
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'products' | 'customers' | 'failed'>('idle')
  const [query, setQuery] = useState('')
  const [products, setProducts] = useState<Item[]>([])
  const [customers, setCustomers] = useState<Item[]>([])
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  // Гаряча клавіша ⌘K / Ctrl+K
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && !e.isComposing && (e.metaKey || e.ctrlKey) && (e.code === 'KeyK' || e.key.toLowerCase() === 'k')) {
        e.preventDefault()
        if (!open && document.querySelector('[role="dialog"][aria-modal="true"]')) return
        setOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [open])

  // Скидання при відкритті
  useEffect(() => {
    if (open) { setQuery(''); setProducts([]); setCustomers([]); setSel(0); setTimeout(() => inputRef.current?.focus(), 50) }
  }, [open])

  const close = useCallback(() => setOpen(false), [])

  // Живий пошук товарів і клієнтів
  useEffect(() => {
    if (!open) return
    const q = query.trim()
    let current = true
    setProducts([])
    setCustomers([])
    setSearchState(q.length < 2 ? 'idle' : 'loading')
    if (q.length < 2) return
    const t = setTimeout(async () => {
      try {
        const [pr, cu] = await Promise.all([
          productApi.search(q, 5).catch(() => null),
          customerApi.list({ search: q, per_page: 5 }).catch(() => null),
        ])
        if (!current) return
        setSearchState(pr && cu ? 'idle' : pr ? 'customers' : cu ? 'products' : 'failed')
        setProducts((pr?.data ?? []).map((p: any) => ({
          id: 'p-' + p.id, group: 'Товари', icon: <Package size={16} className="text-gray-400" />,
          label: p.name, sublabel: `${p.sku ?? ''} · ${kopecksToHryvnia(p.retail_price)} ₴ · залишок ${p.qty_on_hand ?? 0}`,
          run: () => openView(`/products/${p.id}`),
        })))
        setCustomers((cu?.data ?? []).map((c: any) => ({
          id: 'c-' + c.id, group: 'Клієнти', icon: <Users size={16} className="text-gray-400" />,
          label: c.full_name || c.phone, sublabel: c.phone,
          run: () => openView(`/customers/${c.id}`),
        })))
        setSel(0)
      } catch { if (current) setSearchState('failed') }
    }, 250)
    return () => { current = false; clearTimeout(t) }
  }, [query, open, navigate])

  useEffect(() => {
    if (open) document.querySelector('[data-command-result][aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, sel])
  if (!open || !session) return null

  const q = query.trim().toLowerCase()
  const staticItems: Item[] = STATIC
    .filter((c) => navigationAllowed(c.to, isDesktopRuntime()) && (!c.roles || c.roles.includes(role) || ((c.to === '/orders' || c.to === '/orders/new') && rights.orders) || (c.to === '/analytics/statistics' && rights.reports)))
    .filter((c) => !q || c.label.toLowerCase().includes(q) || (c.keywords ?? '').includes(q))
    .map((c) => ({ id: c.to + c.label, label: c.label, icon: c.icon, group: c.group, run: () => navigate(c.to) }))

  const flat: Item[] = [...staticItems, ...products, ...customers]
  const groups = ['Перейти', 'Створити', 'Товари', 'Клієнти']

  function onKey(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.defaultPrevented) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.max(0, Math.min(flat.length - 1, s + 1))) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); const it = flat[sel]; if (it) { close(); it.run() } }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
  }

  let runningIndex = -1

  return (
    <div role="dialog" aria-modal="true" aria-label="Швидкий пошук" className="fixed inset-0 z-[60] flex items-start justify-center pt-[12vh] px-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={close} />
      <div className="relative w-full max-w-xl bg-white rounded-2xl shadow-2xl overflow-hidden animate-slide-up flex flex-col max-h-[70vh]">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100">
          <Search size={18} className="text-gray-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSel(0); setProducts([]); setCustomers([]) }}
            onKeyDown={onKey}
            placeholder="Пошук: товар, клієнт, сторінка, дія…"
            className="flex-1 text-sm outline-none placeholder:text-gray-400"
          />
          <kbd className="text-[10px] text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200">Esc</kbd>
        </div>
        <div className="overflow-y-auto flex-1 py-2">
          {searchState !== 'idle' && <p role="status" className="px-4 py-2 text-sm text-gray-700">
            {{ loading: 'Шукаємо…', products: 'Не вдалося перевірити товари.', customers: 'Не вдалося перевірити клієнтів.', failed: 'Пошук товарів і клієнтів недоступний. Перевірте з’єднання.' }[searchState]}
          </p>}
          {flat.length === 0 && searchState === 'idle' ? (
            <p className="text-center text-sm text-gray-400 py-8">Нічого не знайдено</p>
          ) : (
            groups.map((g) => {
              const items = flat.filter((it) => it.group === g)
              if (items.length === 0) return null
              return (
                <div key={g} className="mb-1">
                  <p className="px-4 py-1 text-[11px] font-semibold text-gray-400 uppercase tracking-wider">{g}</p>
                  {items.map((it) => {
                    runningIndex++
                    const idx = runningIndex
                    return (
                      <button
                        key={it.id} data-command-result aria-selected={idx === sel}
                        onMouseEnter={() => setSel(idx)}
                        onClick={() => { close(); it.run() }}
                        className={`w-full flex items-center gap-3 px-4 py-2 text-left transition-colors ${idx === sel ? 'bg-yellow-50' : 'hover:bg-gray-50'}`}
                      >
                        <span className="shrink-0 text-gray-500">{it.icon}</span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm text-gray-800 truncate">{it.label}</span>
                          {it.sublabel && <span className="block text-xs text-gray-400 truncate">{it.sublabel}</span>}
                        </span>
                        {idx === sel && <CornerDownLeft size={14} className="text-gray-300 shrink-0" />}
                      </button>
                    )
                  })}
                </div>
              )
            })
          )}
        </div>
        <div className="px-4 py-2 border-t border-gray-100 text-[11px] text-gray-400 flex items-center gap-3">
          <span>↑↓ вибір</span><span>↵ відкрити</span><span>⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  )
}
