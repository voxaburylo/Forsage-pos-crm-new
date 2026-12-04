import { Router, type NextFunction, type Request, type Response } from 'express'
import { AppError } from '../middleware/errorHandler.js'
import { lanRelayRequestSchema, lanRelayTenant, readLanRelay, relayToTill } from '../services/lanRelayService.js'

/**
 * 04.12.2026: ПК менеджера через інтернет (див. lanRelayService). Входу працівника на сервері тут немає й не потрібно:
 * сервер упізнає лише, якому магазину передати запечатаний пакет (заголовок X-Forsage-Relay — номер передачі),
 * а працівника, його пароль і права перевіряє головний ПК, розпечатавши пакет своїм кодом підключення.
 */
export const lanRelayRouter = Router()

interface RelayRequest extends Request { relayTenant?: string }

async function requireRelay(req: RelayRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const tenant = await lanRelayTenant(String(req.get('x-forsage-relay') ?? ''))
    // Одна відповідь і для «такого номера немає», і для «головний ПК ще на старій збірці»: чужому не видно різниці.
    if (!tenant) throw new AppError('LAN_RELAY_UNKNOWN', 'Головний ПК не приймає цей компʼютер через інтернет', 404)
    req.relayTenant = tenant
    next()
  } catch (err) { next(err) }
}

lanRelayRouter.post('/', requireRelay, async (req: RelayRequest, res, next) => {
  try {
    const parsed = lanRelayRequestSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Некоректний запит передачі', 422)
    res.setHeader('Cache-Control', 'no-store')
    try {
      res.json({ data: await relayToTill(req.relayTenant!, parsed.data) })
    } catch (err) {
      // Головний ПК запит забрав і ще виконує: ПК менеджера дочекається відповіді за цим номером, удруге не надсилає.
      if (err instanceof AppError && err.code === 'TILL_PENDING') {
        res.status(202).json({ pending: { id: (err.details as { request_id: string }).request_id } })
        return
      }
      throw err
    }
  } catch (err) { next(err) }
})

lanRelayRouter.get('/:id', requireRelay, async (req: RelayRequest, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ data: await readLanRelay(req.relayTenant!, String(req.params.id)) })
  } catch (err) { next(err) }
})
