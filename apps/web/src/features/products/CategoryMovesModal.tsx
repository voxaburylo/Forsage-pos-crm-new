import { useState } from 'react'
import { adminApi } from '@/features/admin/adminApi'
import { Button, Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { productApi } from './productApi'
import { bulkUpdateProducts } from './bulkProductUpdate'
import { chunks, planCategoryMoves, readCategoryMoves, type CategoryMovePlan, type KnownProduct } from './categoryMovesModel'

/**
 * «Товари → Файли → Категорії з файлу» (03.12.2026). Файл (Excel/CSV) з колонками «ID» і «Стане»: спершу показуємо,
 * скільки карток у яку категорію піде, що вже на місці, чого не знайдено; лише після «Перенести» — масова зміна категорії
 * (залишок і ціни не змінюються). Правила — categoryMovesModel.ts.
 */
async function loadAllProducts(): Promise<KnownProduct[]> {
  const out: KnownProduct[] = []
  for (let page = 1; page <= 200; page += 1) {
    const answer = await productApi.list({ page, per_page: 500 })
    const data = answer.data ?? []
    for (const product of data) out.push({ id: product.id, category_id: product.category_id ?? null })
    if (data.length < 500) break
  }
  return out
}

async function readTable(file: File): Promise<unknown[][]> {
  const XLSX = await import('xlsx')
  const book = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  const rows: unknown[][] = []
  // Усі аркуші з колонками ID/Стане (у таблиці від Claude — «Без категорії» і «Дублі категорій»); заголовок — з першого.
  for (const name of book.SheetNames) {
    const sheet = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, blankrows: false })
    if (!sheet.length) continue
    const head = sheet[0].map(cell => String(cell ?? '').trim().toLowerCase())
    if (!head.includes('id')) continue
    if (!rows.length) rows.push(sheet[0])
    const idAt = head.indexOf('id'), firstHead = rows[0].map(cell => String(cell ?? '').trim().toLowerCase())
    // Аркуші з іншим порядком колонок вирівнюємо під перший заголовок.
    for (const line of sheet.slice(1)) rows.push(firstHead.map(name => line[head.indexOf(name)] ?? (name === 'id' ? line[idAt] : '')))
  }
  return rows
}

export function CategoryMovesModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<CategoryMovePlan | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'' | 'read' | 'apply'>('')
  const [progress, setProgress] = useState('')
  const total = plan ? plan.groups.reduce((sum, group) => sum + group.productIds.length, 0) : 0

  async function pick(file: File) {
    setBusy('read'); setError(''); setPlan(null)
    try {
      const { rows, error: readError } = readCategoryMoves(await readTable(file))
      if (readError) { setError(readError); return }
      const [categories, products] = await Promise.all([adminApi.listCategories().then(answer => answer.data ?? []), loadAllProducts()])
      setPlan(planCategoryMoves(rows, categories as Array<{ id: string; name: string }>, products))
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не вдалося прочитати файл') } finally { setBusy('') }
  }

  async function apply() {
    if (!plan || !total) return
    setBusy('apply')
    let done = 0
    try {
      for (const group of plan.groups) {
        for (const part of chunks(group.productIds)) {
          setProgress(`«${group.category}»: ${done} з ${total}`)
          await bulkUpdateProducts(part, { category_id: group.categoryId })
          done += part.length
        }
      }
      toast.success(`Перенесено в категорії: ${done} товарів`)
      onDone()
    } catch (reason) {
      toast.error((reason instanceof Error ? reason.message : 'Не вдалося') + ` (перенесено ${done} з ${total}; можна повторити — уже перенесені стануть «на місці»)`)
    } finally { setBusy(''); setProgress('') }
  }

  return (
    <Modal open onClose={busy === 'apply' ? () => undefined : onClose} title="Категорії з файлу" size="lg">
      <div className="space-y-3 text-sm" data-category-moves>
        <p className="text-gray-600">Файл Excel із колонками «ID» і «Стане». Змінюється лише категорія — залишок і ціни ні.</p>
        <input type="file" accept=".xlsx,.xls,.csv" disabled={busy !== ''} onChange={event => { const file = event.target.files?.[0]; if (file) void pick(file); event.target.value = '' }}
          className="block w-full text-sm" data-category-moves-file />
        {busy === 'read' && <p role="status" className="text-gray-500">Читаю файл і звіряю з товарами…</p>}
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-red-700">{error}</p>}
        {plan && (
          <div className="space-y-2" data-category-moves-plan>
            <p className="font-semibold text-gray-900">Перенести: {total} товарів у {plan.groups.length} категорій. Уже на місці: {plan.unchanged}.</p>
            {plan.missing.length > 0 && <p className="text-amber-800">Не знайдено серед діючих карток: {plan.missing.length} (видалені чи об’єднані) — пропускаю.</p>}
            {plan.unknownCategories.length > 0 && <p className="text-amber-800">Немає таких категорій: {plan.unknownCategories.join(', ')} — ці рядки пропускаю (створіть категорію в «Довідниках», якщо треба).</p>}
            <ul className="max-h-60 divide-y divide-gray-100 overflow-auto rounded-lg border border-gray-200">
              {plan.groups.map(group => <li key={group.categoryId} className="flex justify-between px-3 py-1.5"><span>{group.category}</span><span className="text-gray-500">{group.productIds.length}</span></li>)}
            </ul>
          </div>
        )}
        {progress && <p role="status" className="text-gray-600">{progress}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy === 'apply'} onClick={onClose}>Закрити</Button>
          <Button disabled={!total || busy !== ''} loading={busy === 'apply'} onClick={() => void apply()} data-category-moves-apply>Перенести {total || ''}</Button>
        </div>
      </div>
    </Modal>
  )
}
