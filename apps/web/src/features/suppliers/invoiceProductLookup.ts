import { productApi } from '@/features/products/productApi'
import { desktopBridge, desktopProductToProduct } from '@/lib/desktopBridge'
import type { Product } from '@/types/product'
import { normalizeBarcodeValue, normalizeExactInvoiceProductName, normalizeSkuValue, type LineItem } from './invoiceFormModel'

/**
 * Наша картка для рядка накладної: за штрихкодом і артикулом, далі — за точною назвою. Різні картки за артикулом і
 * штрихкодом — помилка, а не вибір навмання. Винесено з InvoiceFormPage.tsx 26.12.2026 (файл понад 1 500 рядків).
 */
export async function findExistingProductForItem(item: LineItem): Promise<Product | null> {
  const skuTrim = (item.sku || '').trim()
  const barcodeTrim = normalizeBarcodeValue(item.barcode)
  const nameTrim = (item.product_name || '').trim()
  const matches: Product[] = []

  const pushMatch = (product: Product | null | undefined) => {
    if (product && !matches.some((candidate) => candidate.id === product.id)) matches.push(product)
  }

  const resolveIdentifierMatch = (): Product | null => {
    const unique = [...new Map(matches.map((product) => [product.id, product])).values()]
    if (unique.length > 1) {
      throw new Error(`У рядку «${item.product_name || skuTrim || barcodeTrim}» артикул і штрихкод належать різним товарам. Перевірте цей рядок.`)
    }
    return unique[0] ?? null
  }

  const localCatalog = desktopBridge()?.catalog
  if (localCatalog) {
    const [localByBarcode, localBySku] = await Promise.all([
      barcodeTrim ? localCatalog.findByBarcode(barcodeTrim) : Promise.resolve(null),
      skuTrim && localCatalog.findBySku ? localCatalog.findBySku(skuTrim) : Promise.resolve(null),
    ])
    if (localByBarcode) pushMatch(desktopProductToProduct(localByBarcode))
    if (localBySku) pushMatch(desktopProductToProduct(localBySku))
    const identifierMatch = resolveIdentifierMatch()
    if (identifierMatch) return identifierMatch
  } else {
    const [skuResult, barcodeResult] = await Promise.all([
      skuTrim ? productApi.search(skuTrim, 200) : Promise.resolve(null),
      barcodeTrim ? productApi.search(barcodeTrim, 200) : Promise.resolve(null),
    ])
    const normalizedSku = normalizeSkuValue(skuTrim)
    for (const product of skuResult?.data ?? []) {
      if (normalizeSkuValue(product.sku || '') === normalizedSku) pushMatch(product)
    }
    for (const product of barcodeResult?.data ?? []) {
      const primary = normalizeBarcodeValue(product.barcode)
      const additional = Array.isArray(product.additional_barcodes)
        ? product.additional_barcodes.map(normalizeBarcodeValue)
        : []
      if (primary === barcodeTrim || additional.includes(barcodeTrim)) pushMatch(product)
    }
    const identifierMatch = resolveIdentifierMatch()
    if (identifierMatch) return identifierMatch
  }

  if (nameTrim.length >= 2) {
    const existing = await productApi.search(nameTrim, 200)
    const exactName = normalizeExactInvoiceProductName(nameTrim)
    const exactMatches = existing.data.filter(
      (product) => normalizeExactInvoiceProductName(product.name) === exactName,
    )
    const uniqueExactMatches = [...new Map(exactMatches.map((product) => [product.id, product])).values()]
    if (uniqueExactMatches.length === 1) return uniqueExactMatches[0]
    if (uniqueExactMatches.length > 1) {
      throw new Error(`Повна назва «${nameTrim}» збігається з кількома товарами. Виберіть правильний товар вручну.`)
    }
  }

  return null
}
