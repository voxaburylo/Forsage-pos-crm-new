import { ArrowRight, Car, Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { Button } from '@/components/ui'
import { PageNumberInput } from '@/components/ui/PageNumberInput'
import { toast } from '@/components/ui/Toast'
import { formatDate, formatMoney } from '@/lib/utils'
import { orderApi } from './orderApi'
import { OrderListExtraCars } from './OrderListCars'
import { isDraftOrder } from './orderQueues'
import { orderEditPath } from './orderUx'
import { LoadingCards } from './OrderLoadingCards'
import { draftAge, draftConvertPath, draftSourceLabel } from './draftAge'
import { customerName } from './customerLabel'
import { OrderStatusTabs, type OrderStatusTab } from './OrderStatusTabs'
import { usePageTop } from './OrderListScope'
import { quickDraftList } from './quickDraft'
import { QuickDraftCard } from './QuickDraftCard'

/**
 * Чернетки замовлень (винесено з OrdersPage.tsx 28.11.2026, пакет 6 плану замовлень).
 * «Ліди» і «Чернетки» — одна черга: усе, що ще не оформлене. Чернетка товар не бронює (рішення 27.11.2026),
 * тож забута чернетка не заважає продажу; вік підсвічує тих, кому давно ніхто не дзвонив.
 */
export interface DraftOrderCard {
  id: string
  order_number?: number|null
  updated_at?:string
  lan_sync?:{state:string;message:string}
  status: string
  source?: string | null
  comment: string | null
  created_at: string
  total_amount: number
  customer: { phone: string; full_name: string | null } | null
  vehicle_info: { make?: string; model?: string; year?: number; vin?: string } | null
  items: Array<{ id: string; name: string; qty: number; is_draft_note?: boolean }>
}

interface DraftsGridProps {
  orders: DraftOrderCard[]
  loading: boolean
  onLoad: () => void
  offset: number
  onPrevPage: () => void
  onNextPage: () => void
  onPage: (page: number) => void
  hasMore: boolean
  writeTimeoutMs: number
  /** 30.11.2026: вкладки списку замовлень і над чернетками — інакше з «Чернеток» не повернутись у список. */
  statusTab: string
  onStatusTab: (tab: OrderStatusTab) => void
}

function draftCountLabel(count: number) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return 'чернетка'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'чернетки'
  return 'чернеток'
}

