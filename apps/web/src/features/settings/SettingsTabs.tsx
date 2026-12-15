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
/**
 * 06.12.2026, слово власника («чого ці налаштування лежать у сайті?.. що це за вкладка “Цей ПК”, там тільки вибір
 * “автоматично”… зроби нормальні налаштування серйозного рівня»; «Так, роби»): розділи — списком з описом (на ПК колонкою
 * зліва, на телефоні — список, з якого відкривається розділ; SettingsNav.tsx). Ключі постачальників і пошуку фото
 * повернулись сюди з «Сайту» — розділ «Постачальники» (лише власник). Розділи, де все працює лише на самому ПК
 * («Копії й безпека», «Цей компʼютер»), у браузері не показуються — там вони були порожні.
 */
export interface SettingsTabMeta { id: string; label: string; hint: string; desktopOnly?: boolean; ownerOnly?: boolean }
export const SETTINGS_TABS = [
  { id: 'shop', label: 'Магазин', hint: 'Контакти й реквізити продавця' },
  { id: 'prices', label: 'Продаж і ціни', hint: 'Націнки, знижки та ліміти' },
  { id: 'till', label: 'Каса і друк', hint: 'Принтери, чеки й ПРРО' },
  { id: 'suppliers', label: 'Постачальники', hint: 'Омега, GPL, Автотехнікс, Еліт, пошук фото', ownerOnly: true },
  { id: 'site', label: 'Сайт', hint: 'Контакти, лічильники й доступ', ownerOnly: true },
  { id: 'telegram', label: 'Повідомлення', hint: 'Telegram, звіти й сповіщення' },
  { id: 'ai', label: 'ШІ-помічник', hint: 'Ключ, правила й витрати' },
  { id: 'copies', label: 'Копії й безпека', hint: 'Синхронізація й відновлення', desktopOnly: true },
  { id: 'pc', label: 'Цей компʼютер', hint: 'Мережа, версія й помилки', desktopOnly: true },
] as const satisfies readonly SettingsTabMeta[]

/** Які розділи бачить цей вхід: «Постачальники» — лише власник; розділи головного ПК — лише в програмі на ПК. */
export function visibleSettingsTabs(options: { owner: boolean; desktop: boolean }): readonly SettingsTabMeta[] {
  return SETTINGS_TABS.filter(tab => (!('ownerOnly' in tab) || options.owner) && (!('desktopOnly' in tab) || options.desktop))
}
type VisibleTabId = (typeof SETTINGS_TABS)[number]['id']
/**
 * 'catalog' і 'audit' — блоки, що пішли з вкладок налаштувань: довідники товарів відкриваються з «Товарів»,
 * журнал аудиту — з «Аналітика → Контроль». Тут вони лишаються для пошуку й старих посилань.
 */
export type SettingsTabId = VisibleTabId | 'catalog' | 'audit'

/** Куди ведуть вкладки, яких більше немає. */
export const OLD_SETTINGS_TABS: Readonly<Record<string, SettingsTabId>> = {
  products: 'prices', sales: 'prices', notifications: 'telegram', network: 'pc', service: 'pc', api: 'suppliers', keys: 'suppliers', backup: 'copies', backups: 'copies',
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
  if (needle) {
    const keywords: [string, string][] = [
      ['Основна інформація', 'магазин название магазина адрес телефон'],
      ['Реквізити продавця', 'банк счет счёт реквизиты документы'],
      ['Постачальники з API', 'поставщик поставщики поставщиков api апи цены запчастей пароли доступ логин элит элита elit ecat автотехникс autotechnics omega омега'],
      ['Фото ШІ', 'фото товара поиск картинок ии'],
      ['Локальна база', 'программа обновление версия кассы обновить кассу оновлення версія'],
      ['Відновлення з хмарної', 'восстановить восстановление копия облако'],
      ['Копії на флешку', 'резервная копия флешка диск'],
      ['Правила повернення', 'возврат возвраты долг долга долги лимит борги'],
      ['Знижка для працівників', 'скидка скидки сотрудникам сотрудника персонал'],
      ['Швидкі відсотки', 'скидка скидки проценты'],
      ['Фіскалізація', 'прро кашалот cashalot фискальный чек'],
      ['Канали шаблони', 'уведомления шаблоны сообщений клиентам'],
      ['Повідомлення Telegram', 'телеграм звіт отчет отчёт владельцу'],
      ['Копія на сервері', 'supabase супабейс копія для вебперегляду час останньої передачі передача черга синхронизация сервер облако'],
      ['Резервні копії', 'резервна копія резервная копия бэкап backup'],
      ['Категорії бренди', 'категорія категории категория бренды товары фильтры фільтри групи артикул'],
      ['Матриця націнок', 'націнки наценка наценки прайс ціна цены округление'],
      ['Локальна мережа', 'офлайн оффлайн offline локальная сеть підключення менеджера менеджер інтернет интернет подключение соединение пк кассы касса порт адреса код доступу зв’язок'],
      ['Принтер етикеток', 'штрихкод штрих-код печать этикеток этикетки ценники принтер етикетки'],
      ['Друк чека', 'печать чека чеков принтер кассы автоматическая автопечать'],
      ['Правила продажу', 'скидка скидки максимальная продажа отрицательный остаток минус'],
      ['Швидкі кнопки', 'швидкий доступ быстрый доступ избранное'],
      ['Журнал проблем', 'ошибки диагностика'],
    ]
    const haystack = (section.title + ' ' + (keywords.find(([prefix]) => section.title.startsWith(prefix))?.[1] ?? '')).toLocaleLowerCase('uk-UA')
    return needle.split(/\s+/).every(word => haystack.includes(word))
  }
  return section.tab === active && (!section.rare || showRare)
}

