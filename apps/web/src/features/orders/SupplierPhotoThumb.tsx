import { useEffect, useState } from 'react'
import { supplierPhotoSource } from './supplierPhoto'

/**
 * Маленьке фото товару постачальника в рядку пошуку бланка замовлення. Немає фото, не завантажилось
 * (немає інтернету, а на головному ПК його ще нема) — нічого не показуємо й місця не займаємо.
 */
export function SupplierPhotoThumb({ url, title }: { url: string | null | undefined; title: string }) {
  const [source, setSource] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setSource(null)
    if (url) void supplierPhotoSource(url).then(value => { if (live) setSource(value) })
    return () => { live = false }
  }, [url])
  if (!source) return null
  return (
    <img src={source} alt="" title={title} loading="lazy" draggable={false} onError={() => setSource(null)}
      data-supplier-photo={source.startsWith('data:') ? 'main-pc' : 'network'}
      className="h-10 w-10 shrink-0 rounded border border-gray-200 bg-white object-contain" />
  )
}
