import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ClipboardPaste, Image, Paperclip } from 'lucide-react'

/** Завантаження скриншотів і буфер доступні поруч із пошуком. Ctrl+V і перетягування діють як раніше. */
export function OrderItemsHeader({ cartBusy, onCartFiles, onPaste }: {
  cartBusy: boolean
  onCartFiles: (files: File[]) => void
  onPaste: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    function close(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  const label = cartBusy ? 'Розпізнаю…' : 'Скрин або буфер'
  return (
    <div ref={root} className="relative" data-order-items-header onKeyDown={event => {
      if (event.key === 'Escape') { setOpen(false); root.current?.querySelector('button')?.focus() }
    }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)} disabled={cartBusy}
        title="Скриншот кошика або текст з буфера (Ctrl+V)" onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); event.stopPropagation(); if (!cartBusy) onCartFiles(Array.from(event.dataTransfer.files)) }}
        className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 lg:min-h-9">
        <Paperclip size={19} /><span className={cartBusy ? 'text-xs' : 'hidden sm:block'}>{label}</span><ChevronDown className="hidden sm:block" size={14} />
      </button>
      <input type="file" accept="image/*" multiple ref={files} className="hidden" disabled={cartBusy}
        onChange={event => { const data = Array.from(event.target.files ?? []); event.target.value = ''; onCartFiles(data) }} />
      {open && <div className="absolute right-0 top-full z-30 mt-1 w-56 rounded-xl border border-gray-200 bg-white p-1 text-sm shadow-md">
        <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 hover:bg-gray-100 lg:min-h-9"
          onClick={() => { setOpen(false); files.current?.click() }}><Image size={16} />Скрин кошика</button>
        <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 hover:bg-gray-100 lg:min-h-9" data-order-paste-clipboard
          onClick={() => { setOpen(false); onPaste() }}><ClipboardPaste size={16} />Вставити з буфера</button>
      </div>}
    </div>
  )
}