type State = {
  active: SettingsTabId; setActive: (tab: SettingsTabId) => void; query: string; setQuery: (query: string) => void
  showRare: boolean; setShowRare: (show: boolean) => void
  /** Телефон: показано список розділів (true) чи сам розділ (false). На ПК список видно завжди. */
  listOpen: boolean; setListOpen: (open: boolean) => void
}
const SettingsTabsContext = createContext<State | null>(null)
export function useCopiesSection() {
  const tabs = useContext(SettingsTabsContext)
  if (!tabs) return false
  return settingsSectionVisible({ tab: 'copies', title: 'Копія на сервері синхронізація відправка' }, tabs.active, tabs.query, tabs.showRare)
}

/** Відкрито за посиланням на розділ (?tab=…) — на телефоні одразу розділ, а не список. */
const openedByLink = () => { try { return Boolean(new URLSearchParams(window.location.search).get('tab')) } catch { return false } }

export function SettingsTabsProvider({ children, allowed }: { children: ReactNode; allowed?: readonly string[] }) {
  const [chosen, setActiveState] = useState<SettingsTabId>(initialTab)
  const [query, setQuery] = useState('')
  const [showRare, setShowRare] = useState(false)
  const [listOpen, setListOpen] = useState(() => !openedByLink())
  // Запамʼятаний розділ, якого тут немає (наприклад, «Цей компʼютер» у браузері), — «Магазин».
  const active: SettingsTabId = allowed && !allowed.includes(chosen) && !HIDDEN_TABS.includes(chosen) ? 'shop' : chosen
  const value = useMemo<State>(() => ({
    active, query, setQuery, showRare, setShowRare, listOpen, setListOpen,
    setActive: tab => {
      setActiveState(tab)
      setQuery('')
      setShowRare(false)
      setListOpen(false)
      try { window.localStorage.setItem(STORAGE_KEY, tab) } catch { /* optional */ }
    },
  }), [active, query, showRare, listOpen])
  return <SettingsTabsContext.Provider value={value}>{children}</SettingsTabsContext.Provider>
}

export function useSettingsTabs(): State {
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
    <div hidden={!settingsSectionVisible({ tab, title, rare }, active, query, showRare)} data-settings-tab={tab}
      data-shop-fields={/^(Основна інформація|Декодер VIN|Правила продажу|Матриця націнок|Швидкі відсотки|Знижка для працівників|Правила повернення|Друк чека|Швидкі кнопки POS|Повідомлення Telegram)/.test(title) ? 'true' : undefined} data-settings-rare={rare ? 'true' : undefined}
      style={{ order: settingsBlockOrder(title, rare) }}
      className="[&:has(>:not([data-settings-hint]))]:mt-6 [&>*:first-child]:mt-0 [&>#pos-quick-settings>*]:mt-0">
      {children}
      {hint && (query.trim() || rare) && <p className="mt-1.5 px-1 text-sm text-gray-600 only:hidden" data-settings-hint>{hint}</p>}
    </div>
  )
}

/** Що сховано під «Рідко потрібне» у кожній вкладці (05.12.2026: туди пішли декодер VIN і швидкі кнопки каси). */
const RARE_HINTS: Partial<Record<SettingsTabId, string>> = {
  shop: 'декодер VIN',
  till: 'фіскалізація, швидкі кнопки каси',
  copies: 'відновлення з копії',
  pc: 'журнал відправлених (і режим старого ПК, якщо його вмикали)',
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
