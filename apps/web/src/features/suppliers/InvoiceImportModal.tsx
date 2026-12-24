import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatMoney } from '@/lib/utils'
import { EMPTY_INVOICE_IMPORT_MAPPING, INVOICE_IMPORT_FIELDS, cleanImportCell, guessInvoiceImport, type InvoiceImportField, type InvoiceImportMapping, type LineItem } from './invoiceFormModel'
import { buildCheckedInvoiceImport, guessEndRow, rememberInvoiceLayout, restoredInvoiceLayout } from './invoiceImportInput'
import { columnCurrency, lastRate, rateInRows, rememberRate } from './invoiceImportCurrency'
import { bestSheetIndex, type InvoiceFile } from './invoiceFileRead'

const SHOWN_ROWS = 40

/**
 * 01.12.2026 (власник: «хороший інструмент для PDF і Excel: закинув документ і розібрав — рядки, колонки, щоб усе
 * вибиралось, налаштовувалось і зіставлялось»). Вікно зіставлення винесено з InvoiceFormPage (файл понад 2 300 рядків)
 * і доповнено: вибір аркуша, курс для валютних цін, з якого рядка починати, памʼять розкладки кожного постачальника.
 */
export function InvoiceImportModal({ file, busy, onClose, onConfirm }: {
  file: InvoiceFile | null
  busy: boolean
  onClose: () => void
  /** Перевірені рядки — сторінка шукає їх у базі й додає в накладну. */
  onConfirm: (items: LineItem[], skipped: number) => Promise<void>
}) {
  const [sheetIndex, setSheetIndex] = useState(0)
  const [mapping, setMapping] = useState<InvoiceImportMapping>({ ...EMPTY_INVOICE_IMPORT_MAPPING })
  const [startRow, setStartRow] = useState(0)
  const [headerRow, setHeaderRow] = useState<number | null>(null)
  const [rateText, setRateText] = useState('')
  const [rateHint, setRateHint] = useState('')
  const [manualEnd, setManualEnd] = useState<number | null>(null)
  const sheet = file?.sheets[sheetIndex] ?? null
  const rows = useMemo(() => sheet?.rows ?? [], [sheet])

  function openSheet(index: number) {
    const next = file?.sheets[index]
    if (!next) return
    const detected = guessInvoiceImport(next.rows)
    setSheetIndex(index)
    setManualEnd(null)
    setMapping(restoredInvoiceLayout(next.rows, detected.headerRow) ?? detected.mapping)
    setStartRow(detected.startRow)
    setHeaderRow(detected.headerRow)
  }
  // Курс підставляємо один раз на файл і валюту: стертий рукою не повертається сам (24.12.2026).
  const rateFilled = useRef<string | null>(null)
  useEffect(() => {
    if (!file) return
    rateFilled.current = null
    setRateText(''); setRateHint('')
    openSheet(bestSheetIndex(file.sheets))
    // Новий файл — нове зіставлення (openSheet читає лише file).
  }, [file])

  // Кінець товарів: сам знаходить останній рядок з кількістю й ціною (далі «Разом», прописом, підписи), доки людина не вкаже свій.
  const autoEnd = useMemo(() => guessEndRow(rows, mapping, startRow), [rows, mapping, startRow])
  const endRow = Math.max(startRow, manualEnd ?? autoEnd)
  const currency = useMemo(() => columnCurrency(rows, mapping.purchase, headerRow, startRow)
    ?? buildCheckedInvoiceImport(rows, mapping, startRow, headerRow, sheet?.numericRows, { rate: 1, endRow }).currency ?? null,
  [rows, mapping, headerRow, startRow, sheet, endRow])
  useEffect(() => {
    if (!currency || rateFilled.current === currency) return
    rateFilled.current = currency
    const fromFile = rateInRows(rows)
    const previous = lastRate(currency)
    const rate = fromFile ?? previous
    if (rate) { setRateText(String(rate)); setRateHint(fromFile ? 'курс з файла — перевірте' : 'ваш минулий курс') }
  }, [currency, rows])
  const rate = Number(rateText.replace(',', '.'))
  const preview = useMemo(
    () => buildCheckedInvoiceImport(rows, mapping, startRow, headerRow, sheet?.numericRows, { rate: rate > 0 ? rate : null, endRow }),
    [rows, mapping, startRow, headerRow, sheet, rate, endRow],
  )
  const width = useMemo(() => Math.max(0, ...rows.slice(0, 60).map(row => row.length)), [rows])

  function pick(column: number, field: InvoiceImportField | '') {
    setMapping(prev => {
      const next = { ...prev }
      for (const key of Object.keys(next) as InvoiceImportField[]) if (next[key] === column) next[key] = null
      if (field) next[field] = column
      return next
    })
  }

  async function confirm() {
    if (busy) return
    if (preview.error) { toast.error(preview.error); return }
    if (preview.items.length === 0) { toast.warning('Не залишилось товарних рядків. Перевірте рядок початку і колонки.'); return }
    rememberInvoiceLayout(rows, headerRow, mapping)
    if (currency && rate > 0) rememberRate(currency, rate)
    await onConfirm(preview.items, preview.skipped)
  }

  return (
    <Modal open={file !== null} onClose={onClose} title="Розбір файла накладної" size="xl" explicitClose>
      {file && sheet && (
        <div className="space-y-3 max-h-[80vh] overflow-y-auto pr-1">
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Над кожною колонкою виберіть, що в ній. Номер рядка зліва — «почати звідси». Обов'язкові: назва, кількість, закупка.
            Розкладку цього постачальника програма запамʼятає. Штрихкоди потім можна просто просканувати кнопкою «Прописати штрихкоди».
          </p>

          {file.sheets.length > 1 && (
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Аркуші файла">
              {file.sheets.map((candidate, index) => (
                <button key={candidate.name + index} type="button" role="tab" aria-selected={index === sheetIndex} onClick={() => openSheet(index)}
                  className={'rounded-lg px-3 py-1.5 text-xs font-semibold ' + (index === sheetIndex ? 'bg-yellow-400 text-black' : 'bg-gray-100 text-gray-700 hover:bg-gray-200')}>
                  {candidate.name} · {candidate.rows.length}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <div className="col-span-2 md:col-span-1">
              <span className="mb-1 block text-xs font-semibold text-gray-500">Файл</span>
              <div className="truncate rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm" title={file.fileName}>{file.fileName}</div>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-gray-500">Товари з рядка</span>
              <input type="number" min={1} max={Math.max(1, rows.length)} value={startRow + 1}
                onChange={e => setStartRow(Math.max(0, Math.min(rows.length - 1, (parseInt(e.target.value) || 1) - 1)))}
                className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400" />
              {headerRow !== null && <span className="mt-1 block text-[11px] text-gray-400">Заголовки — рядок {headerRow + 1}</span>}
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-gray-500">по рядок</span>
              <input type="number" min={startRow + 1} max={Math.max(1, rows.length)} value={endRow + 1}
                onChange={e => setManualEnd(Math.max(0, Math.min(rows.length - 1, (parseInt(e.target.value) || 1) - 1)))}
                className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400" />
              <span className="mt-1 block text-[11px] text-gray-400">{manualEnd === null ? 'Разом, підписи нижче — не беремо' : <button type="button" className="underline" onClick={() => setManualEnd(null)}>визначити самому</button>}</span>
            </label>
            {currency ? (
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-red-600">Курс: грн за 1 {currency}</span>
                <input inputMode="decimal" value={rateText} onChange={e => { setRateText(e.target.value); setRateHint('') }} placeholder="напр. 46,40"
                  className="w-full rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-yellow-400" />
                <span className="mt-1 block text-[11px] text-gray-500">{rateHint || 'Ціни у файлі не в гривнях — програма перерахує'}</span>
              </label>
            ) : null}
            <div>
              <span className="mb-1 block text-xs font-semibold text-gray-500">Результат</span>
              <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm">
                Додасться: <b>{preview.items.length}</b>{preview.skipped ? <>, пропущено: <b>{preview.skipped}</b></> : null}
                {preview.items.length > 0 && <>, разом <b className="whitespace-nowrap">{formatMoney(preview.items.reduce((sum, item) => sum + item.total, 0))}</b></>}
              </div>
            </div>
          </div>

          {preview.error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{preview.error}</p>}

          <div className="overflow-hidden rounded-xl border border-gray-200">
            <div className="max-h-[420px] overflow-auto">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 z-10 bg-white shadow-sm">
                  <tr>
                    <th className="sticky left-0 z-20 min-w-[64px] border-r border-gray-200 bg-white px-2 py-2 text-left text-[10px] font-bold uppercase text-gray-400">Рядок</th>
                    {Array.from({ length: width }).map((_, column) => {
                      const field = INVOICE_IMPORT_FIELDS.find(entry => mapping[entry.field] === column)?.field ?? ''
                      return (
                        <th key={column} className={'min-w-[130px] max-w-[260px] border-r border-gray-100 px-2 py-2 text-left align-top ' + (field ? 'bg-yellow-100/80' : 'bg-white')}>
                          <select aria-label={'Колонка ' + (column + 1)} value={field} onChange={e => pick(column, e.target.value as InvoiceImportField | '')}
                            className={'w-full rounded-lg border px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 ' + (field ? 'border-yellow-300 bg-yellow-50 font-semibold text-gray-900' : 'border-gray-200 bg-white text-gray-500')}>
                            <option value="">— не брати —</option>
                            {INVOICE_IMPORT_FIELDS.map(entry => <option key={entry.field} value={entry.field}>{entry.label}{entry.required || entry.field === 'qty' ? ' *' : ''}</option>)}
                          </select>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, SHOWN_ROWS).map((row, index) => {
                    const before = index < startRow || index > endRow
                    return (
                      <tr key={index} className={index === headerRow ? 'bg-blue-50 font-semibold text-gray-700' : before ? 'bg-gray-50 text-gray-400' : 'bg-white'}>
                        <td className="sticky left-0 z-[5] border-r border-gray-200 bg-inherit px-1 py-0.5 font-mono">
                          <button type="button" onClick={() => setStartRow(index)} title="Товари починаються з цього рядка"
                            className={'w-full rounded-md px-2 py-1 text-left text-xs font-semibold hover:bg-yellow-100 ' + (index === startRow ? 'bg-yellow-400 text-black' : '')}>
                            {index + 1}{index === startRow ? ' ▸' : index === endRow ? ' ■' : ''}
                          </button>
                        </td>
                        {Array.from({ length: width }).map((_, column) => {
                          const text = cleanImportCell(row[column])
                          const mapped = INVOICE_IMPORT_FIELDS.some(entry => mapping[entry.field] === column)
                          return <td key={column} title={text} className={'max-w-[260px] truncate border-b border-gray-50 px-2 py-1 ' + (mapped && !before ? 'bg-yellow-50 font-medium text-gray-900' : '')}>{text}</td>
                        })}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {rows.length > SHOWN_ROWS && <p className="border-t border-gray-100 bg-gray-50 px-3 py-1.5 text-[11px] text-gray-500">Показано перші {SHOWN_ROWS} з {rows.length} рядків; розбираються всі.</p>}
          </div>

          {preview.items.length > 0 && (
            <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-900">
              <p className="mb-1 font-semibold">Так буде в накладній (перші 3):</p>
              {preview.items.slice(0, 3).map(item => (
                <p key={item.client_key} className="truncate">
                  {item.sku && !item.sku.startsWith('AUTO') ? <span className="font-mono">{item.sku} · </span> : null}{item.product_name} — {item.qty} {item.unit} × {(item.purchase_price / 100).toFixed(2)} грн
                </p>
              ))}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-2">
            <Button type="button" variant="secondary" onClick={onClose}>Скасувати</Button>
            <Button type="button" onClick={() => void confirm()} loading={busy} disabled={preview.items.length === 0 || busy}>
              Додати {preview.items.length} позицій у накладну
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
