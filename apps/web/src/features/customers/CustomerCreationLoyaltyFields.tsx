import { useId } from 'react'
import { Input } from '@/components/ui'
import { canManageCustomerDiscount, canManageCustomerFinancials } from './customerEditPermissions'
import type { CustomerLoyaltyMode } from './customerCreateModel'

interface Props {
  role?: string | null
  mode: CustomerLoyaltyMode
  discount: string
  tierId: string
  tiers: { id: string; name: string; discount_pct: number }[]
  onModeChange: (mode: CustomerLoyaltyMode) => void
  onDiscountChange: (value: string) => void
  onTierChange: (value: string) => void
}

export function CustomerCreationLoyaltyFields({ role, mode, discount, tierId, tiers, onModeChange, onDiscountChange, onTierChange }: Props) {
  const id = useId()
  const canManageFinancials = canManageCustomerFinancials(role)
  const effectiveMode = canManageFinancials ? mode : 'discount'
  const tier = canManageFinancials ? tiers.find((item) => item.id === tierId) : undefined
  const groupPricing = effectiveMode === 'discount' && !!tier
  const personal = Number(discount.trim().replace(',', '.'))
  const validRate = Number.isFinite(personal) && personal >= 0 && personal <= 100
  return <div className="space-y-3">
    <div className="cc-pair">
      {canManageFinancials && <div>
        <label htmlFor={`${id}-mode`} className="mb-1 block text-sm font-medium text-gray-700">Процент працює як</label>
        <select id={`${id}-mode`} value={effectiveMode} onChange={(e) => onModeChange(e.target.value as CustomerLoyaltyMode)} className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm">
          <option value="discount">Знижка в касі</option>
          <option value="cashback">Накопичення бонусів</option>
        </select>
      </div>}
      <Input id={`${id}-percentage`} label={effectiveMode === 'cashback' ? 'Накопичення (%)' : 'Персональна знижка (%)'} disabled={!canManageCustomerDiscount(role) || (groupPricing && validRate)} type="text" inputMode="decimal" value={discount} onChange={(e) => onDiscountChange(e.target.value)} />
    </div>
    {canManageFinancials && effectiveMode !== 'cashback' && tiers.length > 0 && <div>
      <label htmlFor={`${id}-tier`} className="mb-1 block text-sm font-medium text-gray-700">Ціновий рівень</label>
      <select id={`${id}-tier`} value={tierId} onChange={(e) => onTierChange(e.target.value)} className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm">
        <option value="">Персональна знижка з картки</option>
        {tiers.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.discount_pct}%)</option>)}
      </select>
    </div>}
    <div role="status" className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800">
      {!validRate ? <strong className="text-red-800">Введіть відсоток від 0 до 100.</strong>
        : effectiveMode === 'cashback'
          ? <><strong>Бонуси {personal}%.</strong> Ціна в чеку не зменшується. Бонуси нараховуються за особистим відсотком клієнта.</>
          : tier
            ? <><strong data-active-discount>{`Знижка в чеку за групою «${tier.name}» — ${tier.discount_pct}%`}</strong>
              <p>Для персональної знижки виберіть її у списку вище.</p></>
            : <strong data-active-discount>{personal ? `Персональна знижка в чеку — ${personal}%` : 'Чек без знижки від картки'}</strong>}
    </div>
    {!canManageFinancials && <p className="text-xs text-gray-500">Режим накопичення, ціновий рівень і бонусний баланс змінює власник, адміністратор або менеджер. Персональна знижка картки не надає права на ручну знижку в чеку.</p>}
  </div>
}
