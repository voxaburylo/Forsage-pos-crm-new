/**
 * 07.12.2026, рішення власника «Дозволити кількох»: хто може працювати з інших ПК — галочками, кілька працівників
 * (менеджер на одному ПК, касир на іншому). Раніше — один менеджер у випадному списку. Шиномонтажник з інших ПК не працює
 * (так перевіряє головний ПК), тому його в переліку немає. Власник входить з будь-якого підключеного ПК і без галочки.
 *
 * 07.12.2026 (пізніше, власник: «я хочу установить, ввести пароль сотрудника и работать»): типово — «Усі працівники»;
 * галочки зʼявляються, лише коли власник хоче обмежити.
 */
export interface LanStaffRow { id: string; full_name: string; role: string }
export type LanStaffAccess = 'all' | 'list'

const ROLE_LABELS: Record<string, string> = { owner: 'власник', admin: 'адміністратор', manager: 'менеджер', cashier: 'касир', storekeeper: 'комірник' }

export function lanStaffCandidates(rows: Array<LanStaffRow & { is_active?: boolean }>): LanStaffRow[] {
  return rows.filter(row => row.is_active !== false && row.role !== 'tire_worker')
}

export function toggleAllowed(current: string[], id: string): string[] {
  return current.includes(id) ? current.filter(value => value !== id) : [...current, id]
}

export function LanAllowedStaff({ staff, value, onChange, access, onAccessChange }: {
  staff: LanStaffRow[]; value: string[]; onChange: (next: string[]) => void
  access: LanStaffAccess; onAccessChange: (next: LanStaffAccess) => void
}) {
  return (
    <fieldset className="block" data-lan-allowed-staff>
      <legend className="mb-1 block text-xs font-semibold text-gray-600">Хто працюватиме з інших компʼютерів</legend>
      <label className="mb-1 flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm font-medium" data-lan-all-staff>
        <input type="checkbox" checked={access === 'all'} onChange={event => onAccessChange(event.target.checked ? 'all' : 'list')} />
        Усі працівники
      </label>
      {access === 'list' && (staff.length === 0
        ? <p className="text-xs text-gray-500">Працівників не знайдено.</p>
        : <div className="grid gap-1 sm:grid-cols-2">
          {staff.map(user => (
            <label key={user.id} className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm">
              <input type="checkbox" checked={value.includes(user.id)} onChange={() => onChange(toggleAllowed(value, user.id))} />
              <span className="min-w-0 truncate">{user.full_name}</span>
              <span className="ml-auto shrink-0 text-[11px] text-gray-500">{ROLE_LABELS[user.role] ?? user.role}</span>
            </label>
          ))}
        </div>)}
      <p className="mt-1 text-[11px] text-emerald-800">Новий ПК підключається сам: працівник вводить на ньому свій пароль (той самий, що й на касі) — і одразу працює. Код і інтернет не потрібні.</p>
    </fieldset>
  )
}
