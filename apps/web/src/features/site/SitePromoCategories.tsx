import { useSiteData } from './siteGateway'
import { categoryRows, type SiteCategory } from './siteModel'

/**
 * 29.11.2026 (аудит, «Сайт», п. 4): акція «на категорії» вимагала «кодів через кому», яких ніде не видно.
 * Тепер категорії сайту вибираються галочками зі списку (вкладені — з відступом). Значення лишається тим самим
 * рядком кодів через кому, тож запис на сайт не змінився.
 */
export function SitePromoCategories({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { data, error, loading } = useSiteData<Array<SiteCategory & { id: string | number; parent_id: string | number | null }>>('categories.list')
  const categories = (Array.isArray(data) ? data : []).map(row => ({ id: String(row.id), parent_id: row.parent_id == null ? null : String(row.parent_id), name: String(row.name ?? '') }))
  const chosen = new Set(value.split(/[\s,;]+/).map(part => part.trim()).filter(Boolean))
  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen)
    if (on) next.add(id); else next.delete(id)
    onChange([...next].join(', '))
  }
  return (
    <fieldset className="rounded-lg border border-gray-200 p-2.5" data-site-promo-categories>
      <legend className="px-1 text-sm font-medium text-gray-700">Категорії сайту</legend>
      {error && <p role="alert" className="text-xs text-amber-800">{error}</p>}
      {loading && !categories.length && <p className="text-xs text-gray-500">Завантажуємо категорії…</p>}
      <div className="max-h-56 overflow-y-auto">
        {categoryRows(categories).map(row => (
          <label key={row.id} className="flex cursor-pointer items-center gap-2 py-1.5 text-sm" style={{ paddingLeft: row.depth * 16 }}>
            <input type="checkbox" className="h-[18px] w-[18px] shrink-0 rounded border-gray-300 text-accent" checked={chosen.has(row.id)} onChange={event => toggle(row.id, event.target.checked)} />
            <span>{row.name}</span>
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-gray-400">Вкладені категорії діють разом із вибраною.</p>
    </fieldset>
  )
}
