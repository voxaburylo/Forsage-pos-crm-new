import { syncFunctionBody } from './helpers/syncSource.js'
import { describe, expect, it } from 'vitest'
import {
  SYNC_OPERATIONS,
  SYNC_SHOP_ROLES,
  SYNC_SUPERUSER_ROLES,
  isSyncOperationAllowed,
  operationsCreating,
  type SyncEntity,
} from '../sync/operationsCatalog.js'

/**
 * Двічі за два тижні магазин втратив дані через одну й ту саму помилку: ролі
 * дозволили створювати сутність, але не дозволили надіслати довідник, на який
 * та посилається. Спершу бренд (02.09.2026, не долетіли 341 товар і 21
 * накладна), потім постачальник (05.09.2026, вмерли 2 накладні і 22 операції
 * за ними). Обидва рази це помічали через тижні — по скарзі «кількості немає».
 *
 * Ці тести роблять третій раз неможливим.
 */
describe('каталог операцій синхронізації', () => {
  it('роль, якій дозволено операцію, може надіслати й усе, на що та посилається', () => {
    const gaps: string[] = []

    for (const [operationType, spec] of Object.entries(SYNC_OPERATIONS)) {
      for (const entity of spec.references ?? []) {
        const creators = operationsCreating(entity as SyncEntity)
        expect(creators.length, `нікому не дозволено створювати «${entity}»`).toBeGreaterThan(0)

        for (const role of SYNC_SHOP_ROLES) {
          if (!isSyncOperationAllowed(role, operationType)) continue
          const canCreate = creators.some((creator) => isSyncOperationAllowed(role, creator))
          if (!canCreate) {
            gaps.push(`${role}: може «${operationType}», але не може створити «${entity}» (${creators.join(' / ')})`)
          }
        }
      }
    }

    expect(gaps, 'ланцюжок обірветься на зовнішньому ключі — саме так зникали товари й накладні').toEqual([])
  })

  it('кожна операція, яку сервер уміє застосувати, описана в каталозі', () => {
    // Inspect the public dispatcher, not comparisons inside receipt validation.
    // Internal history checkpoints are not commands that clients can submit.
    const dispatcher = syncFunctionBody('applyLocalOperation')
    const handled = new Set(
      [...dispatcher.matchAll(/operation\.operation_type === '([a-z_.]+)'/g)].map((match) => match[1]),
    )
    expect(handled.size).toBe(Object.keys(SYNC_OPERATIONS).length)

    const undocumented = [...handled].filter((type) => !(type in SYNC_OPERATIONS)).sort()
    // Незадекларована операція мовчки дістається лише власнику: касир отримає
    // «Недостатньо прав», черга стане, і шукати причину доведеться в логах.
    expect(undocumented, 'додали обробник, але забули описати права в каталозі').toEqual([])
  })

  it('внутрішнє підтвердження злиття не є зовнішньою командою', () => {
    const internal = 'supplier_invoice.supplier_merged'
    expect(SYNC_OPERATIONS).not.toHaveProperty(internal)
    const dispatcher = syncFunctionBody('applyLocalOperation')
    expect(dispatcher).not.toContain(internal)
    expect(dispatcher).toContain("throw new AppError('SYNC_UNSUPPORTED_OPERATION'")
    for (const role of SYNC_SHOP_ROLES.filter(role => !SYNC_SUPERUSER_ROLES.includes(role)))
      expect(isSyncOperationAllowed(role, internal)).toBe(false)
  })

  it('власник і адміністратор можуть усе, решта — лише описане', () => {
    for (const role of ['owner', 'admin']) {
      expect(isSyncOperationAllowed(role, 'sale.completed')).toBe(true)
      expect(isSyncOperationAllowed(role, 'operation.that.does.not.exist')).toBe(true)
    }
    for (const role of ['manager', 'cashier', 'storekeeper', 'tire_worker', 'sto_viewer']) {
      expect(isSyncOperationAllowed(role, 'operation.that.does.not.exist')).toBe(false)
      // Адміністративна зміна не проходить під звичайною зміною — і це єдине,
      // що перевірка на виході черги тепер стереже.
      expect(isSyncOperationAllowed(role, 'staff_user.created')).toBe(false)
      expect(isSyncOperationAllowed(role, 'settings.updated')).toBe(false)
    }
    // 03.12.2026: обʼєднання дублів — робота магазину (касир, менеджер), а не адміністрування.
    for (const role of ['manager', 'cashier']) expect(isSyncOperationAllowed(role, 'product.catalog_cleanup')).toBe(true)
    // А шинники й спостерігачі не надсилають нічого взагалі.
    for (const role of ['tire_worker', 'sto_viewer']) {
      expect(isSyncOperationAllowed(role, 'sale.completed')).toBe(false)
      expect(isSyncOperationAllowed(role, 'product.upsert')).toBe(false)
    }
  })

  // 22.11.2026: п'ять комісій касира цілий день не доходили до сервера — правило вимагало власника,
  // а комісію каса нараховує сама під час продажу, і черга йде під сесією того, хто на зміні.
  it('автоматична комісія з чека — робота магазину; ручна зарплата — лише власник', () => {
    for (const role of ['manager', 'cashier', 'storekeeper']) {
      for (const source of ['commission', 'commission_reversal'])
        expect(isSyncOperationAllowed(role, 'salary_payment.created', { source }), `${role}: ${source}`).toBe(true)
      for (const source of ['manual', 'daily_rate', 'daily_payout', undefined, null, 'COMMISSION', ''])
        expect(isSyncOperationAllowed(role, 'salary_payment.created', { source }), `${role}: ${String(source)}`).toBe(false)
      expect(isSyncOperationAllowed(role, 'salary_payment.created')).toBe(false)
      expect(isSyncOperationAllowed(role, 'salary_payment.created', null)).toBe(false)
      // Зміст запису не відкриває інших адміністративних операцій.
      expect(isSyncOperationAllowed(role, 'salary_payment.deleted', { source: 'commission' })).toBe(false)
      expect(isSyncOperationAllowed(role, 'staff_user.created', { source: 'commission' })).toBe(false)
      expect(isSyncOperationAllowed(role, 'operation.that.does.not.exist', { source: 'commission' })).toBe(false)
    }
    for (const role of ['tire_worker', 'sto_viewer', 'unknown'])
      expect(isSyncOperationAllowed(role, 'salary_payment.created', { source: 'commission' })).toBe(false)
    // Прийом черги перевіряє право вже зі змістом операції, інакше виняток не спрацює.
    expect(syncFunctionBody('pushLocalOperations')).toContain('assertSyncOperationAllowed(params.role, operation.operation_type, operation.payload)')
  })

  it('те, що народжує сутність, не залежить від ролі — інакше довідник нікому не створити', () => {
    const entities: SyncEntity[] = [
      'brand', 'category', 'supplier', 'product', 'customer',
      'invoice', 'sale', 'order', 'inventory_session', 'shift',
    ]
    for (const entity of entities) {
      expect(operationsCreating(entity), `сутність «${entity}» ніхто не створює`).not.toEqual([])
    }
  })
})
