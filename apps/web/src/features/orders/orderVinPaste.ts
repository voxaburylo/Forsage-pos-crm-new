/**
 * 17.12.2026 (скарга власника «Розпізнавання VIN по фото — немає вставки з буфера обміну»): знімок, вставлений Ctrl+V у
 * списку замовлень, ігнорувався, коли курсор стояв у полі (пошук тощо). Тепер у полі вставка картинки теж іде на
 * розпізнавання VIN — але лише коли в буфері немає тексту: текст вставляється в поле як завжди.
 */
export type PasteItem = { kind: string; type: string; getAsFile: () => File | null }

export function vinPhotoFromPaste(items: ArrayLike<PasteItem> | undefined, text: string, inField: boolean): File | null {
  const image = Array.from(items ?? []).find(item => item.kind === 'file' && item.type.startsWith('image/'))
  if (!image) return null
  if (inField && text.trim()) return null
  return image.getAsFile()
}
