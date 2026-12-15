import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OLD_SETTINGS_TABS, SETTINGS_TABS, resolveSettingsTab, settingsSectionVisible, visibleSettingsTabs } from './SettingsTabs'
import { SETTINGS_BLOCK_ORDER, SETTINGS_BLOCK_ORDER_AFTER_SAVE, SETTINGS_RARE_ORDER, SETTINGS_SAVE_ORDER, settingsBlockOrder } from './settingsOrder'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

it.each([
  ['принтер этикеток', 'Принтер етикеток'], ['элит', 'Постачальники з API'], ['лимит долга', 'Правила повернення'],
  ['пк менеджера', 'Локальна мережа'], ['скидка сотрудника', 'Знижка для працівників'], ['оновлення програми', 'Локальна база'],
] as const)('finds the matching setting for %s', (query, start) => {
  const title = [...read('./SettingsPage.tsx').matchAll(/<SettingsSection [^>]*?title="([^"]+)"/g)].map(match => match[1]).find(t => t.startsWith(start))
  expect(title).toBeTruthy()
  expect(settingsSectionVisible({ tab: 'shop', title: title! }, 'shop', query)).toBe(true)
})

it('shows a block on its own tab, and anywhere when the search matches', () => {
  const block = { tab: 'till' as const, title: 'Фіскалізація ПРРО каса чек' }
  expect(settingsSectionVisible(block, 'till', '')).toBe(true)
  expect(settingsSectionVisible(block, 'shop', '')).toBe(false)
  expect(settingsSectionVisible(block, 'shop', 'прро')).toBe(true)
  expect(settingsSectionVisible(block, 'till', 'націнка')).toBe(false)
})

