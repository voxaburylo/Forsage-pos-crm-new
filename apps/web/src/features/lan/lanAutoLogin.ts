import { signIn, signInByPassword } from '@/lib/auth'
import { confirmDesktopUnlocked } from '@/lib/desktopAccessState'

/**
 * 07.12.2026 (власник: «я хочу установить, ввести пароль сотрудника и работать»): після підключення нового ПК
 * паролем працівника той самий пароль одразу ж входить у програму — вдруге нічого вводити не треба.
 * Вхід іде звичайним шляхом ПК менеджера (пароль перевіряє головний ПК). Пароль ніде не зберігається.
 */
export async function loginAfterPairing(phone: string, password: string) {
  const session = phone.trim() ? await signIn(phone.trim(), password) : await signInByPassword(password)
  confirmDesktopUnlocked()
  return session
}
