const methods = { cash: 'Готівка', card: 'Термінал', transfer: 'Переказ' }
export type DebtMethod = keyof typeof methods

type Props = { method: DebtMethod; onChange: (value: DebtMethod) => void; dark?: boolean; label?: string }

/** One set of supported methods for debt repayment from the customer's account, order and POS. */
export function DebtPaymentMethods({ method, onChange, dark = false, label = 'Спосіб погашення боргу' }: Props) {
  return <div role="group" aria-label={label}
    className={'grid grid-cols-3 gap-1 rounded-lg p-1 ' + (dark ? 'bg-[#111]' : 'bg-slate-100')}>
    {(Object.keys(methods) as DebtMethod[]).map(key =>
      <button type="button" key={key} aria-pressed={method === key} onClick={() => onChange(key)}
        className={'min-h-11 rounded-md text-sm font-medium md:min-h-9 ' + (method === key
          ? dark ? 'bg-yellow-400 text-black' : 'bg-white text-slate-950 shadow-sm'
          : dark ? 'text-gray-300 hover:bg-gray-700' : 'text-slate-600')}>
        {methods[key]}
      </button>)}
  </div>
}
