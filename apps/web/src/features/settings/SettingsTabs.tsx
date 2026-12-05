import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { chipClass } from '@/components/ui/tabStyles'
import { SETTINGS_RARE_ORDER, SETTINGS_SAVE_ORDER, settingsBlockOrder } from './settingsOrder'

/**
 * 21.11.2026 (план зручності, «Налаштування»): була одна довга сторінка з ~20 блоків уперемішку.
 * Тепер — вкладки і пошук. Блоки лише ХОВАЮТЬСЯ (атрибут hidden), а не прибираються з форми:
 * поля, збереження і перевірки працюють як раніше.
 *
 * 23.11.2026 (план B4, слово власника: «з'явилося багато підвкладок… упорядкувати»): замість 8 вкладок — 6,
 * зібраних за змістом: усе про Telegram — в одній, усе про цей комп'ютер і копії — в одній, ціни й знижки — в одній.
 * У кожного блока — рядок «що це і коли потрібно». Рідкісне й небезпечне сховане за «Рідко потрібне».
 * Старі посилання й закладки (?tab=network тощо) ведуть у нові вкладки.
 */
export const SETTINGS_TABS = [
  { id: 'shop', label: 'Магазин' },
  { id: 'prices', label: 'Ціни і знижки' },
  { id: 'till', label: 'Каса і друк' },
  { id: 'telegram', label: 'Telegram' },
  // 05.12.2026 (власник: «роби всі рекомендації»): «ПК і копії» (9 блоків) розділено на «Копії» й «Цей ПК і мережа»;
  // вказівник «Ключі API» прибрано (ключі — у «Сайт → Налаштування → Ключі й доступ»), декодер VIN — у «Магазин»,
  // тож остання вкладка — лише помічник. Старі посилання ?tab=api і ?tab=ai ведуть сюди ж.
  { id: 'copies', label: 'Копії' },
  { id: 'pc', label: 'Цей ПК і мережа' },
  { id: 'ai', label: 'ШІ-помічник' },
] as const
type VisibleTabId = (typeof SETTINGS_TABS)[number]['id']
/**
 * 'catalog' і 'audit' — блоки, що пішли з вкладок налаштувань: довідники товарів відкриваються з «Товарів»,
 * журнал аудиту — з «Аналітика → Контроль». Тут вони лишаються для пошуку й старих посилань.
 */
export type SettingsTabId = VisibleTabId | 'catalog' | 'audit'

/** Куди ведуть вкладки, яких більше немає. */
export const OLD_SETTINGS_TABS: Readonly<Record<string, SettingsTabId>> = {
  products: 'prices', sales: 'prices', notifications: 'telegram', network: 'pc', service: 'pc', api: 'ai', backup: 'copies', backups: 'copies',
}
const HIDDEN_TABS: readonly SettingsTabId[] = ['catalog', 'audit']

export function resolveSettingsTab(value: string | null | undefined): SettingsTabId | null {
  if (!value) return null
  if (SETTINGS_TABS.some(tab => tab.id === value) || HIDDEN_TABS.includes(value as SettingsTabId)) return value as SettingsTabId
  return OLD_SETTINGS_TABS[value] ?? null
}

const STORAGE_KEY = 'forsage.settings.tab'

function initialTab(): SettingsTabId {
  try {
    const fromUrl = resolveSettingsTab(new URLSearchParams(window.location.search).get('tab'))
    if (fromUrl) return fromUrl
    const saved = resolveSettingsTab(window.localStorage.getItem(STORAGE_KEY))
    // Прихований блок відкривається лише за посиланням, а не «згадується» з минулого разу.
    if (saved && !HIDDEN_TABS.includes(saved)) return saved
  } catch { /* storage may be unavailable */ }
  return 'shop'
}

/**
 * Чи показувати блок: під час пошуку — за назвою/ключовими словами (і рідкісні теж), інакше — за вкладкою;
 * рідкісний блок — лише коли розгорнуто «Рідко потрібне».
 */
export function settingsSectionVisible(section: { tab: SettingsTabId; title: string; rare?: boolean }, active: SettingsTabId, query: string, showRare = false): boolean {
  const needle = query.trim().toLocaleLowerCase('uk-UA')
  if (needle) return section.title.toLocaleLowerCase('uk-UA').includes(needle)
  return section.tab === active && (!section.rare || showRare)
}

type State = {
  active: SettingsTabId; setActive: (tab: SettingsTabId) => void; query: string; setQuery: (query: string) => void
  showRare: boolean; setShowRare: (show: boolean) => void
}
const SettingsTabsContext = createContext<State | null>(null)

