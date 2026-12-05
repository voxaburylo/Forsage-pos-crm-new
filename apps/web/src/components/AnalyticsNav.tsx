import { Link, useLocation, useNavigate } from 'react-router-dom'
import { OptionSelect } from '@/components/OptionSelect'
import { useStaffRights } from '@/lib/staffRights'
import { activeAnalyticsLink, visibleAnalyticsGroups } from '@/features/analytics/analyticsNav'
import { subChipClass } from '@/components/ui/tabStyles'

/** Два рядки навігації аналітики: групи і звіти вибраної групи. */
export function AnalyticsNav({ role }: { role: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  const rights = useStaffRights()
  const groups = visibleAnalyticsGroups(role, rights)
  if (!groups.length) return null
  const active = activeAnalyticsLink(groups, location.pathname, location.search)
  const activeGroup = groups.find(group => active && group.links.includes(active)) ?? groups[0]
  const tabClass = (on: boolean) => 'py-2 px-1 border-b-2 text-sm whitespace-nowrap transition-colors ' + (on
    ? 'border-[#FFD000] text-gray-900 font-semibold' : 'border-transparent text-gray-500 hover:text-gray-900 hover:border-gray-200 font-medium')
  return (
    // max-w-none: смуга на всю ширину до правого краю (загальне правило .app-main > * обрізало її на 48 px).
    <nav aria-label="Розділи аналітики" className="mb-4 -mx-4 px-4 -mt-4 md:-mx-6 md:px-6 md:-mt-6 max-w-none bg-white shrink-0 border-b border-gray-100">
      <div className="flex flex-wrap gap-x-5">
        {groups.map(group => (
          <Link key={group.id} to={group.links[0].to} className={tabClass(group === activeGroup)}>{group.label}</Link>
        ))}
      </div>
      {/* 05.12.2026 (власник: «вибір — випадаючим меню»): на телефоні звіти групи переносились у кілька рядків — там список. */}
      {activeGroup.links.length > 1 && (
        <div className="py-2 sm:hidden">
          <OptionSelect value={active?.to ?? ''} onChange={to => { if (to) navigate(to) }} label="Який звіт показати" className="h-10 w-full text-sm" data-analytics-phone-links
            options={[...(active && activeGroup.links.includes(active) ? [] : [{ id: '', label: 'Виберіть звіт' }]), ...activeGroup.links.map(link => ({ id: link.to, label: link.label }))]} />
        </div>
      )}
      {activeGroup.links.length > 1 && (
        <div className="flex flex-wrap gap-2 py-2 max-sm:hidden">
          {activeGroup.links.map(link => (
            <Link key={link.to} to={link.to}
              className={'rounded-full px-3 py-1 text-xs ' + subChipClass(link === active)}>
              {link.label}
            </Link>
          ))}
        </div>
      )}
    </nav>
  )
}
