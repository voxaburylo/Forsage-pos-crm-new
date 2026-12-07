import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { lanOwnerPairInput, lanPairInput } from '@/lib/lanFirstRun'
import { lanStaffCandidates, toggleAllowed } from '../settings/LanAllowedStaff'

// 07.12.2026, рішення власника: новий ПК — логіном власника в локальній мережі (без коду й інтернету);
// з інших ПК можуть працювати кілька відмічених працівників.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('new PC pairs by the owner login', () => {
  it('the owner way sends phone and password, never a code; the code way is unchanged', () => {
    expect(lanOwnerPairInput(' 192.168.0.5 ', ' 0670000001 ', 'pass s', '')).toEqual({ hubAddress: '192.168.0.5', ownerPhone: '0670000001', ownerPassword: 'pass s' })
    expect(lanOwnerPairInput('192.168.0.5', '067', 'p', '3210')).toMatchObject({ port: 3210 })
    // Номер не обовʼязковий: працівника визначає пароль.
    expect(lanOwnerPairInput('192.168.0.5', ' ', 'p', '')).toEqual({ hubAddress: '192.168.0.5', ownerPassword: 'p' })
    expect(() => lanOwnerPairInput('192.168.0.5', '067', '', '')).toThrow('пароль')
    expect(() => lanOwnerPairInput('', '067', 'p', '')).toThrow('адресу')
    expect(lanPairInput('192.168.0.5', ' abc ', '')).toEqual({ hubAddress: '192.168.0.5', accessKey: 'abc' })
  })

  it('the first-run screen asks for the owner login by default; the code is a fallback; the password is cleared after a try', () => {
    const screen = read('./LanFirstRun.tsx')
    expect(screen).toContain('const [useCode, setUseCode] = useState(false)')
    expect(screen).toContain('data-lan-owner-pair')
    expect(screen).toContain("'Ввести код підключення замість пароля'")
    // Підключено паролем — той самий пароль одразу входить у програму.
    expect(screen).toContain('await loginAfterPairing(credentials.phone, credentials.password)')
    expect(read('./lanAutoLogin.ts')).toContain('signInByPassword(password)')
    expect(screen).toContain("setCode(''); setOwnerPassword('')")
  })
})

describe('several employees may work from other PCs', () => {
  it('everyone active except the tyre fitter can be ticked; ticking toggles', () => {
    const rows = [{ id: 'm', full_name: 'Менеджер', role: 'manager' }, { id: 'c', full_name: 'Касир', role: 'cashier' },
      { id: 't', full_name: 'Шиномонтаж', role: 'tire_worker' }, { id: 'x', full_name: 'Звільнений', role: 'cashier', is_active: false }]
    expect(lanStaffCandidates(rows).map(row => row.id)).toEqual(['m', 'c'])
    expect(toggleAllowed(['m'], 'c')).toEqual(['m', 'c'])
    expect(toggleAllowed(['m', 'c'], 'm')).toEqual(['c'])
  })

  it('the settings card saves the whole list', () => {
    const card = read('../settings/LanSettingsCard.tsx')
    expect(card).toContain('lan!.update({ mode, port, hubAddress, accessKey, allowedUserIds, staffAccess })')
    expect(card).toContain('<LanAllowedStaff staff={staff} value={allowedUserIds} onChange={setAllowedUserIds} access={staffAccess} onAccessChange={setStaffAccess} />')
    expect(card).not.toContain('Оберіть менеджера')
    // Типово — усі працівники; галочки лише коли власник обмежує.
    expect(card).toContain("useState<LanStaffAccess>('all')")
    expect(read('../settings/LanAllowedStaff.tsx')).toContain("{access === 'list' && (")
  })
})
