import { ownSortHeadline, ownSortMissing, type OwnSortSummary } from './siteOwnCategorySort'

/**
 * Тіло картки «Категорії для наших товарів» у помічнику «Сайту» (11.12.2026): підсумок по категоріях і по кілька назв
 * для очей. Переліку всіх товарів тут немає свідомо — їх тисячі; записується те, що сервер порахує в мить підтвердження.
 * Біля кожної категорії галочка: зняв — товари цієї категорії не записуються (вид товару програма могла зрозуміти не так).
 * Без `onToggle` (уже записано або йде запис) галочки лише показують вибір.
 */
export function SiteOwnSortCard({ summary, moreGroups, skipped, onToggle }: {
  summary: OwnSortSummary; moreGroups: number; skipped?: ReadonlySet<string>; onToggle?: (categoryId: string) => void
}) {
  return (
    <div className="mt-2 space-y-2 text-xs" data-site-own-sort>
      <p className="text-gray-700" data-site-own-sort-headline>{ownSortHeadline(summary)}</p>
      <ul className="max-h-80 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-100">
        {summary.groups.map(group => {
          const off = skipped?.has(group.category_id) ?? false
          return (
            <li key={group.category_id} data-site-own-sort-group={off ? 'off' : 'on'}>
              <label className={'flex min-h-11 items-center gap-3 px-2 py-1.5 ' + (onToggle ? 'cursor-pointer' : '')}>
                <input type="checkbox" className="h-4 w-4 shrink-0 accent-yellow-500" checked={!off} disabled={!onToggle} onChange={() => onToggle?.(group.category_id)}
                  aria-label={`Записати категорію «${group.category}», товарів: ${group.count}`} />
                <span className={'w-10 shrink-0 text-right font-semibold tabular-nums ' + (off ? 'text-gray-400' : 'text-gray-900')}>{group.count}</span>
                <span className={'min-w-0 flex-1 ' + (off ? 'opacity-50' : '')}>
                  <span className="font-medium text-gray-900">{group.category}</span>
                  <span className="block truncate text-gray-500" title={group.samples.join(' · ')}>{group.samples.join(' · ')}</span>
                </span>
              </label>
            </li>
          )
        })}
        {moreGroups > 0 && <li className="px-2 py-1.5 text-gray-500">і ще {moreGroups} категорій</li>}
      </ul>
      {ownSortMissing(summary) && <p className="text-gray-600" data-site-own-sort-missing>{ownSortMissing(summary)}</p>}
      {summary.note && <p className="text-amber-700">{summary.note}</p>}
      <p className="text-gray-500">Змінюється лише категорія. Зніміть галочку з категорії, яку записувати не треба. Запис іде через головний ПК каси, перед записом каса робить резервну копію.</p>
    </div>
  )
}
