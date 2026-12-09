import { useEffect, useState } from 'react'
import { adminApi, type QuickItemConfig } from '@/features/admin/adminApi'
import { categoryMatches } from '../products/categorySearch'
import { categoryKey } from '../pos/quickGalleryModel'

type Folder = { id: string; name: string; product_count?: number }

export function QuickCategoryPicker({ item, onChange }: { item: QuickItemConfig; onChange: (next: QuickItemConfig) => void }) {
  const [folders, setFolders] = useState<Folder[] | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setError(false)
    adminApi.listCategories().then(({ data }) => { if (active) setFolders(data) })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [attempt])
  if (error) return <button type="button" onClick={() => setAttempt(n => n + 1)}>Не вдалося отримати категорії. Повторити</button>
  if (!folders) return <p>Завантаження категорій…</p>
  const selected = (item.category_filter ?? []).map((name, index) => {
    const id = item.category_ids?.[index]
    return folders.find(f => id ? f.id === id : categoryKey(f.name) === categoryKey(name)) ?? { id: id ?? '', name }
  })
  const update = (next: Folder[]) => onChange({ ...item, category_ids: next.map(f => f.id), category_filter: next.map(f => f.name) })
  const filtered = folders.filter(f => categoryMatches(f.name, query))
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-1">{selected.map((f, i) => (
      <button type="button" key={i} className="rounded-lg bg-yellow-100 px-2 py-1 text-xs" onClick={() => update(selected.filter((_, j) => i !== j))}>
        {f.name}{folders.some(row => row.id === f.id) ? '' : ' (не знайдено)'} ×
      </button>
    ))}</div>
    <input className="w-full rounded-lg border p-2 text-sm" value={query} onChange={e => setQuery(e.target.value)}
      aria-label="Пошук категорій для каси" placeholder="Знайти категорію…" />
    <div className="max-h-44 overflow-y-auto">
      {filtered.map(f => {
        const checked = selected.some(row => row.id === f.id)
        return <label key={f.id} className="flex cursor-pointer items-center gap-2 p-2 text-sm hover:bg-slate-50">
          <input type="checkbox" checked={checked} onChange={() => update(checked ? selected.filter(row => row.id !== f.id) : [...selected, f])} />
          {f.name}<span className="ml-auto text-slate-500">{f.product_count}</span>
        </label>
      })}
      {!filtered.length && <p className="p-2 text-sm">Категорій не знайдено</p>}
    </div>
  </div>
}
