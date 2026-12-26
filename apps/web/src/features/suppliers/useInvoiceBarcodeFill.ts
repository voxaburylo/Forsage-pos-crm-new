import { useRef, type MutableRefObject, type SetStateAction } from 'react'
import { productApi } from '@/features/products/productApi'
import { toast } from '@/components/ui/Toast'
import type { Product } from '@/types/product'
import { barcodePrice, barcodeRow, findBarcodeItem, ownCardFor, similarCard, withBarcodePrice, type BarcodeFound } from './invoiceBarcodeFill'
import { makeDraftItem, type LineItem } from './invoiceFormModel'
import { bindProductToRow } from './invoiceRowBinding'

interface Deps {
  itemsRef: MutableRefObject<LineItem[]>
  setItems: (update: SetStateAction<LineItem[]>) => void
  /** Додати нашу картку рядком (або +1 до наявного), курсора й пошуку не чіпаючи. */
  addCard: (product: Product) => void
  /** Скан опрацьовано: очистити пошук і чекати наступний. */
  done: () => void
  /** Кілька наших карток — показати список для вибору. */
  choose: (products: Product[]) => void
}

/** Наші картки для знайденого товару: привʼязані до нього або з тим самим номером і виробником. */
async function ownCards(found: Extract<BarcodeFound, { kind: 'one' }>): Promise<{ cards: Product[]; similar: Product | null }> {
  const linked = (await Promise.all(found.productIds.slice(0, 10).map(id => productApi.get(id).then(res => res.data as Product | null, () => null))))
    .filter((product): product is Product => product !== null)
  if (linked.length) return { cards: linked, similar: null }
  const products = (await productApi.search(found.article.number, 200)).data
  const card = ownCardFor(found.article, products)
  return card ? { cards: [card], similar: null } : { cards: [], similar: similarCard(found.article, products) }
}

const warnSimilar = (card: Product | null) => {
  if (card) toast.warning(`У нас є картка з таким самим номером: «${card.name}». Якщо це той самий товар, приберіть новий рядок і додайте її пошуком.`)
}

/** Заводський штрихкод у приході → рядок із назвою й ціною Автотехнікса (правила — invoiceBarcodeFill.ts). */
export function useInvoiceBarcodeFill({ itemsRef, setItems, addCard, done, choose }: Deps) {
  // Код, який зараз шукаємо → скільки разів його вже відсканували (друга така сама коробка, поки чекали відповідь).
  const pending = useRef(new Map<string, number>())

  const bump = (code: string): boolean => {
    const row = itemsRef.current.find(item => !item.product_id && item.barcode === code)
    if (!row) return false
    setItems(prev => prev.map(item => item.client_key === row.client_key
      ? { ...item, qty: item.qty + 1, total: Math.round((item.qty + 1) * item.purchase_price) } : item))
    toast.success(`${row.product_name || code}: вже був у накладній — кількість збільшено на 1`)
    return true
  }
  const fillPrice = async (rowKey: string, code: string) => {
    const price = await barcodePrice(code)
    if (price) setItems(prev => prev.map(item => item.client_key === rowKey ? withBarcodePrice(item, code, price) : item))
    else if (itemsRef.current.some(item => item.client_key === rowKey && !item.purchase_price)) toast.warning('Ціну Автотехнікса не отримано — впишіть закупку з накладної.')
  }

  /** Скан у пошуку товару. same() — у полі досі цей код: якщо вже сканують наступний, поле не чіпаємо. */
  async function scan(code: string, same: () => boolean): Promise<void> {
    const finish = () => { if (same()) done() }
    if (bump(code)) { finish(); return }
    const waiting = pending.current.get(code)
    if (waiting) { pending.current.set(code, waiting + 1); return }
    pending.current.set(code, 1)
    try {
      const found = await findBarcodeItem(code)
      if (found.kind === 'many') {
        toast.warning(`Штрихкод ${code} в Автотехнікса мають кілька товарів: ${found.numbers.join(', ')}. Знайдіть потрібний за артикулом.`)
        return
      }
      if (found.kind === 'none') {
        toast.warning(`«${code}» не знайдено. Новий товар — «+ Новий рядок»: набране перейде в рядок.`)
        return
      }
      const { cards, similar } = await ownCards(found)
      const count = pending.current.get(code) ?? 1
      if (cards.length > 1) {
        if (same()) choose(cards)
        toast.warning(`Штрихкод ${code} — ${barcodeRow(found.article).product_name}. У нас кілька таких карток: виберіть потрібну.`)
        return
      }
      if (cards.length === 1) {
        for (let i = 0; i < count; i++) addCard(cards[0])
        toast.success(`За штрихкодом — наша картка: ${cards[0].name}`)
        finish()
        return
      }
      const row = makeDraftItem({ ...barcodeRow(found.article), barcode: code, qty: count })
      setItems(prev => [...prev, row])
      toast.success(`З Автотехнікса: ${row.product_name}. Ціну звірте з накладною.`)
      warnSimilar(similar)
      finish()
      void fillPrice(row.client_key, code)
    } catch {
      toast.warning(`Не вдалося перевірити штрихкод ${code}. Відскануйте ще раз.`)
    } finally { pending.current.delete(code) }
  }

  /** Штрихкод, вписаний у порожній рядок. true — рядок заповнено; рядок із назвою чи артикулом не чіпаємо. */
  async function fillRow(rowKey: string, code: string): Promise<boolean> {
    const blank = (item: LineItem) => item.client_key === rowKey && !item.product_id && !item.product_name.trim() && !item.sku.trim() && item.barcode === code
    if (!itemsRef.current.some(blank) || pending.current.has(rowKey)) return false
    pending.current.set(rowKey, 1)
    try {
      const found = await findBarcodeItem(code)
      if (found.kind !== 'one') return false
      const { cards, similar } = await ownCards(found)
      if (cards.length > 1 || !itemsRef.current.some(blank)) return false
      setItems(prev => prev.map(item => !blank(item) ? item : cards.length ? bindProductToRow(item, cards[0]) : { ...item, ...barcodeRow(found.article) }))
      toast.success(cards.length ? `За штрихкодом — наша картка: ${cards[0].name}` : `З Автотехнікса: ${barcodeRow(found.article).product_name}`)
      if (!cards.length) { warnSimilar(similar); void fillPrice(rowKey, code) }
      return true
    } catch { return false } finally { pending.current.delete(rowKey) }
  }

  return { scan, fillRow }
}
