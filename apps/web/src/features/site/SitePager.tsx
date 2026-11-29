import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui'

/**
 * 29.11.2026 (аудит, розділ «Сайт»): списки замовлень і покупців сайту показували лише перші 50/100 без гортання —
 * старіші було видно тільки пошуком. Шлюз сайту приймає limit/offset; «Далі» доступне, доки сторінка повна.
 */
export function SitePager({ page, size, shown, onPage }: { page: number; size: number; shown: number; onPage: (page: number) => void }) {
  if (page === 0 && shown < size) return null
  return (
    <div className="flex items-center justify-center gap-2 py-2 text-sm text-gray-600" data-site-pager>
      <Button size="sm" variant="secondary" icon={<ChevronLeft size={14} />} disabled={page === 0} onClick={() => onPage(page - 1)}>Новіші</Button>
      <span>{page * size + 1}–{page * size + shown}</span>
      <Button size="sm" variant="secondary" disabled={shown < size} onClick={() => onPage(page + 1)}>Старіші <ChevronRight size={14} /></Button>
    </div>
  )
}
