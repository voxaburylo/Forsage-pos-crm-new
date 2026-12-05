import { lazy, Suspense, useState } from 'react'
import { SiteFold } from './SiteFold'
import { AutoPhotoImport, BulkPhotos } from './SiteProductsTab'

// «Знайти фото в інтернеті» підвантажується лише коли блок розкрито (свої залежності: каса, пошук товарів, вікно фото).
const SitePhotoAiTab = lazy(() => import('./SitePhotoAiTab').then(module => ({ default: module.SitePhotoAiTab })))

/**
 * «Сайт → Товари → Фото» (05.12.2026, пакет 168): усе про фото — на одній сторінці. Було дві сторінки («Фото» і
 * «Фото ШІ») з трьома різними способами додати фото; тепер це три блоки зверху вниз, розкритий — пошук в інтернеті
 * (ним користуються найчастіше). Фото одного товару — у його картці в «Каталозі».
 */
type Block = 'ai' | 'folder' | 'found'

export function SitePhotosPage() {
  const [open, setOpen] = useState<Record<Block, boolean>>({ ai: true, folder: false, found: false })
  const toggle = (block: Block) => (next: boolean) => setOpen(current => current[block] === next ? current : { ...current, [block]: next })
  return (
    <div className="space-y-3" data-site-photos-tab>
      <SiteFold name="photo-ai" title="Знайти фото в інтернеті" hint="програма шукає сама й перевіряє, що на фото саме цей товар" open={open.ai} onToggle={toggle('ai')} lazy>
        <Suspense fallback={<p className="text-sm text-gray-500">Завантаження…</p>}><SitePhotoAiTab /></Suspense>
      </SiteFold>
      <SiteFold name="photo-folder" title="Фото з папки" hint="файли, названі артикулом чи штрихкодом" open={open.folder} onToggle={toggle('folder')}>
        <BulkPhotos />
      </SiteFold>
      <SiteFold name="photo-found" title="Фото від сайту й постачальників" hint="головний ПК забирає їх сам раз на годину" open={open.found} onToggle={toggle('found')}>
        <AutoPhotoImport />
      </SiteFold>
    </div>
  )
}
