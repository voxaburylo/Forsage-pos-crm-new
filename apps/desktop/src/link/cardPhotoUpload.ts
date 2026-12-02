/**
 * 02.12.2026 (власник: «з вебу й ПК менеджера не прикріплюються фото до товару»).
 * Фото картки товару головний ПК передає на сервер своїм ключем зв'язку, і в картку йде https-адреса з хмарного сховища.
 * Раніше фото лягало лише на диск головного ПК (file:///C:/…): ПК менеджера, веб і сайт такої адреси не відкривають.
 * ПК менеджера своїх ключів не має — його запит «зберегти фото» і так виконує головний ПК.
 * Немає ключа чи інтернету — null: тоді фото зберігається на диск, як раніше (каса працює й без мережі).
 */
export const PRODUCT_PHOTO_PATH = '/product-photo'

export interface CardPhotoLink {
  available: () => boolean
  assistant: (input: { method: string; path: string; body?: string; role: string; staffId?: string }) => Promise<{ status: number; content_type: string; text: string }>
}

export async function uploadCardPhoto(link: CardPhotoLink, session: { id: string; role: string }, folder: string, bytes: Buffer): Promise<string | null> {
  if (!link.available()) return null
  try {
    const answer = await link.assistant({ method: 'POST', path: PRODUCT_PHOTO_PATH, role: session.role, staffId: session.id,
      body: JSON.stringify({ folder, data_base64: bytes.toString('base64') }) })
    if (answer.status !== 200) return null
    const url = (JSON.parse(answer.text) as { data?: { url?: unknown } } | null)?.data?.url
    return typeof url === 'string' && url.startsWith('https://') && url.length <= 600 ? url : null
  } catch { return null }
}
