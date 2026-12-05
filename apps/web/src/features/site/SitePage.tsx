import { useEffect, useState } from 'react'
import { ExternalLink, PlugZap } from 'lucide-react'
import { Layout } from '@/components/Layout'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { SITE_URL, errorText, siteCall, useSiteUnseenCount } from './siteGateway'
import { SiteOrdersTab } from './SiteOrdersTab'
import { SiteHomeTab, SiteReviewsTab, SiteSettingsTab } from './SiteSimpleTabs'
import { OptionSelect } from '@/components/OptionSelect'
import { BANNERS, CATEGORIES, PAGES, PROMOS, SiteCrudTab } from './SiteCrudTab'
import { SitePhotosPage } from './SitePhotosPage'
import { SiteAllProductsTab } from './SiteAllProductsTab'
import { useSiteSection } from './siteAccess'
import { SiteSeoAssistantTab } from './SiteSeoAssistantTab'
import { SiteForumTab } from './SiteForumTab'
import { SiteKeysTab } from './SiteKeysTab'
import { SITE_SECTIONS, SITE_TABS, SITE_TAB_INTRO, resolveSiteTab, siteSectionOf, type SectionId, type SiteTab, type TabId } from './siteSections'

// Будова розділу (розділи, сторінки, пояснення) — у siteSections.ts; звідси вона лише показується.
export { SITE_SECTIONS, SITE_TABS, SITE_TAB_INTRO }

interface SiteLink { state: 'checking' | 'ok' | 'stale' | 'down'; text: string }
/** Стан звʼязку із сайтом одним рядком: чи відповідає сайт і коли він востаннє забрав товари з програми. */
export function siteLinkText(answer: { site?: unknown; catalog_sync?: unknown } | null): SiteLink {
  if (!answer) return { state: 'down', text: 'Сайт не відповів. Перевірте інтернет і натисніть «Перевірити звʼязок».' }
  const sync = (answer.catalog_sync && typeof answer.catalog_sync === 'object' ? answer.catalog_sync : {}) as { minutes_since_ok?: unknown; stale?: unknown; last_error?: unknown }
  const minutes = Number(sync.minutes_since_ok)
  const when = Number.isFinite(minutes) ? (minutes < 1 ? 'щойно' : minutes < 90 ? `${Math.round(minutes)} хв тому` : `${Math.round(minutes / 60)} год тому`) : 'невідомо коли'
  const site = String(answer.site ?? 'сайт').slice(0, 60)
  if (sync.stale === true || sync.last_error) return { state: 'stale', text: `Сайт ${site} на звʼязку, але товари з програми забирав ${when}${sync.last_error ? ' — помилка: ' + String(sync.last_error).slice(0, 120) : ''}.` }
  return { state: 'ok', text: `Сайт ${site} на звʼязку. Товари, ціни й залишки з програми забрав ${when}.` }
}

const TAB_KEY = 'forsage.site.tab'
function storedTab(): TabId {
  try { return resolveSiteTab(localStorage.getItem(TAB_KEY)) } catch { return resolveSiteTab(null) }
}

/**
 * «Сайт» (рішення власника 24.11.2026) — у власника (і в програмі, і у вебі з дому) та в тих, кому він дав доступ («Налаштування → Ключі й доступ»). Звідси керується сайт forsage-tires.com:
 * замовлення сайту, його клієнти, описи й фото товарів, категорії, банери, акції, головна, сторінки, відгуки, налаштування.
 * Сайт живе у своїй базі; кожна дія йде на сервер програми, а він — на шлюз сайту. Гроші приймає лише каса.
 */
