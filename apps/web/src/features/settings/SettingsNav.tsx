import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Bell, Bot, ChevronLeft, ChevronRight, Globe, HardDrive, Monitor, Percent, Printer, Search, Store, Truck } from 'lucide-react'
import { useSettingsTabs, type SettingsTabMeta } from './SettingsTabs'

/**
 * 06.12.2026, слово власника: «зроби нормальні налаштування серйозного рівня програми». Розділи — списком з іконкою й
 * описом: на ПК колонкою зліва (розділ — справа), на телефоні спершу список, натиснув — відкрився розділ зі стрілкою назад.
 * Самі блоки, поля й збереження не змінювались — SettingsSection ховає чужі (SettingsTabs.tsx).
 */
const ICONS: Record<string, ReactNode> = {
  shop: <Store size={18} />, prices: <Percent size={18} />, till: <Printer size={18} />, suppliers: <Truck size={18} />, site: <Globe size={18} />,
  telegram: <Bell size={18} />, ai: <Bot size={18} />, copies: <HardDrive size={18} />, pc: <Monitor size={18} />,
}

export function SettingsNav({ tabs }: { tabs: readonly SettingsTabMeta[] }) {
  const { active, setActive, query, setQuery, listOpen } = useSettingsTabs()
  const searching = Boolean(query.trim())
  return (
    <nav aria-label="Розділи налаштувань" data-settings-nav
      className={`${listOpen || searching ? 'block' : 'hidden'} lg:sticky lg:top-4 lg:block lg:max-h-[calc(100dvh-8rem)] lg:w-72 lg:shrink-0 lg:overflow-y-auto`}>
      <label className="mb-2 flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
        <Search size={14} className="text-gray-400" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Пошук: принтер, націнка, копія…"
          aria-label="Пошук налаштування" className="w-full bg-transparent text-sm outline-none" />
      </label>
      <ul role="tablist" aria-orientation="vertical" className={`${searching ? 'hidden lg:block' : ''} overflow-hidden rounded-xl border border-gray-200 bg-white`}>
        {tabs.map((tab, index) => {
          const current = !searching && active === tab.id
          const group = (id: string) => ['shop','prices','till'].includes(id) ? 'Робота магазину'
            : ['copies','pc'].includes(id) ? 'База й підключення' : 'Зовнішні сервіси'
          return (
            <li key={tab.id} className="border-b border-gray-100 last:border-b-0">
              {(!index || group(tabs[index - 1].id) !== group(tab.id)) &&
                <div className="bg-slate-50 px-3 py-1 text-sm font-medium text-slate-600">{group(tab.id)}</div>}
              <button type="button" role="tab" title={tab.hint} aria-selected={current} data-settings-nav-item={tab.id} onClick={() => setActive(tab.id as never)}
                className={`flex w-full items-center gap-3 px-3 py-2 text-left transition-colors lg:py-1 ${current ? 'bg-amber-50' : 'hover:bg-gray-50'}`}>
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${current ? 'bg-accent text-gray-900' : 'bg-gray-100 text-gray-600'}`}>{ICONS[tab.id]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-gray-900">{tab.label}</span>
                </span>
                <ChevronRight size={16} className="shrink-0 text-gray-300 lg:hidden" aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Вміст розділу: заголовок з описом; на телефоні — стрілка «Усі налаштування» назад до списку. */
export function SettingsBody({ tabs, children }: { tabs: readonly SettingsTabMeta[]; children: ReactNode }) {
  const { active, query, listOpen, setListOpen, setQuery, setActive, setShowRare } = useSettingsTabs()
  const body = useRef<HTMLDivElement>(null)
  const [found, setFound] = useState(0)
  useLayoutEffect(() => {
    if (!query.trim()) return
    setFound(body.current?.querySelectorAll('[data-settings-tab]:not([hidden])').length ?? 0)
  }, [query, tabs])
  const searching = Boolean(query.trim())
  const tab = tabs.find(item => item.id === active)
  return (
    <div ref={body} onInvalidCapture={event => {
      const input = event.target as HTMLInputElement
      if (input.form?.querySelector('input:invalid, select:invalid, textarea:invalid') !== input) return
      const section = input.closest<HTMLElement>('[data-settings-tab]')
      if (!section?.dataset.settingsTab || input.offsetWidth) return
      event.preventDefault()
      setActive(section.dataset.settingsTab as Parameters<typeof setActive>[0])
      if (section.dataset.settingsRare) setShowRare(true)
      requestAnimationFrame(() => { if (input.offsetWidth) { input.scrollIntoView({ block: 'center' }); input.focus(); input.reportValidity() } })
    }} data-settings-body className={`${listOpen && !searching ? 'hidden lg:flex' : 'flex'} min-w-0 max-w-2xl flex-1 flex-col`}>
      <div style={{ order: 0 }} className="mb-1" data-settings-heading>
        <button type="button" onClick={() => { setQuery(''); setListOpen(true) }}
          className="mb-2 inline-flex items-center gap-1 rounded-lg py-1 pr-2 text-sm font-medium text-gray-600 hover:text-gray-900 lg:hidden">
          <ChevronLeft size={16} aria-hidden="true" />Усі налаштування
        </button>
        {searching
          ? <div role="status"><h2 className="text-lg font-semibold text-gray-900">{found ? 'Результати пошуку · ' + found : 'Нічого не знайдено'} · «{query.trim()}»</h2>
            {!found && <p className="text-sm text-gray-600">Спробуйте «копія», «мережа», «ціни» або «категорії».</p>}
            <button type="button" className="text-sm underline" onClick={() => setQuery('')}>Очистити пошук</button></div>
          : tab && <>
            <h2 className="text-lg font-semibold text-gray-900">{tab.label}</h2>
          </>}
      </div>
      {children}
    </div>
  )
}
