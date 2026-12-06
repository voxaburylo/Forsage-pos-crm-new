import { useEffect, useState } from 'react'
import { ChevronLeft, ExternalLink, PlugZap } from 'lucide-react'
import { Layout } from '@/components/Layout'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { SITE_URL, errorText, siteCall, useSiteUnseenCount } from './siteGateway'
import { SiteOrdersTab } from './SiteOrdersTab'
import { SiteHomeTab, SiteReviewsTab } from './SiteSimpleTabs'
import { BANNERS, CATEGORIES, PAGES, PROMOS, SiteCrudTab } from './SiteCrudTab'
import { SitePhotosPage } from './SitePhotosPage'
import { SiteAllProductsTab } from './SiteAllProductsTab'
import { SiteSeoAssistantTab } from './SiteSeoAssistantTab'
import { SiteForumTab } from './SiteForumTab'
import { SITE_SECTIONS, SITE_TABS, SITE_TAB_INTRO, resolveSiteTab, siteSectionOf, type TabId } from './siteSections'
import { SiteNav } from './SiteNav'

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
 * «Сайт» (рішення власника 24.11.2026) — у власника (і в програмі, і у вебі з дому) та в тих, кому він дав доступ («Налаштування → Сайт»). Звідси керується сайт forsage-tires.com:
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
  const current: TabId = tab
  const section = SITE_SECTIONS.find(item => item.id === siteSectionOf(current))!
  const page = section.tabs.find(item => item.id === current)!
  // Телефон: спершу список сторінок, натиснули пункт — сторінка зі стрілкою назад. На ПК видно обидва.
  const [listOpen, setListOpen] = useState(true)
  const pick = (next: TabId) => { setTab(next); setListOpen(false) }
  const linkBad = link.state === 'stale' || link.state === 'down'
  const badge = (show: boolean) => show && unseen > 0 ? <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-semibold text-white" data-site-unseen>{unseen}</span> : null
  return (
    <Layout title="Сайт" actions={<><Button size="sm" variant="secondary" icon={<PlugZap size={14} />} loading={checking} onClick={() => void ping()} data-site-ping className="max-sm:hidden">Перевірити звʼязок</Button>
      <Button size="sm" variant="secondary" icon={<ExternalLink size={14} />} onClick={() => window.open(SITE_URL, '_blank', 'noopener,noreferrer')} data-site-open>Відкрити сайт</Button></>}>
      {/* 06.12.2026, слово власника: «урізати ці 13 кнопок… пунктами й підпунктами; так само й на ПК; найважливіше для роботи —
          фото, товари, замовлення, описи». Замість двох рядків кнопок (розділи й сторінки) — меню SiteNav.tsx. */}
      <div className="w-full lg:flex lg:items-start lg:gap-5" data-site-body>
        <SiteNav current={current} open={listOpen} onPick={pick} badge={id => badge(id === 'orders')}
          footer={!linkBad && <span role="status" data-site-link={link.state} title={link.text} className={`mt-2 flex items-center gap-1.5 px-1 text-xs max-sm:hidden ${link.state === 'ok' ? 'text-emerald-700' : 'text-gray-500'}`}>
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${link.state === 'ok' ? 'bg-emerald-500' : 'bg-gray-300'}`} />{link.state === 'ok' ? 'сайт на звʼязку' : 'перевіряємо звʼязок…'}</span>} />
        <div className={`${listOpen ? 'hidden lg:block' : 'block'} min-w-0 flex-1 space-y-3`} data-site-page={current}>
          <div>
            <button type="button" onClick={() => setListOpen(true)} data-site-back
              className="mb-1 inline-flex items-center gap-1 rounded-lg py-1 pr-2 text-sm font-medium text-gray-600 hover:text-gray-900 lg:hidden">
              <ChevronLeft size={16} aria-hidden="true" />Сайт
            </button>
            <h2 className="flex items-center text-lg font-semibold text-gray-900" data-site-title>
              {section.label !== page.label && <span className="mr-2 text-sm font-normal text-gray-400">{section.label} ·</span>}{page.label}{badge(current === 'orders')}
            </h2>
            {/* Пояснення — дрібним рядком без рамки; повністю — натиснути. */}
            <button type="button" data-site-intro onClick={() => setIntroOpen(value => !value)} title={introOpen ? 'Згорнути' : 'Показати повністю'}
              className={`w-full text-left text-xs leading-relaxed text-gray-500 hover:text-gray-700 ${introOpen ? '' : 'line-clamp-1'}`}>{SITE_TAB_INTRO[current]}</button>
          </div>
          {/* 05.12.2026 (пакет 168): смуга — лише коли зі звʼязком щось не так; коли все гаразд, досить позначки під меню. */}
          {linkBad && <p role="status" data-site-link={link.state} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">{link.text}</p>}
          {current === 'all' && <SiteAllProductsTab />}
          {current === 'photos' && <SitePhotosPage />}
          {current === 'seo' && <SiteSeoAssistantTab />}
          {current === 'promos' && <SiteCrudTab config={PROMOS} />}
          {current === 'orders' && <SiteOrdersTab />}
          {current === 'reviews' && <SiteReviewsTab />}
          {/* 06.12.2026: банери — це слайди вгорі головної, тож одна сторінка. */}
          {current === 'home' && <>
            <SiteHomeTab />
            <h3 className="pt-2 text-base font-semibold text-gray-900" data-site-banners>Банери</h3>
            <SiteCrudTab config={BANNERS} />
          </>}
          {current === 'categories' && <SiteCrudTab config={CATEGORIES} />}
          {current === 'pages' && <SiteCrudTab config={PAGES} />}
          {current === 'forum' && <SiteForumTab />}
        </div>
      </div>
    </Layout>
  )
}
