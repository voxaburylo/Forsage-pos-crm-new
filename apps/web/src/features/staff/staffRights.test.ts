import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { roleRights, roleSwitches } from './staffRights'

// 24.11.2026: блок «Права» в картці працівника має казати правду — звіряємо його з меню програми.
describe('rights block in the staff card', () => {
  const sidebar = readFileSync(new URL('../../components/Sidebar.tsx', import.meta.url), 'utf8')
  // 05.12.2026: частина пунктів меню стала вкладками розділів (SubNavTabs) — шукаємо і там.
  const tabs = readFileSync(new URL('../../components/SubNavTabs.tsx', import.meta.url), 'utf8')
  const menuRoles = (label: string) => `${sidebar}\n${tabs}`.split('\n').find(line => line.includes(`label: '${label}'`)) ?? ''

  it('every role with a login has a description, and the tire worker is told there is no login', () => {
    for (const role of ['owner', 'admin', 'manager', 'cashier', 'storekeeper', 'sto_viewer']) expect(roleRights(role).can.length).toBeGreaterThan(0)
    expect(roleRights('tire_worker')).toEqual({ can: [], cannot: ['Входу в програму немає — лише виконавець робіт шиномонтажу'] })
    expect(roleRights('unknown')).toEqual({ can: [], cannot: [] })
  })

  it('matches the menu: orders open for the manager and (by a switch on by default) the cashier; staff and settings only for the owner', () => {
    expect(menuRoles('Замовлення')).toContain("'manager'")
    // 03.12.2026: касиру «Замовлення» відкриває перемикач «Оформлює замовлення», увімкнений, доки власник не вимкне.
    expect(menuRoles('Замовлення')).toContain("right: 'orders'")
    expect(roleRights('cashier').can.join(' ')).toContain('Замовлення')
    for (const label of ['Постачальники', 'Дублі товарів', 'Збірка замовлень']) expect(menuRoles(label), label).toContain("'cashier'")
    expect(roleRights('cashier').cannot.join(' ')).toContain('Видалення карток')
    expect(roleRights('manager').can.join(' ')).toContain('замовлення')
    for (const label of ['Працівники', 'Налаштування']) expect(menuRoles(label)).toContain("['owner','admin']")
    expect(menuRoles('Видати зарплату')).toContain("'cashier'")
    expect(menuRoles('Поступлення товарів')).toContain("'cashier'")
    expect(menuRoles('Аналітика')).not.toContain("'storekeeper'")
  })

  it('shows the owner switches by role', () => {
    expect(roleSwitches('cashier')).toEqual(['orders', 'purchase_prices', 'reports', 'writeoffs', 'web'])
    expect(roleSwitches('manager')).toEqual(['sale', 'deposit', 'purchase_prices', 'writeoffs', 'inventory_complete', 'receiving'])
    expect(roleSwitches('storekeeper')).toEqual(['orders'])
    expect(roleSwitches('owner')).toEqual([])
    expect(roleSwitches('tire_worker')).toEqual([])
  })
})