// 23.11.2026 (план B4, слово власника: «багато підвкладок… упорядкувати»).
describe('settings layout: sections by meaning', () => {
  const page = read('./SettingsPage.tsx')
  const sections = [...page.matchAll(/<SettingsSection tab="([a-z]+)"( rare)? title="([^"]*)"\s+hint="([^"]*)">/g)]
    .map(match => ({ tab: match[1], rare: Boolean(match[2]), title: match[3], hint: match[4] }))

  it('nine sections; supplier keys and site settings back from «Сайт»; no «Ключі API» pointer', () => {
    // 04.12.2026 (власник: «бардак»): вкладки «API-ключі» з однією кнопкою-вказівником більше немає.
    // 05.12.2026 (власник: «роби всі рекомендації»): «ПК і копії» розділено, вказівник «Ключі API» прибрано.
    // 06.12.2026 (власник: «чого ці налаштування лежать у сайті?.. зроби нормальні налаштування»): список розділів з описом.
    expect(SETTINGS_TABS.map(tab => tab.label)).toEqual(['Магазин', 'Продаж і ціни', 'Каса і друк', 'Постачальники', 'Сайт', 'Повідомлення', 'ШІ-помічник', 'Копії й безпека', 'Цей компʼютер'])
    for (const tab of SETTINGS_TABS) expect(tab.hint.length, tab.id).toBeGreaterThan(15)
    expect(sections.find(section => section.title.startsWith('Ключі API'))).toBeUndefined()
    expect(resolveSettingsTab('api')).toBe('suppliers')
    expect(resolveSettingsTab('keys')).toBe('suppliers')
    expect(resolveSettingsTab('backup')).toBe('copies')
  })

  // 04.12.2026: порядок блоків у вкладці — зі списку settingsOrder.ts, а не з порядку в коді сторінки.
  it('every block has its place: the most used first, the shop save button right under its fields, rare ones last', () => {
    const order = (start: string) => settingsBlockOrder(sections.find(section => section.title.startsWith(start))!.title)
    const inOrder = (...starts: string[]) => starts.map(order).every((value, index, all) => index === 0 || all[index - 1] < value)
    expect(inOrder('Друк чека', 'Швидкі кнопки POS', 'Принтер етикеток', 'Фіскалізація')).toBe(true)
    expect(inOrder('Правила продажу', 'Матриця націнок', 'Швидкі відсотки', 'Знижка для працівників', 'Правила повернення')).toBe(true)
    expect(inOrder('Локальна мережа', 'Копії на флешку', 'Резервні копії', 'Копія на сервері', 'Журнал проблем', 'Локальна база')).toBe(true)
    expect(inOrder('Основна інформація', 'Реквізити продавця')).toBe(true)
    expect(inOrder('Повідомлення Telegram', 'Канали шаблони')).toBe(true)
    expect(inOrder('Основна інформація', 'Декодер VIN', 'Реквізити продавця')).toBe(true)
    // Кожен блок сторінки є в одному зі списків — новий блок не стане «десь».
    const listed = [...SETTINGS_BLOCK_ORDER, ...SETTINGS_BLOCK_ORDER_AFTER_SAVE]
    for (const section of sections.filter(item => !item.rare)) expect(listed.filter(start => section.title.startsWith(start)), section.title).toHaveLength(1)
    // Поля форми магазину — над її кнопкою «Зберегти»; блоки зі своєю кнопкою — під нею; рідкісне — в самому низу.
    for (const start of SETTINGS_BLOCK_ORDER) expect(settingsBlockOrder(start)).toBeLessThan(SETTINGS_SAVE_ORDER)
    for (const start of SETTINGS_BLOCK_ORDER_AFTER_SAVE) expect(settingsBlockOrder(start)).toBeGreaterThan(SETTINGS_SAVE_ORDER)
    expect(settingsBlockOrder('Будь-який рідкісний блок', true)).toBeGreaterThan(SETTINGS_RARE_ORDER)
    expect(settingsBlockOrder('Невідомий блок із літерою s')).toBeLessThan(SETTINGS_SAVE_ORDER)
    // Блоки над кнопкою «Зберегти» лежать у формі магазину, блоки під нею мають свою кнопку або не мають полів.
    const form = page.slice(page.indexOf('<form onSubmit={handleSubmit}'), page.indexOf('</form>'))
    for (const start of ['Основна інформація', 'Правила продажу', 'Матриця націнок', 'Швидкі відсотки', 'Знижка для працівників', 'Правила повернення', 'Друк чека', 'Швидкі кнопки POS', 'Повідомлення Telegram', 'Декодер VIN']) {
      expect(form.includes(`title="${start}`), start).toBe(true)
    }
    expect(page).toContain('<form onSubmit={handleSubmit} className="contents">')
    // 06.12.2026: тіло розділу — колонка в SettingsNav.tsx (SettingsBody), щоб order розставляв блоки.
    expect(read('./SettingsNav.tsx')).toMatch(/data-settings-body className=\{`[^`]*\bflex-col`\}/)
    expect(page).toContain('<SettingsBody tabs={settingsTabs}>')
  })

  it('every block is on a real tab and says in one line what it is for', () => {
    expect(sections).toHaveLength(30)
    expect(page.match(/<SettingsSection /g)).toHaveLength(30)
    const known = new Set<string>([...SETTINGS_TABS.map(tab => tab.id), 'catalog', 'audit'])
    for (const section of sections) {
      expect(known.has(section.tab), section.title).toBe(true)
      expect(section.hint.length, section.title).toBeGreaterThan(20)
      expect(section.hint.length, section.title).toBeLessThan(140)
    }
    // Жодна видима вкладка не лишилась порожньою.
    for (const tab of SETTINGS_TABS) expect(sections.some(section => section.tab === tab.id && !section.rare), tab.label).toBe(true)
  })

  it('everything about Telegram is on one tab, everything about this computer and copies on another', () => {
    const tabOf = (start: string) => sections.find(section => section.title.startsWith(start))?.tab
    expect(tabOf('Повідомлення Telegram')).toBe('telegram')
    expect(tabOf('Канали шаблони')).toBe('telegram')
    for (const start of ['Резервні копії', 'Копії на флешку', 'Копія на сервері', 'Відновлення з хмарної']) expect(tabOf(start), start).toBe('copies')
    for (const start of ['Локальна мережа', 'Журнал проблем', 'Локальна база', 'Полегшений режим', 'Журнал відправлених']) expect(tabOf(start), start).toBe('pc')
    for (const start of ['Матриця націнок', 'Правила продажу', 'Правила повернення', 'Швидкі відсотки', 'Знижка для працівників']) expect(tabOf(start), start).toBe('prices')
    expect(tabOf('Декодер VIN')).toBe('shop')
    expect(tabOf('Основна інформація')).toBe('shop')
    expect(tabOf('Реквізити продавця')).toBe('shop')
  })

  it('rare and dangerous blocks stay folded until asked for, but the search finds them', () => {
    expect(sections.filter(section => section.rare).map(section => section.title.slice(0, 20))).toEqual(['Фіскалізація ПРРО ка', 'Швидкі кнопки POS ка', 'Декодер VIN інтеграц', 'Відновлення з хмарно', 'Полегшений режим ста', 'Журнал відправлених '])
    const restore = { tab: 'copies' as const, title: 'Відновлення з хмарної копії', rare: true }
    expect(settingsSectionVisible(restore, 'copies', '')).toBe(false)
    expect(settingsSectionVisible(restore, 'copies', '', true)).toBe(true)
    expect(settingsSectionVisible(restore, 'shop', 'відновлення')).toBe(true)
    expect(settingsSectionVisible(restore, 'shop', '', true)).toBe(false)
    // Кнопка «Рідко потрібне» стоїть перед рідкісними блоками — тобто внизу вкладки.
    const toggle = "<SettingsRareToggle tabs={['shop', 'copies', 'pc', 'till']} />"
    expect(page.indexOf(toggle)).toBeGreaterThan(page.indexOf('title="Локальна мережа'))
    expect(page.indexOf(toggle)).toBeLessThan(page.indexOf('title="Відновлення з хмарної'))
  })

  it('old links and bookmarks lead to the new tabs', () => {
    expect(OLD_SETTINGS_TABS).toEqual({ products: 'prices', sales: 'prices', notifications: 'telegram', network: 'pc', service: 'pc', api: 'suppliers', keys: 'suppliers', backup: 'copies', backups: 'copies' })
    for (const [old, next] of Object.entries(OLD_SETTINGS_TABS)) expect(resolveSettingsTab(old)).toBe(next)
    for (const tab of SETTINGS_TABS) expect(resolveSettingsTab(tab.id)).toBe(tab.id)
    for (const bad of [null, undefined, '', 'nope', '<script>']) expect(resolveSettingsTab(bad)).toBeNull()
  })

  it('dictionaries and the audit log left the tabs: they open from «Контроль» and by search', () => {
    expect(sections.find(section => section.title.startsWith('Категорії бренди'))?.tab).toBe('catalog')
    expect(sections.find(section => section.title.startsWith('Журнал аудиту'))?.tab).toBe('audit')
    expect(SETTINGS_TABS.some(tab => (tab.id as string) === 'catalog' || (tab.id as string) === 'audit')).toBe(false)
    expect(resolveSettingsTab('catalog')).toBe('catalog')
    // 09.12.2026 (слово власника «сверху убери кнопки довідник прихід фото ші, це непотрібно»): кнопки «Довідники» в «Товарах»
    // більше немає — категорії ведуться в лівій панелі «Товарів», дублі — у вкладці «Дублі товарів», решта — пошуком тут.
    expect(read('../products/ProductsPage.tsx')).not.toContain("navigate('/settings?tab=catalog')")
    expect(read('../analytics/ControlReportPage.tsx')).toContain('<Link to="/audit"')
    expect(settingsSectionVisible({ tab: 'catalog', title: 'Категорії бренди довідники товарів' }, 'shop', 'бренд')).toBe(true)
  })

  it('the save button shows only on tabs that have shop form fields', () => {
    // 05.12.2026: декодер VIN і швидкі кнопки — поля форми під «Рідко потрібне»; розгорнуто — кнопка стає під ними.
    expect(page).toContain("<SettingsFormOnly tabs={['shop', 'prices', 'till', 'telegram']} rareTabs={['shop', 'till']}>")
    expect(read('./SettingsTabs.tsx')).toContain('showRare && !query.trim() && rareTabs.includes(active) ? SETTINGS_RARE_ORDER + 50 : SETTINGS_SAVE_ORDER')
    expect(page).not.toContain('Чернова номенклатура</p>')
  })
})

// 06.12.2026, слово власника: «чого ці налаштування лежать у сайті?.. що це за вкладка “Цей ПК”, там тільки вибір
// “автоматично”… зроби нормальні налаштування серйозного рівня»; «Так, роби».
describe('settings as a list of sections', () => {
  const page = read('./SettingsPage.tsx')
  const ids = (owner: boolean, desktop: boolean) => visibleSettingsTabs({ owner, desktop }).map(tab => tab.id)

  it('suppliers and site only for the owner; this computer and copies only in the PC program', () => {
    expect(ids(true, true)).toEqual(['shop', 'prices', 'till', 'suppliers', 'site', 'telegram', 'ai', 'copies', 'pc'])
    expect(ids(true, false)).toEqual(['shop', 'prices', 'till', 'suppliers', 'site', 'telegram', 'ai'])
    expect(ids(false, true)).toEqual(['shop', 'prices', 'till', 'telegram', 'ai', 'copies', 'pc'])
    expect(ids(false, false)).toEqual(['shop', 'prices', 'till', 'telegram', 'ai'])
    expect(page).toContain("visibleSettingsTabs({ owner: currentRole === 'owner', desktop: isDesktopRuntime() })")
    expect(page).toContain('<SettingsTabsProvider allowed={settingsTabs.map(tab => tab.id)}>')
    expect(read('./SettingsTabs.tsx')).toContain("allowed && !allowed.includes(chosen) && !HIDDEN_TABS.includes(chosen) ? 'shop' : chosen")
  })

  it('supplier keys and the photo search key live in «Постачальники», shown to the owner only', () => {
    const suppliers = page.slice(page.indexOf('title="Постачальники з API'), page.indexOf('title="Категорії бренди'))
    expect(suppliers).toContain('<SupplierApiCard />')
    expect(suppliers).toContain('<PhotoAiSettingsCard />')
    expect(page.match(/\{currentRole === 'owner' && \(\s*<SettingsSection tab="suppliers"/g)).toHaveLength(2)
    expect(page).not.toContain('<SettingsSection tab="suppliers" rare')
  })

  it('the old-PC mode switch shows only where it was once set by hand', () => {
    expect(page).toContain('{liteModeKeptManually() && (')
    const block = page.slice(page.indexOf('{liteModeKeptManually() && ('), page.indexOf('<LiteModeCard />'))
    expect(block).toContain('title="Полегшений режим')
  })

  it('the list has an icon and a one-line description for every section; on a phone there is a way back', () => {
    const nav = read('./SettingsNav.tsx')
    for (const tab of SETTINGS_TABS) expect(nav, tab.id).toContain(` ${tab.id}: <`)
    expect(nav).toContain('Усі налаштування')
    expect(nav).toContain('{tab.hint}')
  })
})
