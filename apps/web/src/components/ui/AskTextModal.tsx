import { useState } from 'react'
import { Button } from './Button'
import { Modal } from './Modal'

/**
 * 29.11.2026 (аудит розділу «Сайт»): заміна системного вікна введення window.prompt().
 * У програмі на касі (Electron) prompt() не підтримується взагалі — кнопки «Ціна ±%» і «перейменувати розділ форуму»
 * там мовчки нічого не робили. Це звичайне вікно програми: одне поле, «Скасувати» й кнопка дії; Enter — підтвердити.
 */
export function AskTextModal(props: {
  title: string
  label: string
  initial?: string
  placeholder?: string
  hint?: string
  confirmLabel?: string
  inputMode?: 'text' | 'decimal' | 'numeric'
  maxLength?: number
  onSubmit: (value: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(props.initial ?? '')
  const submit = () => { const text = value.trim(); if (text) props.onSubmit(text) }
  return (
    <Modal open onClose={props.onClose} title={props.title} size="sm">
      <form className="space-y-3" data-ask-text onSubmit={event => { event.preventDefault(); submit() }}>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-gray-700">{props.label}</span>
          <input autoFocus value={value} onChange={event => setValue(event.target.value)} inputMode={props.inputMode ?? 'text'}
            placeholder={props.placeholder} maxLength={props.maxLength ?? 200}
            className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
          {props.hint && <span className="mt-1 block text-xs text-gray-500">{props.hint}</span>}
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={props.onClose}>Скасувати</Button>
          <Button type="submit" disabled={!value.trim()}>{props.confirmLabel ?? 'Гаразд'}</Button>
        </div>
      </form>
    </Modal>
  )
}
