import { Router } from 'express'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { AppError } from '../middleware/errorHandler.js'
import {
  INVOICE_DRAFT_COMMAND, TILL_ROLES, WEB_COMMAND_ROLES, claimCommands, commandAllowedForRole, commandResultSchema, createCommand, createCommandSchema, finishCommand, listWaitingOrders, readCommand, tillStatus,
} from '../services/tillCommandService.js'
import { touchWebPresence } from '../services/tillLinkService.js'

/** Запис із вебу через касу: веб ставить команду, каса її забирає й виконує у своїй базі. */
export const tillCommandsRouter = Router()
tillCommandsRouter.use(requireAuth)

// 23.11.2026 (план B3): «чи на зв'язку головний ПК» питає й касир — йому власник може дозволити роботу через веб.
tillCommandsRouter.get('/status', requireRole(...WEB_COMMAND_ROLES, 'cashier'), async (req, res, next) => {
  try {
    // 22.11.2026: відкрита сторінка вебу — це й позначка «у вебі працюють», за якою каса питає сервер часто.
    // watch=0 — вкладка схована або людина давно нічого не натискала: касу даремно не тримаємо на частому опитуванні.
    res.json({ data: req.query.watch === '0' ? await tillStatus(req.user!.tenant_id) : await touchWebPresence(req.user!.tenant_id) })
  } catch (err) { next(err) }
})

// Замовлення з вебу, які ще чекають касу (оформлені, коли вона була не в мережі).
tillCommandsRouter.get('/waiting', requireRole(...WEB_COMMAND_ROLES), async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    // ?kind=invoice — накладні з телефона; без параметра — замовлення.
    res.json({ data: await listWaitingOrders(req.user!.tenant_id, req.query.kind === 'invoice' ? INVOICE_DRAFT_COMMAND : undefined) })
  } catch (err) { next(err) }
})

tillCommandsRouter.post('/', requireRole(...WEB_COMMAND_ROLES, 'cashier'), async (req, res, next) => {
  try {
    const parsed = createCommandSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Некоректна зміна. Оновіть сторінку й спробуйте ще раз.', 422)
    if (!commandAllowedForRole(parsed.data.command, req.user!.role)) throw new AppError('FORBIDDEN', req.user!.role === 'cashier'
      ? 'Касир із вебу надсилає на касу лише накладну з телефона'
      : 'Зміни каси з вебу закриває лише власник або адміністратор', 403)
    res.status(202).json({ data: await createCommand(req.user!.tenant_id, req.user!.id, parsed.data) })
  } catch (err) { next(err) }
})

// Каса: присутність + забрати свіжі команди. Ідентифікатор пристрою — з програми на касі.
tillCommandsRouter.post('/claim', requireRole(...TILL_ROLES), async (req, res, next) => {
  try { res.json({ data: await claimCommands(req.user!.tenant_id, String(req.body?.device_id ?? ''), req.body?.site_orders === true) }) } catch (err) { next(err) }
})

tillCommandsRouter.post('/:id/result', requireRole(...TILL_ROLES), async (req, res, next) => {
  try {
    const parsed = commandResultSchema.safeParse(req.body?.outcome)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Некоректна відповідь каси', 422)
    res.json({ data: await finishCommand(req.user!.tenant_id, String(req.body?.device_id ?? ''), String(req.params.id), parsed.data) })
  } catch (err) { next(err) }
})

tillCommandsRouter.get('/:operationId', requireRole(...WEB_COMMAND_ROLES, 'cashier'), async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ data: await readCommand(req.user!.tenant_id, String(req.params.operationId)) })
  } catch (err) { next(err) }
})
