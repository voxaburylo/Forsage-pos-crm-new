import { useState, type InputHTMLAttributes, type KeyboardEvent } from 'react'
import { Input } from '@/components/ui'

// 12.12.2026: поле марки/моделі авто з підказками під ним (carCatalog.ts). Стрілки — вибір, Enter — взяти підказку,
// Esc — сховати. Без підказок поле поводиться як звичайне (Enter у формі працює як раніше).

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  label?: string
  value: string
  onValueChange: (value: string) => void
  suggest: (value: string) => string[]
}

export function CarSuggestInput({ value, onValueChange, suggest, onKeyDown, onFocus, onBlur, ...props }: Props) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const items = open && !props.disabled ? suggest(value).filter(item => item.trim().toLowerCase() !== value.trim().toLowerCase()) : []
  // Почав писати — перша підказка вже виділена, Enter її бере; порожнє поле — лише список, Enter не перехоплюємо.
  const current = items.length ? (active >= 0 ? Math.min(active, items.length - 1) : value.trim() ? 0 : -1) : -1

  function pick(item: string) {
    onValueChange(item)
    setActive(-1)
    setOpen(true)
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (items.length) {
      if (event.key === 'ArrowDown') { event.preventDefault(); setActive((current + 1) % items.length); return }
      if (event.key === 'ArrowUp') { event.preventDefault(); setActive(current <= 0 ? items.length - 1 : current - 1); return }
      if (event.key === 'Escape') { event.preventDefault(); setOpen(false); return }
      if (event.key === 'Enter' && current >= 0) { event.preventDefault(); event.stopPropagation(); pick(items[current]); return }
    }
    onKeyDown?.(event)
  }

  return (
    <div className="relative">
      <Input {...props} value={value} autoComplete="off" role="combobox" aria-expanded={items.length > 0} aria-autocomplete="list"
        onChange={event => { onValueChange(event.target.value); setActive(-1); setOpen(true) }}
        onFocus={event => { setOpen(true); onFocus?.(event) }}
        onBlur={event => { setOpen(false); setActive(-1); onBlur?.(event) }}
        onKeyDown={keyDown} />
      {items.length > 0 && (
        <ul role="listbox" data-car-suggest
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
          {items.map((item, at) => (
            <li key={item} role="option" aria-selected={at === current}>
              <button type="button" data-car-suggest-item
                onMouseDown={event => event.preventDefault()}
                onClick={() => pick(item)}
                className={`block w-full px-3 py-2 text-left text-sm ${at === current ? 'bg-yellow-50 font-semibold text-gray-900' : 'text-gray-700 hover:bg-gray-50'}`}>
                {item.trim()}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
