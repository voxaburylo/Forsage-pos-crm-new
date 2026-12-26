import { useEffect, useRef, useState } from 'react'
import { ArrowDownCircle, ArrowUpCircle } from 'lucide-react'
import { cashOperationApi } from './cashOperationApi'
import type { CashOperationType } from '@/types/cashOperation'
import { Modal, Button, Input } from '@/components/ui'
import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'
import { toast } from '@/components/ui/Toast'
import { formatMoney } from '@/lib/utils'

interface Props {
  open:    boolean
  shiftId: string
  onClose: () => void
  /** Що вибрано при відкритті: «Каса та витрати» відкриває вікно вже з потрібною дією. */
  initialType?: CashOperationType
  onSaved?: () => void
}

const defaultSource = (type: CashOperationType) => type === 'in' ? 'change_fund' : 'cashbox'

export function CashOperationModal({ open, shiftId, onClose, initialType = 'in', onSaved }: Props) {
  const [type, setType]       = useState<CashOperationType>(initialType)
  const [amount, setAmount]   = useState('')
  const [note, setNote]       = useState('')
  const [source, setSource]   = useState(defaultSource(initialType))
  const [saving, setSaving]   = useState(false)
  const savingRef = useRef(false)
  const safeClose = () => { if (!savingRef.current) { reset(); onClose() } }

  function reset() {
    setAmount('')
    setNote('')
    setType(initialType)
    setSource(defaultSource(initialType))
  }
  useEffect(() => {
    if (open) { setType(initialType); setSource(defaultSource(initialType)) }
  }, [open, initialType])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (savingRef.current) return
    const kopecks = parseMoneyInput(amount)
    if (kopecks === null) { toast.error(moneyFormatHint); return }
    if (kopecks <= 0) { toast.error('Введіть суму більше 0'); return }

    savingRef.current = true
    setSaving(true)
    try {
      await cashOperationApi.create(shiftId, type, kopecks, note.trim() || undefined, source)
      const label = type === 'in' ? 'Внесення' : 'Видачу'
      toast.success(label + ' ' + formatMoney(kopecks) + ' записано')
      reset()
      onClose()
      onSaved?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Помилка')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={safeClose} title="Готівкова операція" size="sm">
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Тип операції */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={saving} onClick={() => { if (type !== 'in') { setType('in'); setSource('change_fund') } }}
            className={
              'flex flex-col items-center gap-2 py-4 rounded-xl border-2 transition-colors ' +
              (type === 'in'
                ? 'border-green-400 bg-green-50 text-green-700'
                : 'border-gray-200 text-gray-500 hover:border-gray-300')
            }
          >
            <ArrowDownCircle size={28} />
            <span className="text-sm font-semibold">Внесення</span>
            <span className="text-xs opacity-70">Додати готівку в касу</span>
          </button>

          <button
            type="button"
            disabled={saving} onClick={() => { if (type !== 'out') { setType('out'); setSource('cashbox') } }}
            className={
              'flex flex-col items-center gap-2 py-4 rounded-xl border-2 transition-colors ' +
              (type === 'out'
                ? 'border-red-400 bg-red-50 text-red-700'
                : 'border-gray-200 text-gray-500 hover:border-gray-300')
            }
          >
            <ArrowUpCircle size={28} />
            <span className="text-sm font-semibold">Видача</span>
            <span className="text-xs opacity-70">Забрати готівку з каси</span>
          </button>
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-gray-700">Звідки / для чого гроші</label>
          <select value={source} onChange={(e) => setSource(e.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm">
            {type === 'in' ? (
              <>
                <option value="change_fund">Розмін у касу</option>
                <option value="owner_funds">Власні кошти власника</option>
                <option value="cashbox">Повернення грошей у касу</option>
                <option value="other">Інше внесення</option>
              </>
            ) : (
              <>
                <option value="cashbox">Виручка з каси</option>
                <option value="owner_funds">Повернення власнику</option>
                <option value="other">Інша видача</option>
              </>
            )}
          </select>
          <p className="mt-1.5 text-xs text-gray-500">
            Це рух готівки, а не продаж. Він не додається до виручки чи зарплати менеджера.
          </p>
        </div>

        {/* Сума */}
        <Input
          label="Сума (грн) *"
          inputMode="decimal"
          error={amount && parseMoneyInput(amount) === null ? moneyFormatHint : undefined}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0.00"
          autoFocus
          required
        />

        {/* Примітка */}
        <Input
          label="Примітка"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Напр.: Власник взяв виручку"
        />

        <div className="flex gap-3 pt-1">
          <Button type="button" variant="secondary" onClick={safeClose} disabled={saving} className="flex-1">
            Скасувати
          </Button>
          <Button
            type="submit"
            loading={saving}
            className={
              'flex-1 ' +
              (type === 'out' ? 'bg-red-500 hover:bg-red-400 text-white' : '')
            }
          >
            {type === 'in' ? 'Внести' : 'Видати'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
