import { Link } from 'react-router-dom'
import { SiteAccessTab } from './siteAccess'

/**
 * «Сайт → Налаштування → Доступ».
 * 27.11.2026 сюди переїхали ключі постачальників з API і пошуку фото (Serper), 05.12.2026 — список «Кому відкрито розділ
 * “Сайт”». 06.12.2026, слово власника («чого ці налаштування лежать у сайті?»; «Так, роби»): ключі повернулись у
 * «Налаштування → Постачальники» (SettingsPage.tsx), тут лишився сам список доступу й вказівник. Сторінку бачить лише власник.
 */
export function SiteKeysTab() {
  return (
    <div className="max-w-4xl space-y-4" data-site-keys>
      <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-600" data-site-keys-moved>
        Ключі постачальників (Омега, GPL, Автотехнікс, Еліт) і пошуку фото тепер у{' '}
        <Link to="/settings?tab=suppliers" className="font-medium text-gray-900 underline">Налаштування → Постачальники</Link>.
      </p>
      <SiteAccessTab />
    </div>
  )
}
