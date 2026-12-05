/**
 * Випадний список замість ряду кнопок вибору.
 * 05.12.2026, власник: «всі місця, де потрібно робити вибір, — випадаючим меню» (рекомендація: там, де 4+ варіанти
 * або ряд переноситься). Перемикачі «так/ні» й два варіанти лишаються кнопками.
 */
export interface OptionItem<T extends string> {
  id: T
  label: string
  /** Число поруч із назвою (кількість замовлень тощо); 0 і порожнє не показуються. */
  count?: number
  disabled?: boolean
}

export function optionText(option: { label: string; count?: number }): string {
  return option.count ? `${option.label} (${option.count})` : option.label
}

export function OptionSelect<T extends string>({ value, options, onChange, label, className = '', ...rest }: {
  value: T
  options: ReadonlyArray<OptionItem<T>>
  onChange: (value: T) => void
  /** Підпис для читача екрана (видимого підпису немає). */
  label: string
  className?: string
  [data: `data-${string}`]: string | boolean | undefined
}) {
  return (
    <select value={value} aria-label={label} title={label} {...rest}
      onChange={event => onChange(event.target.value as T)}
      className={`h-8 max-w-full rounded-lg border border-gray-200 bg-white px-2.5 pr-7 text-xs font-medium text-gray-800 focus:outline-none focus:ring-2 focus:ring-yellow-300 ${className}`}>
      {options.map(option => (
        <option key={option.id} value={option.id} disabled={option.disabled}>{optionText(option)}</option>
      ))}
    </select>
  )
}
