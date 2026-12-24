import { useState } from 'react'

/**
 * Ціле число (копії етикеток). Поле можна очистити й набрати заново, при вході все виділено. 24.12.2026: стерта «1»
 * одразу поверталась, і набране «5» ставало «15» етикетками.
 */
export function CountInput({ value, min = 0, max = 999, onChange, className, label, autoFocus }: {
  value: number; min?: number; max?: number; onChange: (value: number) => void; className?: string; label: string; autoFocus?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input type="number" inputMode="numeric" min={min} max={max} aria-label={label} value={draft ?? String(value)} autoFocus={autoFocus} className={className}
      onFocus={event => event.currentTarget.select()}
      onChange={event => {
        setDraft(event.target.value)
        const typed = parseInt(event.target.value, 10)
        onChange(Number.isFinite(typed) ? Math.min(max, Math.max(min, typed)) : min)
      }}
      onBlur={() => setDraft(null)} />
  )
}