export default function SitePage() {
  const [tab, setTabState] = useState<TabId>(storedTab)
  const setTab = (next: TabId) => { setTabState(next); try { localStorage.setItem(TAB_KEY, next) } catch { /* без памʼяті */ } }
  const unseen = useSiteUnseenCount(true)
  const [checking, setChecking] = useState(false)
  const [introOpen, setIntroOpen] = useState(false)
  const [link, setLink] = useState<SiteLink>({ state: 'checking', text: 'Перевіряємо звʼязок із сайтом…' })
  // Перевірка звʼязку із сайтом: сайт називає себе, свій час і стан обміну каталогом.
  async function ping() {
    setChecking(true)
    try {
      const state = siteLinkText(await siteCall<{ site?: unknown; catalog_sync?: unknown }>('ping'))
      setLink(state)
      if (state.state === 'ok') toast.success(state.text); else toast.warning(state.text)
    } catch (reason) { const text = errorText(reason, 'Немає звʼязку із сайтом'); setLink({ state: 'down', text }); toast.error(text) } finally { setChecking(false) }
  }
  // Стан звʼязку видно одразу, без натискань.
  useEffect(() => {
    let alive = true
    siteCall<{ site?: unknown; catalog_sync?: unknown }>('ping').then(answer => { if (alive) setLink(siteLinkText(answer)) }, reason => { if (alive) setLink({ state: 'down', text: errorText(reason, 'Немає звʼязку із сайтом') }) })
    return () => { alive = false }
  }, [])
  const { owner } = useSiteSection()
  const allowed = (item: SiteTab) => owner || !item.ownerOnly
  const current = owner || allowed(SITE_TABS.find(item => item.id === tab)!) ? tab : 'orders'
  const section: SectionId = siteSectionOf(current)
  const linkBad = link.state === 'stale' || link.state === 'down'
  const sectionTabs = SITE_SECTIONS.find(item => item.id === section)!.tabs.filter(allowed)
  const badge = (show: boolean) => show && unseen > 0 ? <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-semibold text-white" data-site-unseen>{unseen}</span> : null
  return (
    <Layout title="Сайт" actions={<><Button size="sm" variant="secondary" icon={<PlugZap size={14} />} loading={checking} onClick={() => void ping()} data-site-ping className="max-sm:hidden">Перевірити звʼязок</Button>
      <Button size="sm" variant="secondary" icon={<ExternalLink size={14} />} onClick={() => window.open(SITE_URL, '_blank', 'noopener,noreferrer')} data-site-open>Відкрити сайт</Button></>}>
      <div className="w-full space-y-3" data-site-body>
        {/* 05.12.2026 (пакет 168): смуга на всю ширину — лише коли зі звʼязком щось не так. Коли все гаразд, досить
            зеленої позначки праворуч від розділів (повний текст — у підказці й кнопкою «Перевірити звʼязок»). */}
        {linkBad && <p role="status" data-site-link={link.state} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">{link.text}</p>}
        {/* 29.11.2026, власник (скрин): «одна виділена жовта вкладка, друга прозора» — розділ тепер насичено жовтий, вкладка розділу — світло-жовта з рамкою.
            26.11.2026, слово власника: «чотири колонки на всю ширину — некрасиво, багато порожнього місця». Розділи — компактний
            перемикач за шириною слів, вкладки розділу — поруч в одному рядку. 29.11.2026 (аудит, знімки з телефона): на вузькому екрані вкладки
            переносяться в другий рядок, а не ховаються за краєм — гортання рядка ніхто не помічав. */}
        {/* 04.12.2026, власник (головний ПК): «вгорі знову задвоєння кнопок, одна постійно виділена, купа незрозумілих кнопок
            налаштувань». Розділи й вкладки стояли в одному рядку, обидва рівні — жовтими кнопками: читалось як дев'ять кнопок із
            двома натиснутими. Тепер це два окремі рядки: зверху розділи (єдина жовта кнопка), під ними — сторінки вибраного
            розділу простими підкресленими написами, як вкладки в усій програмі. */}
        {/* 05.12.2026 (власник: «вибір — випадаючим меню»): на телефоні розділи й сторінки переносились у кілька рядків
            кнопок — там один список «Розділ · Сторінка». На ПК — як було. */}
        <div className="sm:hidden">
          <OptionSelect value={current} onChange={setTab} label="Сторінка сайту" className="h-10 w-full text-sm" data-site-phone-nav
            options={SITE_SECTIONS.flatMap(item => item.tabs.filter(allowed).map(page => ({ id: page.id, label: `${item.label} · ${page.label}`, count: page.id === 'orders' ? unseen : undefined })))} />
        </div>
        <div className="space-y-1 max-sm:hidden" data-site-nav>
          <div className="flex items-center gap-3">
          <div role="tablist" aria-label="Розділи сайту" className="flex w-max max-w-full flex-wrap gap-0.5 rounded-lg bg-gray-100 p-0.5 lg:flex-nowrap" data-site-sections>
            {SITE_SECTIONS.map(item => (
              <button key={item.id} type="button" role="tab" aria-selected={section === item.id} data-site-section={item.id}
                ref={section === item.id ? node => node?.scrollIntoView?.({ inline: 'center', block: 'nearest' }) : undefined}
                onClick={() => { if (section !== item.id) setTab(item.tabs.find(allowed)!.id) }}
                className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-sm max-sm:px-2.5 ${section === item.id ? 'bg-yellow-400 font-semibold text-gray-900 shadow-sm' : 'text-gray-600 hover:bg-white hover:text-gray-900'}`}>
                {item.label}{badge(item.id === 'sales')}
              </button>
            ))}
          </div>
          {!linkBad && <span role="status" data-site-link={link.state} title={link.text} className={`inline-flex shrink-0 items-center gap-1.5 text-xs max-sm:hidden ${link.state === 'ok' ? 'text-emerald-700' : 'text-gray-500'}`}>
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${link.state === 'ok' ? 'bg-emerald-500' : 'bg-gray-300'}`} />{link.state === 'ok' ? 'сайт на звʼязку' : 'перевіряємо звʼязок…'}</span>}
          </div>
          <div role="tablist" aria-label="Вкладки розділу" className="flex flex-wrap gap-x-5 border-b border-gray-200" data-site-subtabs>
            {sectionTabs.map(item => (
              <button key={item.id} type="button" role="tab" aria-selected={current === item.id} data-site-tab={item.id} onClick={() => setTab(item.id)}
                className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-1 py-2 text-sm ${current === item.id ? 'border-[#FFD000] font-semibold text-gray-900' : 'border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-900'}`}>
                {item.label}{badge(item.id === 'orders')}
              </button>
            ))}
          </div>
        </div>
        {/* Пояснення — дрібним рядком без рамки; повністю — натиснути. */}
        <button type="button" data-site-intro onClick={() => setIntroOpen(value => !value)} title={introOpen ? 'Згорнути' : 'Показати повністю'}
          className={`w-full text-left text-xs leading-relaxed text-gray-500 hover:text-gray-700 ${introOpen ? '' : 'line-clamp-1'}`}>{SITE_TAB_INTRO[current]}</button>
        {current === 'seo' && <SiteSeoAssistantTab />}
        {current === 'forum' && <SiteForumTab />}
        {current === 'all' && <SiteAllProductsTab />}
        {current === 'photos' && <SitePhotosPage />}
        {current === 'categories' && <SiteCrudTab config={CATEGORIES} />}
        {current === 'promos' && <SiteCrudTab config={PROMOS} />}
        {current === 'orders' && <SiteOrdersTab />}
        {current === 'reviews' && <SiteReviewsTab />}
        {current === 'home' && <SiteHomeTab />}
        {current === 'banners' && <SiteCrudTab config={BANNERS} />}
        {current === 'pages' && <SiteCrudTab config={PAGES} />}
        {current === 'settings' && <SiteSettingsTab />}
        {current === 'keys' && owner && <SiteKeysTab />}
      </div>
    </Layout>
  )
}
