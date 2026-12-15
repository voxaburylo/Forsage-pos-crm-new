import { useState } from 'react'
import { ChevronDown, MessageSquare } from 'lucide-react'

interface Props {
  comment: string
  onChange: (value: string) => void
  urgent: boolean
  onUrgent: (value: boolean) => void
}

export function OrderFormComment({ comment, onChange, urgent, onUrgent }: Props) {
  const [open, setOpen] = useState<boolean | null>(null)
  const expanded = open ?? Boolean(comment || urgent)
  return (
    <section className="min-w-0 rounded-lg border border-gray-200 bg-white text-sm text-gray-700" data-order-comment>
      <div className="flex flex-wrap items-center gap-x-4 px-3">
        <button type="button" aria-expanded={expanded} aria-controls="order-comment-editor" onClick={() => setOpen(!expanded)}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left font-medium hover:text-gray-950 lg:min-h-9">
          <MessageSquare size={16} className="shrink-0" /> Коментар
          <ChevronDown size={16} className={expanded ? 'shrink-0 rotate-180' : 'shrink-0'} />
          {!expanded && <span className="truncate font-normal text-gray-500">{comment}</span>}
        </button>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 lg:min-h-9">
          <input type="checkbox" checked={urgent} onChange={event => onUrgent(event.target.checked)} className="size-4 accent-gray-700" />
          <span className={urgent ? 'font-semibold text-amber-900' : ''}>Терміново</span>
        </label>
      </div>
      <div hidden={!expanded} id="order-comment-editor" className="px-3 pb-3">
        <textarea value={comment} onChange={event => onChange(event.target.value)} rows={2}
          placeholder="Особливі побажання клієнта…" aria-label="Коментар до замовлення"
          className="block w-full rounded-lg border border-gray-200 bg-white p-2 text-base focus:outline-none focus:ring-1 focus:ring-gray-400" />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {['Передзвонити', 'Самовивіз', 'Потрібна накладна', 'Доставка'].filter(tag => !comment.includes(tag)).map(tag => (
            <button key={tag} type="button" onClick={() => onChange([comment.trim(), tag].filter(Boolean).join(', '))}
              className="min-h-11 rounded-lg border border-gray-200 px-2.5 hover:bg-gray-50 lg:min-h-9">
              {tag}
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
