import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canReadProductHistory, PRODUCT_HISTORY_ROLES } from './productHistoryAccess'
import { productApi } from './productApi'

const state = vi.hoisted(() => ({ role: 'cashier' as string | undefined, get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: { get: state.get } }))
vi.mock('@/lib/desktopBridge', () => ({ desktopBridge: () => null, desktopProductToProduct: (value: unknown) => value }))
vi.mock('@/stores/authStore', () => ({
  useAuthStore: { getState: () => ({ offlineMode: false, session: { user: { app_metadata: { role: state.role } } } }) },
}))

// 03.12.2026: касир Олексій бачив «Недостатньо прав доступу» в картці товару, хоча назва зберігалась («Товар оновлено»).
describe('product history is asked only by roles the server gives it to', () => {
  beforeEach(() => { state.get.mockReset(); state.get.mockResolvedValue({ data: [{ type: 'sale' }] }) })

  it('the cashier and the manager do not ask the server — no false «not enough rights»', async () => {
    for (const role of ['cashier', 'manager', 'storekeeper', 'sto_viewer', undefined]) {
      state.role = role
      expect(await productApi.getHistory('p')).toEqual({ data: [] })
    }
    expect(state.get).not.toHaveBeenCalled()
  })

  it('the owner and the admin still get the history', async () => {
    for (const role of ['owner', 'admin']) {
      state.role = role
      expect(await productApi.getHistory('p')).toEqual({ data: [{ type: 'sale' }] })
    }
    expect(state.get).toHaveBeenCalledTimes(2)
    expect(state.get).toHaveBeenCalledWith('/api/v1/products/p/history')
    expect(canReadProductHistory('admin')).toBe(true)
    expect(canReadProductHistory('cashier')).toBe(false)
    expect(canReadProductHistory(null)).toBe(false)
  })

  it('the roles match the server route (change them together)', () => {
    const routes = readFileSync(resolve(__dirname, '../../../../../server/src/routes/products.ts'), 'utf8')
    const line = routes.split('\n').find(text => text.includes("router.get('/:id/history'"))
    expect(line).toBeTruthy()
    const roles = [...line!.matchAll(/'(owner|admin|manager|cashier|storekeeper|sto_viewer|tire_worker)'/g)].map(match => match[1])
    expect(roles).toEqual([...PRODUCT_HISTORY_ROLES])
  })
})
