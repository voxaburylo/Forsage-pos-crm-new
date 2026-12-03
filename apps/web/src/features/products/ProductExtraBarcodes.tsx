import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { toast } from '@/components/ui/Toast'
import { desktopBridge, type DesktopProduct } from '@/lib/desktopBridge'
import { removeExtraBarcodeQuestion, visibleExtraBarcodes } from './productExtraBarcodesModel'

/**
 * Додаткові штрихкоди картки з кнопкою ✕ (03.12.2026). Читає й прибирає коди лише каса (на головному ПК чи у вебі
 * через головний ПК); стара каса без цієї дії — блок просто не показується.
 */
export function ProductExtraBarcodes({ productId, productName, onReleased }: {
  productId: string; productName: string; onReleased: (saved: DesktopProduct) => void
}) {
  const catalog = desktopBridge()?.catalog
  const [codes, setCodes] = useState<string[] | null>(null)
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    // Міст беремо всередині: desktopBridge() може щоразу віддавати новий обʼєкт, і залежність від нього крутила б запити.
    const listBarcodes = desktopBridge()?.catalog?.listBarcodes
    if (!listBarcodes) return
    let alive = true
    listBarcodes(productId)
      .then(answer => { if (alive) setCodes(visibleExtraBarcodes(answer?.barcode, answer?.additional)) })
      .catch(() => { if (alive) setCodes(null) })
    return () => { alive = false }
  }, [productId, version])

  if (!catalog?.listBarcodes || !codes?.length) return null
  const remove = async (code: string) => {
    if (!catalog.releaseBarcode) { toast.error('Оновіть програму на головному ПК: ця версія ще не вміє прибирати штрихкод. Дані не змінено.'); return }
    if (!window.confirm(removeExtraBarcodeQuestion(code, productName))) return
    setBusy(true)
    try {
      const saved = await catalog.releaseBarcode({ productId, barcode: code, source: 'card' })
      toast.success(`Штрихкод ${code} прибрано з картки`)
      onReleased(saved)
      setVersion(value => value + 1)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося прибрати штрихкод')
    } finally { setBusy(false) }
  }

  return (
    <div className="mt-2" data-extra-barcodes>
      <p className="mb-1 text-xs text-gray-500">Додаткові штрихкоди (сканер теж знаходить за ними цей товар):</p>
      <div className="flex flex-wrap gap-1.5">
        {codes.map(code => (
          <span key={code} className="inline-flex items-center gap-1 rounded-md bg-gray-100 py-0.5 pl-2 pr-0.5 font-mono text-xs text-gray-800">
            {code}
            <button type="button" disabled={busy} onClick={() => void remove(code)} data-extra-barcode-remove={code}
              aria-label={`Прибрати штрихкод ${code}`} title="Прибрати цей штрихкод з картки"
              className="rounded p-0.5 text-gray-500 hover:bg-red-100 hover:text-red-700 disabled:opacity-40">
              <X size={13} />
            </button>
          </span>
        ))}
      </div>
    </div>
  )
}
