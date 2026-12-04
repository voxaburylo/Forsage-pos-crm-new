import { useEffect, useState } from 'react'
import { desktopBridge, isDesktopRuntime } from '@/lib/desktopBridge'
import { buildLabel, managerUpdateTone, type BuildLabel } from './buildLabel'
import type { LanUpdateReport } from '@/lib/desktopBridge'
import { lanUpdateLines, UpdateNowButton } from '@/features/settings/LanUpdateStatus'
import { LanRouteNote } from './LanRouteNote'

/** Номер збірки під назвою програми — у меню й на сторінці входу (див. buildLabel). */
export function BuildBadge({ className = '' }: { className?: string }) {
  const [lanUpdate, setLanUpdate] = useState<LanUpdateReport | null>(null)
  const [viaInternet, setViaInternet] = useState(false)
  const [label, setLabel] = useState<BuildLabel | null>(() => isDesktopRuntime()
    ? null
    : buildLabel({ desktop: false, webBuiltAt: typeof __WEB_BUILT_AT__ === 'string' ? __WEB_BUILT_AT__ : null, webCommit: typeof __WEB_COMMIT__ === 'string' ? __WEB_COMMIT__ : null }))
  useEffect(() => {
    if (!isDesktopRuntime()) return
    let stopped = false
    // Підпис не має права зламати сторінку: старий міст або міст без getRuntimeInfo — просто без підпису.
    const load = async () => {
      try {
        const bridge = desktopBridge()
        // getBuildInfo працює й до входу; у старій програмі його немає — тоді як раніше (після входу).
        const info = await (bridge?.getBuildInfo ? bridge.getBuildInfo() : bridge?.getRuntimeInfo?.())
        if (info && !stopped) setLanUpdate(info.lanUpdate ?? null)
        if (info && !stopped) setViaInternet(info.lan?.mode === 'client' && info.lan.viaInternet === true)
        if (info && !stopped) setLabel(buildLabel({ desktop: true, build: info.build, stagedUpdateReleaseId: info.stagedUpdateReleaseId, managerPc: info.lan?.mode === 'client' }))
      } catch { /* без підпису */ }
    }
    void load()
    // ПК менеджера завантажує оновлення у фоні — підпис «оновлення готове» має з'явитись без перезапуску.
    // 04.12.2026: раз на хвилину — позначка «через інтернет» має зʼявлятись і зникати без перезапуску.
    const timer = window.setInterval(() => { void load() }, 60_000)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [])
  if (!label) return null
  // 02.12.2026 (власник): на ПК менеджера — лише номер збірки зеленим (оновлено) чи червоним (ні); пояснення — при наведенні
  // й у «Налаштування → Мережа» (LanUpdateStatus), а не червоним абзацом у меню.
  const tone = lanUpdate ? managerUpdateTone(lanUpdate, label.updateWaiting) : 'unknown'
  const details = lanUpdate ? lanUpdateLines(lanUpdate).map(line => line.text).join('\n') : ''
  const color = tone === 'current' ? 'font-semibold text-emerald-600' : tone === 'behind' ? 'font-semibold text-red-600' : 'text-gray-400'
  return (
    <div className={`text-[11px] leading-tight ${color} ${className}`} title={[label.title, details].filter(Boolean).join('\n')}
      data-build-label data-update-tone={tone}>
      {label.text}
      {/* 28.11.2026: одна кнопка замість флешки — закрити, оновити, відкрити знову. */}
      {label.updateWaiting && <UpdateNowButton className="ml-1 mt-0.5" />}
      <LanRouteNote viaInternet={viaInternet} />
    </div>
  )
}
