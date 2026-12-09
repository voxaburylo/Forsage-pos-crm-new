import { useState, useEffect, useRef } from 'react'
import { Plus, Tag, Pencil, Trash2, Check, X, FolderOpen } from 'lucide-react'
import { adminApi } from '@/features/admin/adminApi'
import { categoryMatches } from './categorySearch'
import { toast } from '@/components/ui/Toast'

export interface Category { id: string; name: string; sort_order: number; product_count?: number }
export interface Brand    { id: string; name: string }

export const UNCATEGORIZED_CATEGORY_ID = '__uncategorized'

interface CategorySidebarProps {
  categories: Category[]
  activeCategory: string
  onCategory: (id: string) => void
  onReload: () => void
  canEdit: boolean
  canDelete: boolean
}

export function CategorySidebar({
  categories,
  activeCategory,
  onCategory,
  onReload,
  canEdit,
  canDelete,
}: CategorySidebarProps) {
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState<string[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (editing !== null) input.current?.focus() }, [editing])

  function select(id: string) {
    if (id && id !== UNCATEGORIZED_CATEGORY_ID) setRecent(prev => [id, ...prev.filter(x => x !== id)].slice(0, 3))
    onCategory(id)
  }
  async function mutate(action: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setSaving(true)
    try {
      await action()
      onReload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося змінити категорію')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }
  function save() {
    const value = name.trim().replace(/\s+/g, ' ')
    if (editing === null || !value) return
    void mutate(async () => {
      if (editing) await adminApi.updateCategory(editing, value)
      else await adminApi.createCategory(value)
      setEditing(null)
      setQuery('')
      toast.success(editing ? 'Перейменовано' : 'Категорію додано')
    })
  }
  function remove(cat: Category) {
    const count = cat.product_count === undefined ? 'Прив’язані товари' : 'Товари (' + cat.product_count + ')'
    if (!confirm('Видалити категорію «' + cat.name + '»? ' + count + ' залишаться без категорії. Щоб перенести їх, скасуйте видалення, відкрийте категорію та виберіть «Перемістити».')) return
    void mutate(async () => {
      await adminApi.deleteCategory(cat.id)
      if (activeCategory === cat.id) select('')
      toast.success('Видалено')
    })
  }
  const filtered = categories.filter(cat => categoryMatches(cat.name, query))
  const last = recent.flatMap(id => categories.filter(cat => cat.id === id))
  const choose = (id: string, label: string) => <button type="button" key={id} onClick={() => select(id)}
    title={label} aria-pressed={activeCategory === id}
    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-gray-100 aria-pressed:bg-yellow-100">
    <FolderOpen size={14} /><span className="truncate">{label}</span>
  </button>
  return (
    <div className="w-full md:w-60 max-h-[calc(100dvh-6rem)] shrink-0 flex flex-col overflow-y-auto overscroll-contain pr-1 pb-4">
      <div className="sticky top-0 z-10 bg-white pb-1">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1 text-xs font-bold uppercase text-gray-500"><Tag size={12} /> Категорії · {filtered.length}</span>
          {canEdit && <button type="button" disabled={saving} onClick={() => { setEditing(''); setName('') }}
            className="flex items-center gap-1 rounded p-2 text-xs font-medium hover:bg-yellow-100" title="Додати категорію">
            <Plus size={14} /> Додати
          </button>}
        </div>
        {editing !== null && <div className="mb-2 flex gap-1">
          <input ref={input} value={name} maxLength={120} onChange={e => setName(e.target.value)} disabled={saving}
            onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(null) }}
            placeholder="Назва категорії" className="min-w-0 flex-1 rounded-lg border border-yellow-300 p-2 text-xs" />
          <button type="button" aria-label="Зберегти категорію" disabled={saving || !name.trim()} onClick={save} className="p-1 text-green-700"><Check size={16} /></button>
          <button type="button" aria-label="Скасувати" disabled={saving} onClick={() => setEditing(null)} className="p-1"><X size={16} /></button>
        </div>}
        <input type="search" value={query} placeholder="Знайти категорію…" aria-label="Знайти категорію"
          onChange={e => setQuery(e.target.value)} onKeyDown={e => {
            if (e.key === 'Escape') setQuery('')
            if (e.key === 'Enter' && filtered.length === 1) select(filtered[0].id)
          }} className="mb-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm" />
        {choose('', 'Всі товари')}
        {choose(UNCATEGORIZED_CATEGORY_ID, 'Без категорії')}
      </div>
      {!query && last.length > 0 && <div className="border-y py-1">
        <p className="px-2 text-xs text-gray-500">Нещодавні</p>
        {last.map(cat => choose(cat.id, cat.name))}
      </div>}
      {!filtered.length && <p className="p-2 text-sm">Категорій не знайдено</p>}
      {filtered.map(cat => <div key={cat.id} className={`flex shrink-0 items-center rounded-lg hover:bg-gray-100 ${activeCategory === cat.id ? 'bg-yellow-100' : ''}`}>
        <button type="button" title={cat.name} aria-label={cat.name} aria-pressed={activeCategory === cat.id}
          onClick={() => select(cat.id)} className="flex min-w-0 flex-1 items-center gap-1 px-2 py-2 text-left text-sm">
          <span className="min-w-0 flex-1 truncate">{cat.name}</span>
          <span className="text-xs tabular-nums text-gray-500">{cat.product_count}</span>
        </button>
        {canEdit && <button type="button" title="Перейменувати" aria-label={'Перейменувати ' + cat.name} disabled={saving}
          onClick={() => { setEditing(cat.id); setName(cat.name); input.current?.focus() }} className="rounded p-1.5 text-gray-500 hover:bg-yellow-100"><Pencil size={13} /></button>}
        {canDelete && <button type="button" title="Видалити" aria-label={'Видалити ' + cat.name} disabled={saving}
          onClick={() => remove(cat)} className="rounded p-1.5 text-gray-500 hover:bg-red-100"><Trash2 size={13} /></button>}
      </div>)}
    </div>
  )
}