export function SettingsTabsProvider({ children }: { children: ReactNode }) {
  const [active, setActiveState] = useState<SettingsTabId>(initialTab)
  const [query, setQuery] = useState('')
  const [showRare, setShowRare] = useState(false)
  const value = useMemo<State>(() => ({
    active, query, setQuery, showRare, setShowRare,
    setActive: tab => {
      setActiveState(tab)
      setQuery('')
      setShowRare(false)
      try { window.localStorage.setItem(STORAGE_KEY, tab) } catch { /* optional */ }
    },
  }), [active, query, showRare])
  return <SettingsTabsContext.Provider value={value}>{children}</SettingsTabsContext.Provider>
}

function useSettingsTabs(): State {
  const state = useContext(SettingsTabsContext)
  if (!state) throw new Error('SettingsTabsProvider missing')
  return state
}

export function SettingsTabBar() {
  const { active, setActive, query, setQuery } = useSettingsTabs()
  return (
    <div className="app-sticky-bar -mx-1 space-y-2 px-1 pb-2" data-settings-tabbar>
      <div role="tablist" aria-label="Розділи налаштувань" className="flex flex-wrap gap-1.5">
        {SETTINGS_TABS.map(tab => (
          <button key={tab.id} type="button" role="tab" aria-selected={!query && active === tab.id}
            onClick={() => setActive(tab.id)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${chipClass(!query && active === tab.id)}`}>
            {tab.label}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-1.5">
        <Search size={14} className="text-gray-400" />
        <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Пошук налаштування: принтер, націнка, копія…"
          aria-label="Пошук налаштування" className="w-full bg-transparent text-sm outline-none" />
      </label>
    </div>
  )
}

/**
 * Блок налаштувань. title — назва й ключові слова для пошуку; hint — один рядок «що це і коли потрібно»;
 * rare — рідкісне чи небезпечне: показується лише після «Рідко потрібне» (або в пошуку).
 */
export function SettingsSection({ tab, title, hint, rare, children }: { tab: SettingsTabId; title: string; hint?: string; rare?: boolean; children: ReactNode }) {
  const { active, query, showRare } = useSettingsTabs()
  return (
    <div hidden={!settingsSectionVisible({ tab, title, rare }, active, query, showRare)} data-settings-tab={tab} data-settings-rare={rare ? 'true' : undefined}
      style={{ order: settingsBlockOrder(title, rare) }}
      className="[&:has(>:not([data-settings-hint]))]:mt-6 [&>*:first-child]:mt-0 [&>#pos-quick-settings>*]:mt-0">
      {children}
      {hint && <p className="mt-1.5 px-1 text-xs text-gray-500 only:hidden" data-settings-hint>{hint}</p>}
    </div>
  )
}

/** Що сховано під «Рідко потрібне» у кожній вкладці (05.12.2026: туди пішли декодер VIN і швидкі кнопки каси). */
const RARE_HINTS: Partial<Record<SettingsTabId, string>> = {
  shop: 'декодер VIN',
  till: 'фіскалізація, швидкі кнопки каси',
  copies: 'відновлення з копії',
  pc: 'режим для старого ПК, журнал відправлених',
}

/** Унизу вкладки: розгорнути рідкісні й небезпечні блоки цієї вкладки. */
export function SettingsRareToggle({ tabs }: { tabs: readonly SettingsTabId[] }) {
  const { active, query, showRare, setShowRare } = useSettingsTabs()
  if (query.trim() || !tabs.includes(active)) return null
  return (
    <button type="button" aria-expanded={showRare} onClick={() => setShowRare(!showRare)} data-settings-rare-toggle style={{ order: SETTINGS_RARE_ORDER }}
      className="mt-6 flex w-full items-center justify-between rounded-lg border border-dashed border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
      <span>Рідко потрібне <span className="font-normal text-gray-500">— {RARE_HINTS[active] ?? 'рідкісні налаштування'}</span></span>
      <ChevronDown size={16} className={showRare ? 'rotate-180' : ''} aria-hidden="true" />
    </button>
  )
}

/**
 * Кнопка «Зберегти» потрібна лише там, де є поля форми магазину. rareTabs — вкладки, де під «Рідко потрібне» теж є поля
 * цієї форми: коли їх розгорнуто, кнопка стає під ними (05.12.2026), щоб не лишитись вище за поля, які зберігає.
 */
export function SettingsFormOnly({ tabs, rareTabs = [], children }: { tabs: readonly SettingsTabId[]; rareTabs?: readonly SettingsTabId[]; children: ReactNode }) {
  const { active, query, showRare } = useSettingsTabs()
  const order = showRare && !query.trim() && rareTabs.includes(active) ? SETTINGS_RARE_ORDER + 50 : SETTINGS_SAVE_ORDER
  return <div hidden={!query.trim() && !tabs.includes(active)} style={{ order }} data-settings-save>{children}</div>
}
