import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { SITE_SECTIONS, type TabId } from './siteSections'

/**
 * Меню розділу «Сайт» пунктами й підпунктами (06.12.2026, слово власника: «урізати ці 13 кнопок… компактніше й красивіше
 * пунктами й підпунктами»; «так само й на ПК»). На ПК — вузька колонка зліва, сторінка справа; на телефоні — спершу цей
 * список, натиснув пункт — відкрилась сторінка зі стрілкою «Сайт» назад (SitePage.tsx). Як «Налаштування» (SettingsNav.tsx).
 */
export function SiteNav({ current, open, onPick, badge, footer }: {
  current: TabId; open: boolean; onPick: (tab: TabId) => void; badge: (tab: TabId) => ReactNode; footer?: ReactNode
}) {
  return (
    <nav aria-label="Сторінки сайту" data-site-nav
      className={`${open ? 'block' : 'hidden'} lg:sticky lg:top-4 lg:block lg:w-52 lg:shrink-0`}>
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white py-1">
        {SITE_SECTIONS.map(section => (
          <div key={section.id} data-site-section={section.id} className="py-1">
            <p className="px-3 pb-0.5 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{section.label}</p>
            <ul>
              {section.tabs.map(tab => {
                const active = tab.id === current
                return (
                  <li key={tab.id}>
                    <button type="button" data-site-item={tab.id} aria-current={active ? 'page' : undefined} onClick={() => onPick(tab.id)}
                      className={`flex w-full items-center gap-2 border-l-[3px] px-3 py-2 text-left text-sm transition-colors max-lg:py-2.5 ${active
                        ? 'border-[#FFD000] bg-amber-50 font-semibold text-gray-900'
                        : 'border-transparent text-gray-700 hover:bg-gray-50 hover:text-gray-900'}`}>
                      <span className="min-w-0 flex-1">{tab.label}</span>
                      {badge(tab.id)}
                      <ChevronRight size={15} className="shrink-0 text-gray-300 lg:hidden" aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
      {footer}
    </nav>
  )
}