export function DraftsGrid({ orders, loading, onLoad, offset, onPrevPage, onNextPage, onPage, hasMore, writeTimeoutMs, statusTab, onStatusTab }: DraftsGridProps) {
  const { open } = useViewNavigation('/orders?tab=drafts')
  const drafts = orders.filter(isDraftOrder)
  const pageTop = usePageTop<HTMLDivElement>(offset, loading, 'drafts')

  async function handleDelete(orderId: string, clientName: string) {
    if (!confirm(`Видалити чернетку для "${clientName}"?`)) return
    try {
      await orderApi.delete(orderId, { silent: true, timeoutMs: writeTimeoutMs })
      toast.success('Чернетку видалено')
      onLoad()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Помилка видалення')
    }
  }

  return (
    <div ref={pageTop} className="flex-1 p-4 md:p-6 overflow-y-auto bg-gray-50/50">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Кнопка «Нове замовлення» — у шапці сторінки; тут її не повторюємо (було три однакові на порожньому екрані). */}
        <OrderStatusTabs value={statusTab} onChange={onStatusTab} />

        {loading && drafts.length === 0 ? (
          <LoadingCards />
        ) : drafts.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-100 p-12 text-center">
            <p className="text-gray-500 text-sm font-medium">Чернеток немає</p>
            <p className="text-gray-400 text-xs mt-1">Збережіть бланк кнопкою «Зберегти чернетку», якщо клієнт ще думає</p>
            <Button size="sm" icon={<Plus size={14} />} className="mt-4" onClick={() => open('/orders/new')}>
              Нове замовлення
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {drafts.map((d) => {
              const note=quickDraftList(d)
              if (note!==null) return <QuickDraftCard key={d.id} draft={d} lines={note}
                onOpen={()=>open('/orders/'+d.id+'/edit')}
                onEdit={()=>open('/quotes/'+d.id)}
                onDelete={()=>void handleDelete(d.id,d.customer?.full_name || '№'+(d.order_number ?? ''))}/>
              const isUrgent = d.comment?.toLowerCase().includes('терміново')
              const age = draftAge(d.created_at)
              return (
                <div key={d.id} className="bg-white rounded-2xl border border-gray-100 shadow-sm flex flex-col hover:shadow-md transition-shadow" data-draft-card>
                  <div className="p-5 flex-1 space-y-4">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex flex-wrap gap-1">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                          isUrgent ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600'
                        }`}>
                          {isUrgent ? 'Терміново' : 'Чернетка'}
                        </span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-700">{draftSourceLabel(d)}</span>
                      </div>
                      <span className="text-right text-xs text-gray-400 font-mono">
                        {formatDate(d.created_at)}
                        {age && <span className={`block font-sans ${age.stale ? 'font-semibold text-amber-600' : ''}`} data-draft-age>{age.label}</span>}
                      </span>
                    </div>

                    <div>
                      <h4 className="font-bold text-gray-900 leading-tight">
                        {d.customer ? customerName(d.customer) : 'Без клієнта'}
                      </h4>
                      {d.customer?.phone && (
                        <p className="text-xs text-gray-400 mt-0.5">{d.customer.phone}</p>
                      )}
                    </div>

                    {d.vehicle_info && (
                      <div className="bg-gray-50 border border-gray-100 rounded-xl px-3 py-2 flex items-center justify-between text-xs text-gray-600">
                        <div className="flex items-center gap-2">
                          <Car size={14} className="text-gray-400" />
                          <span>{d.vehicle_info.make} {d.vehicle_info.model} {d.vehicle_info.year ? `(${d.vehicle_info.year})` : ''}</span>
                        </div>
                        {d.vehicle_info.vin && (
                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(d.vehicle_info?.vin ?? '')
                              toast.success('VIN скопійовано')
                            }}
                            className="text-gray-400 hover:text-gray-600 transition-colors p-1 cursor-pointer"
                            title="Скопіювати VIN"
                          >
                            <Copy size={12} />
                          </button>
                        )}
                      </div>
                    )}
                    <OrderListExtraCars info={d.vehicle_info} items={d.items} className="px-1" />

                    {d.items && d.items.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Деталі</p>
                        <ul className="text-xs text-gray-600 space-y-1">
                          {d.items.slice(0, 3).map((item) => (
                            <li key={item.id} className="flex justify-between gap-2">
                              <span className="truncate">{item.name}</span>
                              <span className="text-gray-400 shrink-0">x{item.qty}</span>
                            </li>
                          ))}
                          {d.items.length > 3 && (
                            <li className="text-[10px] text-gray-400 italic">ще {d.items.length - 3} позицій...</li>
                          )}
                        </ul>
                      </div>
                    )}

                    <div className="flex items-center justify-between border-t border-gray-100 pt-3 text-xs">
                      <span className="text-gray-400">
                        {d.items?.length ?? 0} {(d.items?.length ?? 0) === 1 ? 'позиція' : 'позицій'}
                      </span>
                      <span className="font-bold text-gray-900">{formatMoney(d.total_amount)}</span>
                    </div>
                  </div>

                  <div className="border-t border-gray-100 px-5 py-3.5 bg-gray-50/30 rounded-b-2xl flex items-center justify-between gap-2">
                    <div className="flex gap-1">
                      <Button variant="secondary" size="sm" onClick={() => open(orderEditPath(d))} icon={<Pencil size={12} />} title="Редагувати" />
                      <Button
                        variant="secondary"
                        size="sm"
                        className="text-red-600 hover:text-red-700"
                        onClick={() => handleDelete(d.id, d.customer?.full_name ?? 'Без клієнта')}
                        icon={<Trash2 size={12} />}
                        title="Видалити"
                      />
                    </div>
                    <Button
                      size="sm"
                      onClick={() => open(draftConvertPath(d))}
                      icon={<ArrowRight size={12} />}
                      className="!bg-green-500 hover:!bg-green-600 text-white font-semibold text-xs py-1.5 px-3"
                    >
                      Оформити замовлення
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {(offset > 0 || hasMore) && (
        <div className="flex items-center justify-between px-5 py-4 bg-white border border-gray-100 rounded-2xl shadow-sm">
          <span className="text-xs text-gray-500">
            Показано {drafts.length} {draftCountLabel(drafts.length)}
          </span>
          <PageNumberInput page={offset / 50 + 1} disabled={loading} onPage={onPage} />
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" disabled={offset === 0} onClick={onPrevPage}>
              Попередня сторінка
            </Button>
            <Button variant="secondary" size="sm" disabled={!hasMore} onClick={onNextPage}>
              Наступна сторінка
            </Button>
          </div>
        </div>
        )}
      </div>
    </div>
  )
}
