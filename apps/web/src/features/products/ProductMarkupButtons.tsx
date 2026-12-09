/**
 * 09.12.2026 (власник: «навести порядок у картці товару»): ціна від закупки — кнопками «За сіткою», «+30%», «+40%» …
 * замість малого списку «▾» біля ціни. Варіанти ті самі, що були у «▾»: сітка націнок і швидкі відсотки з налаштувань.
 * Кнопки показує той, хто бачить закупівельну ціну (без закупки рахувати нема від чого).
 */
export function markupButtonLabels(percents: readonly number[]): Array<{ value: string; label: string }> {
  return [
    { value: 'table', label: 'За сіткою' },
    ...percents.filter(percent => Number(percent) > 0).map(percent => ({ value: `pct:${percent}`, label: `+${percent}%` })),
  ]
}

export function ProductMarkupButtons({ percents, disabled = false, onPick }: {
  percents: readonly number[]
  disabled?: boolean
  onPick: (value: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-markup-buttons>
      <span className="text-xs text-gray-500">Від закупки:</span>
      {markupButtonLabels(percents).map(button => (
        <button key={button.value} type="button" disabled={disabled} onClick={() => onPick(button.value)}
          title={button.value === 'table' ? 'Ціна продажу за сіткою націнок із налаштувань' : `Ціна продажу = закупка ${button.label}`}
          className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {button.label}
        </button>
      ))}
    </div>
  )
}
