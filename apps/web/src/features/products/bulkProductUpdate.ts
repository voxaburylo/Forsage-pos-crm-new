import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { durableLocalRequest } from '@/lib/durableLocalRequest'
import { writesToMainPc } from '@/lib/mainPcData'
import { useAuthStore } from '@/stores/authStore'

/**
 * Масова зміна карток (винесено з BulkEditModal.tsx 03.12.2026, щоб нею користувалась і «Категорії з файлу»).
 * На касі й у вебі через головний ПК — пакет 'bulk' у базі каси (одна операція з номером, повтор не задвоює);
 * без головного ПК — сервер. Пакет 'bulk' змінює лише передані поля: залишок і ціни не чіпає, якщо їх не передали.
 */
async function updateLocalProducts(productIds: string[], updates: Record<string, unknown>): Promise<void> {
  const apply = desktopBridge()?.catalog.applyBatch
  if (!apply) throw new Error('Для безпечної масової зміни запустіть оновлену програму')
  const payload = { productIds: [...productIds].sort(), updates }
  await durableLocalRequest('catalog-bulk:' + useAuthStore.getState().session?.user.id, payload,
    operation_id => apply({ operation_id, kind: 'bulk', payload }))
}

export async function bulkUpdateProducts(productIds: string[], updates: Record<string, unknown>): Promise<void> {
  // 22.11.2026: у вебі, відкритому через головний ПК, масова зміна теж іде в базу каси (а не на сервер, який її відхиляє).
  if (writesToMainPc()) await updateLocalProducts(productIds, updates)
  else await api.post('/api/v1/products/bulk-update', { product_ids: productIds, updates })
}
