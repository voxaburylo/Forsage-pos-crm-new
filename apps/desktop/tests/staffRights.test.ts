import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'
import { allStaffRights, effectiveStaffRights, setStaffRight, WRITEOFF_CREATE_CHANNELS } from '../src/security/staffRights'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'

// 24.11.2026 (рішення власника): права працівника — перемикачами в його картці; зберігає головний ПК.
describe('staff rights switched on by the owner', () => {
  let root: string
  let db: LocalDatabase
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-staff-rights-'))
    db = new LocalDatabase(root)
    const now = new Date().toISOString()
    const insert = db.prepare('INSERT INTO staff_users(id,tenant_id,full_name,role,phone,is_active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)')
    insert.run('owner-1', DEFAULT_TENANT_ID, 'Власник', 'owner', '+380000000000', now, now)
    insert.run('manager-1', DEFAULT_TENANT_ID, 'Менеджер', 'manager', '+380000000001', now, now)
    insert.run('cashier-1', DEFAULT_TENANT_ID, 'Касир', 'cashier', '+380000000002', now, now)
    insert.run('cashier-2', DEFAULT_TENANT_ID, 'Другий касир', 'cashier', '+380000000003', now, now)
    insert.run('store-1', DEFAULT_TENANT_ID, 'Комірник', 'storekeeper', '+380000000004', now, now)
    insert.run('tire-1', DEFAULT_TENANT_ID, 'Шиномонтажник', 'tire_worker', '+380000000005', now, now)
  })
  afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }) })

  // 03.12.2026 (власник: «у касирів щоб були всі права — вони оприбутковують товар, роблять ревізію; і менеджери цю роботу
  // роблять»): касиру й менеджеру всі перемикачі ввімкнені, доки власник сам не вимкне.
  const ALL = { orders: true, purchase_prices: true, reports: true, writeoffs: true, inventory_complete: true, receiving: true }
  it('without switches the owner, the cashier and the manager have every right; the rest keep their role', () => {
    expect(effectiveStaffRights(db, 'owner-1', 'owner')).toEqual(ALL)
    expect(effectiveStaffRights(db, 'manager-1', 'manager')).toEqual(ALL)
    expect(effectiveStaffRights(db, 'cashier-1', 'cashier')).toEqual(ALL)
    expect(effectiveStaffRights(db, 'store-1', 'storekeeper')).toEqual({ orders: false, purchase_prices: true, reports: false, writeoffs: true, inventory_complete: true, receiving: true })
    expect(effectiveStaffRights(db, 'tire-1', 'tire_worker')).toEqual({ orders: false, purchase_prices: false, reports: false, writeoffs: false, inventory_complete: false, receiving: false })
  })

  it('the owner switches a right off for this employee only; it survives a reread and can be switched back on', () => {
    expect(setStaffRight(db, 'cashier-1', 'orders', false)).toEqual({ ...ALL, orders: false })
    expect(setStaffRight(db, 'cashier-1', 'reports', false)).toEqual({ ...ALL, orders: false, reports: false })
    expect(effectiveStaffRights(db, 'cashier-2', 'cashier').orders).toBe(true)
    expect(allStaffRights(db)['cashier-1']).toEqual({ ...ALL, orders: false, reports: false })
    expect(setStaffRight(db, 'manager-1', 'purchase_prices', false).purchase_prices).toBe(false)
    expect(allStaffRights(db)['manager-1'].purchase_prices).toBe(false)
    expect(setStaffRight(db, 'cashier-1', 'orders', true)).toEqual({ ...ALL, reports: false })
    expect(setStaffRight(db, 'cashier-1', 'reports', true)).toEqual(ALL)
  })

  it('a right switched on before 03.12 stays on; a switch never opens anything to a role it does not fit', () => {
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO app_meta(key,value_json,updated_at) VALUES('staff-rights:v1',?,?)`).run('{"users":{"cashier-1":{"orders":true,"reports":true}}}', now)
    expect(effectiveStaffRights(db, 'cashier-1', 'cashier')).toEqual(ALL)
    expect(effectiveStaffRights(db, 'store-1', 'storekeeper').orders).toBe(false)
  })

  it('a stored switch stops working when the role no longer allows it', () => {
    setStaffRight(db, 'cashier-1', 'reports', true)
    // Працівника перевели в комірники: «Бачить звіти» для комірника не вмикається — право не діє.
    expect(effectiveStaffRights(db, 'cashier-1', 'storekeeper').reports).toBe(false)
    expect(effectiveStaffRights(db, 'cashier-1', 'tire_worker')).toEqual({ orders: false, purchase_prices: false, reports: false, writeoffs: false, inventory_complete: false, receiving: false })
  })

  it('refuses a wrong employee, a wrong right, a role that already has it and a role it does not fit', () => {
    expect(() => setStaffRight(db, 'missing', 'orders', true)).toThrow('Працівника не знайдено')
    expect(() => setStaffRight(db, 'cashier-1', 'sell', true)).toThrow('Некоректне право')
    expect(() => setStaffRight(db, 'cashier-1', 'orders', 'yes')).toThrow('Некоректне значення')
    expect(() => setStaffRight(db, 'manager-1', 'orders', true)).toThrow('уже має за своєю роллю')
    expect(() => setStaffRight(db, 'tire-1', 'orders', true)).toThrow('не вмикається')
    expect(() => setStaffRight(db, 'store-1', 'reports', true)).toThrow('не вмикається')
    expect(() => setStaffRight(db, "x' OR 1=1", 'orders', true)).toThrow('Некоректний працівник')
  })

  // 26.11.2026, власник: «зробити доступ до списання в картці менеджера».
  it('write-off: the owner switches it on for a manager or a cashier (27.11.2026); the main PC refuses a write-off without it', () => {
    // 03.12.2026: увімкнено, доки власник не вимкне.
    expect(effectiveStaffRights(db, 'manager-1', 'manager').writeoffs).toBe(true)
    expect(setStaffRight(db, 'manager-1', 'writeoffs', false).writeoffs).toBe(false)
    expect(effectiveStaffRights(db, 'manager-1', 'manager').writeoffs).toBe(false)
    expect(setStaffRight(db, 'manager-1', 'writeoffs', true).writeoffs).toBe(true)
    expect(effectiveStaffRights(db, 'cashier-1', 'cashier').writeoffs).toBe(true)
    expect(() => setStaffRight(db, 'store-1', 'writeoffs', true)).toThrow('уже має за своєю роллю')
    expect(WRITEOFF_CREATE_CHANNELS.has('desktop:warehouse:create-writeoff')).toBe(true)
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    expect(main).toContain("if (WRITEOFF_CREATE_CHANNELS.has(channel) && localNetwork?.getStatus().mode !== 'client') {")
  })

  // 01.12.2026, власник: «у картці менеджера перемикачі: може завершувати ревізію, може проводити приходну накладну;
  // власник дає дозвіл один раз, і менеджер працює без підтвердження».
  it('revision and receiving switches of a manager: completion only when switched on; receiving on until the owner switches it off', async () => {
    const { rightRefusal, RIGHT_CHANNELS } = await import('../src/security/staffRights')
    const manager = () => effectiveStaffRights(db, 'manager-1', 'manager')
    // 03.12.2026: обидва ввімкнені, доки власник не вимкне.
    expect(manager()).toMatchObject({ inventory_complete: true, receiving: true })
    expect(rightRefusal('desktop:inventory:complete', 'manager', manager())).toBe('')
    expect(rightRefusal('desktop:supply:commit-receiving', 'manager', manager())).toBe('')
    // Власник вимкнув «Завершує ревізію» — відмова з підказкою; увімкнув знову — можна.
    expect(setStaffRight(db, 'manager-1', 'inventory_complete', false).inventory_complete).toBe(false)
    expect(rightRefusal('desktop:inventory:complete', 'manager', manager())).toContain('Завершує ревізію')
    expect(setStaffRight(db, 'manager-1', 'inventory_complete', true).inventory_complete).toBe(true)
    expect(rightRefusal('desktop:inventory:complete', 'manager', manager())).toBe('')
    // Власник вимкнув прихід — вимкнено й після перечитування; чернетку зберегти можна, провести — ні.
    expect(setStaffRight(db, 'manager-1', 'receiving', false).receiving).toBe(false)
    expect(allStaffRights(db)['manager-1'].receiving).toBe(false)
    for (const channel of ['desktop:supply:commit-receiving', 'desktop:supply:post-invoice']) expect(rightRefusal(channel, 'manager', manager())).toContain('Проводить прихід')
    expect(RIGHT_CHANNELS.has('desktop:supply:create-invoice')).toBe(false)
    expect(setStaffRight(db, 'manager-1', 'receiving', true).receiving).toBe(true)
    // Іншим ролям перемикачі не потрібні: касир і власник мають це за роллю, менеджерові інших не стосується.
    expect(rightRefusal('desktop:inventory:complete', 'cashier', effectiveStaffRights(db, 'cashier-1', 'cashier'))).toBe('')
    expect(() => setStaffRight(db, 'cashier-1', 'inventory_complete', true)).toThrow('уже має за своєю роллю')
    expect(() => setStaffRight(db, 'store-1', 'inventory_complete', true)).toThrow('уже має за своєю роллю')
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    expect(main).toContain("if (RIGHT_CHANNELS.has(channel) && localNetwork?.getStatus().mode !== 'client') {")
  })

  it('damaged stored data never grants anything beyond the defaults', () => {
    const now = new Date().toISOString()
    for (const value of ['not json', '{"users":[]}', '{"users":{"store-1":{"orders":"yes","reports":1}}}', '{"users":{"store-1":null}}']) {
      db.prepare(`INSERT INTO app_meta(key,value_json,updated_at) VALUES('staff-rights:v1',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json`).run(value, now)
      expect(effectiveStaffRights(db, 'store-1', 'storekeeper')).toEqual({ orders: false, purchase_prices: true, reports: false, writeoffs: true, inventory_complete: true, receiving: true })
      expect(effectiveStaffRights(db, 'cashier-1', 'cashier')).toEqual(ALL)
    }
  })

  it('only the owner changes rights; everyone signed in may read their own; the web reaches them through the main PC', () => {
    for (const channel of ['desktop:staff:rights', 'desktop:staff:set-right']) {
      for (const role of ['owner', 'admin']) expect(isDesktopChannelAllowed(channel, role)).toBe(true)
      for (const role of ['manager', 'cashier', 'storekeeper', 'sto_viewer', 'tire_worker']) expect(isDesktopChannelAllowed(channel, role)).toBe(false)
    }
    for (const role of ['owner', 'admin', 'manager', 'cashier', 'storekeeper', 'sto_viewer']) expect(isDesktopChannelAllowed('desktop:staff:my-rights', role)).toBe(true)
    for (const channel of ['desktop:staff:rights', 'desktop:staff:set-right', 'desktop:staff:my-rights']) expect(webRpcChannelAllowed(channel)).toBe(true)
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    // Свої права — лише того, хто увійшов: ідентифікатор не береться з аргументів.
    expect(main).toContain("handleDesktopIpc('desktop:staff:my-rights', () => {\n    const session = requireDesktopSession()")
    expect(main).toContain('...effectiveStaffRights(db, session.id, session.role), ...managerOrderAccess(db, session.id, session.role)')
  })
})

// 27.11.2026, слово власника: «у правах працівникам додай пункт "списати", щоб на потреби магазину могли списати з коментарем».
describe('write-off by switch: the cashier too, and always with a comment', () => {
  it('who needs the switch and the comment', async () => {
    const { writeoffRefusal } = await import('../src/security/staffRights')
    expect(writeoffRefusal('owner', true, {})).toBe('')
    expect(writeoffRefusal('storekeeper', true, { notes: '' })).toBe('')
    expect(writeoffRefusal('cashier', false, { notes: 'На миття підлоги s' })).toMatch(/вмикає власник/)
    expect(writeoffRefusal('cashier', true, { notes: '  ' })).toBe('Напишіть коментар: на що списано товар')
    expect(writeoffRefusal('cashier', true, { notes: 'На потреби магазину: ганчірки s' })).toBe('')
    expect(writeoffRefusal('manager', true, null)).toBe('Напишіть коментар: на що списано товар')
  })

  it('the till lets a cashier reach the write-off actions; the switch itself is checked in main.ts', () => {
    for (const channel of ['desktop:warehouse:create-writeoff', 'desktop:warehouse:list-writeoffs', 'desktop:warehouse:get-writeoff'])
      expect(isDesktopChannelAllowed(channel, 'cashier'), channel).toBe(true)
    // 03.12.2026 (власник: «у касирів щоб були всі права»): «Для потреб магазину» — і касиру; комірнику — ні.
    expect(isDesktopChannelAllowed('desktop:warehouse:create-consumption', 'cashier')).toBe(true)
    expect(isDesktopChannelAllowed('desktop:warehouse:create-consumption', 'storekeeper')).toBe(false)
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    expect(main).toContain('writeoffRefusal(session.role, effectiveStaffRights(requireLocalDatabase(), session.id, session.role).writeoffs, args[0])')
  })
})
