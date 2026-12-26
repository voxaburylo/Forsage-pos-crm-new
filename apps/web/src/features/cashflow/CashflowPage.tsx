import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, TrendingDown } from 'lucide-react'
import { ReadFailure } from '@/components/ui/ReadFailure'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { cashOperationApi } from '@/features/pos/cashOperationApi'
import { CashOperationModal } from '@/features/pos/CashOperationModal'
import { Layout } from '@/components/Layout'
import { Card, Button } from '@/components/ui'
import { formatMoney, formatDateTime } from '@/lib/utils'
import type { CashJournal, CashOperation, CashOperationType } from '@/types/cashOperation'
import { cashPurpose } from './cashPurpose'

/**
 * Внесення й видачі готівки. 26.12.2026 (огляд «Чеків та касових операцій», пп. 1, 2, 26–29): сюди входять і зарплата, і оплата
 * постачальнику з каси; замість «Балансу» — готівка, що справді є в касі; власник бачить операції всіх касирів за день.
 * Нову операцію записує те саме вікно, що й у касі.
 */
export default function CashflowPage() {
  const [journal, setJournal] = useState<CashJournal | null>(null)
  const [failed, setFailed] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [type, setType] = useState<CashOperationType>('in')
  const requests = useLatestRequest('cash-journal')

  async function load() {
    const current = requests.begin()
    setFailed(false)
    try {
      const data = await cashOperationApi.journal()
      if (current()) setJournal(data)
    } catch {
      if (current()) { setJournal(null); setFailed(true) }
    }
  }
  useEffect(() => { void load() }, [])

  if (!journal) return <Layout title="Каса та витрати">
    {failed ? <ReadFailure message="Не вдалося звірити касові операції та залишок. Оновіть дані перед внесенням або видачею." retry={load} />
      : <p role="status">Звіряємо касові операції…</p>}
  </Layout>

  const day = journal.scope === 'day'
  const inDrawer = journal.drawers.reduce((sum, drawer) => sum + drawer.amount, 0)
  const start = (next: CashOperationType) => { setType(next); setModalOpen(true) }
  const cards: Array<[string, string, string]> = [
    ['У касі зараз', journal.drawers.length ? formatMoney(inDrawer) : '—', 'border-blue-200 bg-blue-50 text-blue-800'],
    ['Внесено', formatMoney(journal.total_in), 'border-green-200 bg-green-50 text-green-800'],
    ['Видано', formatMoney(journal.total_out), 'border-red-200 bg-red-50 text-red-800'],
  ]
  return (
    <Layout title="Каса та витрати">
      <div className="max-w-4xl space-y-4">
        {!journal.shift_id && (
          <Card padding="sm" className="border-amber-200 bg-amber-50 text-sm text-amber-900">
            Щоб внести чи видати готівку, відкрийте свою зміну в розділі <Link to="/pos" className="font-semibold underline">«Каса»</Link>.
          </Card>
        )}
        <p className="text-sm text-gray-500">
          {day ? 'Операції всіх касирів за сьогодні.' : 'Операції вашої відкритої зміни.'} Продажі й повернення — у сусідніх вкладках.
        </p>
        <div className="grid grid-cols-3 gap-2 sm:gap-4" data-cash-cards>
          {cards.map(([label, value, color]) => (
            <Card key={label} padding="none" className={'min-w-0 px-2.5 py-2 sm:p-4 ' + color}>
              <p className="text-xs font-medium">{label}</p>
              <p className="text-sm font-bold [overflow-wrap:anywhere] sm:text-2xl">{value}</p>
            </Card>
          ))}
        </div>
        {day && journal.drawers.length > 0 && (
          <p className="text-sm text-gray-600" data-cash-drawers>
            Відкриті зміни: {journal.drawers.map(drawer => `${drawer.cashier_name ?? 'касир'} — ${formatMoney(drawer.amount)}`).join(' · ')}
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <Button icon={<Plus size={16} />} disabled={!journal.shift_id} onClick={() => start('in')}>Внесення готівки</Button>
          <Button icon={<TrendingDown size={16} />} variant="secondary" disabled={!journal.shift_id} onClick={() => start('out')}>Видача готівки</Button>
        </div>

        <Card padding="none">
          {journal.rows.length === 0 ? <p className="py-8 text-center text-sm text-gray-500">{day ? 'Сьогодні операцій ще не було' : 'У цій зміні операцій ще не було'}</p> : <>
            <table className="hidden w-full text-sm md:table">
              <thead className="bg-gray-50">
                <tr className="text-xs uppercase text-gray-500">
                  <th className="px-4 py-3 text-left">Дія</th>
                  <th className="px-4 py-3 text-left">Звідки / для чого</th>
                  {day && <th className="px-4 py-3 text-left">Касир</th>}
                  <th className="px-4 py-3 text-right">Сума</th>
                  <th className="px-4 py-3 text-left">Примітка</th>
                  <th className="px-4 py-3 text-right">Час</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {journal.rows.map(row => (
                  <tr key={row.id} className="hover:bg-gray-50">
                    <td className={'px-4 py-3 font-medium ' + tone(row)}>{row.type === 'in' ? 'Внесення' : 'Видача'}</td>
                    <td className="px-4 py-3 text-gray-700">{cashPurpose(row)}</td>
                    {day && <td className="px-4 py-3 text-gray-700">{row.cashier_name ?? '—'}</td>}
                    <td className={'whitespace-nowrap px-4 py-3 text-right font-semibold ' + tone(row)}>{signed(row)}</td>
                    <td className="px-4 py-3 text-xs text-gray-600">{row.note ?? '—'}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right text-xs text-gray-500">{formatDateTime(row.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="divide-y divide-gray-100 md:hidden">
              {journal.rows.map(row => (
                <div key={row.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={'text-sm font-semibold ' + tone(row)}>{row.type === 'in' ? 'Внесення' : 'Видача'}</p>
                      <p className="mt-0.5 text-xs text-gray-600">{[cashPurpose(row), day ? row.cashier_name : ''].filter(Boolean).join(' · ')}</p>
                    </div>
                    <p className={'shrink-0 font-bold ' + tone(row)}>{signed(row)}</p>
                  </div>
                  {row.note && <p className="mt-1.5 text-xs leading-5 text-gray-600">{row.note}</p>}
                  <p className="mt-1.5 text-xs text-gray-500">{formatDateTime(row.created_at)}</p>
                </div>
              ))}
            </div>
          </>}
        </Card>
      </div>
      <CashOperationModal open={modalOpen} shiftId={journal.shift_id ?? ''} initialType={type} onClose={() => setModalOpen(false)} onSaved={load} />
    </Layout>
  )
}

const tone = (row: CashOperation) => row.type === 'in' ? 'text-green-700' : 'text-red-700'
const signed = (row: CashOperation) => (row.type === 'in' ? '+' : '−') + formatMoney(row.amount)
