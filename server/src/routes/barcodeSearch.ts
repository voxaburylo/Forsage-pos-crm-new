import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { AppError } from '../middleware/errorHandler.js'
import { db } from '../db/supabase.js'
import { exactProduct } from '../services/exactProduct.js'

const router = Router()
router.use(requireAuth)

// GET /api/v1/search/barcode/:code — пошук за штрих-кодом (товар або клієнт)
router.get('/barcode/:code', async (req, res, next) => {
  try {
    const code = String(req.params.code).replace(/[\u0000-\u001f\u007f\s]/g, '').trim()
    if (!code) throw new AppError('VALIDATION_ERROR', 'Штрих-код обов\'язковий', 400)

    const productSelect = 'id, sku, name, retail_price, qty_on_hand, unit, barcode, additional_barcodes, storage_bin, is_service, requires_core_return, core_deposit_amount, brand:brands(name)'

    const product = await exactProduct(req.user!.tenant_id, productSelect, code, true)

    if (product) {
      const qtyOnHand = Number(product.qty_on_hand ?? 0)
      return res.json({
        data: {
          type: 'product',
          data: { ...product, qty_available: qtyOnHand },
        },
      })
    }

    // 4. Шукаємо клієнта
    const { data: customers, error: customerError } = await db
      .from('customers')
      .select('id, phone, full_name, card_barcode, debt_balance, bonus_balance, deposit_balance, loyalty_mode, vip_level, risk_profile, price_tier:price_tiers!left(id, name, discount_pct)')
      .is('deleted_at', null)
      .eq('card_barcode', code)
      .eq('tenant_id', req.user!.tenant_id)
      .limit(1)
    if (customerError) throw new AppError('DB_ERROR', customerError.message, 500)

    const customer = customers?.[0]
    if (customer) {
      return res.json({ data: { type: 'customer', data: customer } })
    }

    // 5. Не знайдено
    throw new AppError('NOT_FOUND', 'Нічого не знайдено за цим штрих-кодом', 404)
  } catch (err) { next(err) }
})

export default router
