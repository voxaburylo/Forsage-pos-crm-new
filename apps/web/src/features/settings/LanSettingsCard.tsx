import { OptionSelect } from '@/components/OptionSelect'
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Copy, Network, RefreshCw, WifiOff } from 'lucide-react'
import { Button, Card } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { desktopBridge, type DesktopLanMode, type DesktopLanStatus } from '@/lib/desktopBridge'
import { LanReadinessPanel } from './LanReadinessPanel'
import { PhoneWifiCard } from './PhoneWifiCard'
import { LanAllowedStaff, lanStaffCandidates, type LanStaffAccess } from './LanAllowedStaff'

function modeDescription(mode: DesktopLanMode): string {
  if (mode === 'hub') return 'На цьому ПК зберігається база магазину.'
  if (mode === 'client') return 'Замовлення можна зберегти офлайн. Для складу потрібен звʼязок із касою.'
  return 'Робота без інших компʼютерів.'
}

export function LanSettingsCard() {
  const lan = desktopBridge()?.lan
  const [status, setStatus] = useState<DesktopLanStatus | null>(null)
  const [mode, setMode] = useState<DesktopLanMode>('standalone')
  const [hubAddress, setHubAddress] = useState('')
  const [accessKey, setAccessKey] = useState('')
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([])
  const [staffAccess, setStaffAccess] = useState<LanStaffAccess>('all')
  const [staff, setStaff] = useState<Array<{ id: string; full_name: string; role: string }>>([])
  const [port, setPort] = useState(3210)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [problem, setProblem] = useState('')
  const [reload, setReload] = useState(0)

  const applyStatus = (value: DesktopLanStatus) => {
    setStatus(value)
    setMode(value.mode)
    setHubAddress(value.hubAddress)
    setAccessKey(value.accessKey)
    setAllowedUserIds(value.allowedUserIds?.length ? value.allowedUserIds : value.allowedUserId ? [value.allowedUserId] : [])
    setStaffAccess(value.staffAccess === 'list' ? 'list' : 'all')
    setPort(value.port)
  }

  useEffect(() => {
    if (!lan) return
    let active = true
    setProblem('')
    lan.getStatus().then(value => { if (active) applyStatus(value) })
      .catch(() => { if (active) setProblem('Не вдалося прочитати налаштування мережі.') })
    desktopBridge()?.catalog.listStaff?.()
      .then((rows) => setStaff(lanStaffCandidates(rows ?? [])))
      .catch(() => setStaff([]))
    return () => { active = false }
  }, [lan, reload])

  const hubUrls = useMemo(
    () => (status?.addresses ?? []).map((address) => `http://${address}:${status?.port ?? port}`),
    [status?.addresses, status?.port, port],
  )

  if (!lan) return null
  if (!status) return <Card className="text-sm">
    {problem ? <div role="alert">{problem} <button className="underline" type="button" onClick={() => setReload(n => n + 1)}>Повторити</button></div> : 'Читаю налаштування мережі…'}
  </Card>
  const changed = status.mode !== mode || status.hubAddress !== hubAddress || status.accessKey !== accessKey || status.port !== port

  async function save() {
    if (saving || testing) return
    setProblem('')
    setSaving(true)
    try {
      const next = await lan!.update({ mode, port, hubAddress, accessKey, allowedUserIds, staffAccess })
      applyStatus(next)
      toast.success(mode === 'hub'
        ? 'Головний ПК відкрито для локальної мережі'
        : mode === 'client'
          ? 'Компʼютер менеджера підключено до каси'
          : 'Локальну мережу вимкнено')
    } catch (error) {
      // Older desktop versions write the configuration before attempting the connection.
      // Check its actual state without replacing the user's draft.
      await lan!.getStatus().then(setStatus).catch(() => {})
      setProblem(error instanceof Error ? error.message : 'Не вдалося зберегти налаштування мережі')
    } finally {
      setSaving(false)
    }
  }

  async function test() {
    if (saving || testing || changed || mode !== 'client' || typeof lan?.test !== 'function') return
    setProblem('')
    setTesting(true)
    try {
      const next = await lan.test()
      setStatus(next)
      if (!next.connected) throw new Error(next.lastError || 'Головний ПК недоступний')
      toast.success('Звʼязок із головним ПК працює')
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Головний ПК недоступний')
    } finally {
      setTesting(false)
    }
  }

  async function copy(value: string, label: string) {
    await navigator.clipboard.writeText(value)
    toast.success(`${label} скопійовано`)
  }

  return (
    <Card className="mt-6 space-y-4 border-blue-100 bg-blue-50/30">
      <div className="flex items-start gap-3 border-b border-blue-100 pb-3">
        <Network size={20} className="mt-0.5 text-blue-600" />
        <div>
          <h3 className="text-base font-semibold text-gray-900">Звʼязок із касою</h3>
        </div>
      </div>

      {/* 05.12.2026 (власник: «вибір — випадаючим меню»): три картки режиму — один список, опис вибраного — під ним. */}
      <fieldset disabled={saving || testing} className="min-w-0 space-y-3">
      <div className="space-y-1">
        <OptionSelect value={mode} onChange={setMode} label="Режим цього компʼютера" className="h-9 text-sm" data-lan-mode
          options={[{ id: 'standalone', label: 'Окремий компʼютер' }, { id: 'hub', label: 'Головний ПК каси' }, { id: 'client', label: 'ПК менеджера' }]} />
        <p className="text-sm text-gray-600">{modeDescription(mode)}</p>
      </div>
      {problem && <p role="alert" className="break-words text-sm font-semibold text-red-700">{problem}</p>}

      {mode === 'hub' && (
        <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
            {status?.running ? <CheckCircle2 size={17} /> : <WifiOff size={17} />}
            {status?.running ? 'Головний ПК доступний у мережі' : 'Збережіть, щоб увімкнути головний ПК'}
          </div>
          <LanAllowedStaff staff={staff} value={allowedUserIds} onChange={setAllowedUserIds} access={staffAccess} onAccessChange={setStaffAccess} />
          {status.mode === 'hub' && (hubUrls.length > 0 || status.accessKey) && <details className="text-sm">
          <summary className="cursor-pointer font-medium">Адреса та код для ПК менеджера</summary>
          {hubUrls.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-gray-600">Адреса для ПК менеджера</p>
              {hubUrls.map((url) => (
                <button key={url} type="button" onClick={() => copy(url, 'Адресу')}
                  className="mr-2 mt-1 inline-flex items-center gap-2 rounded-lg bg-white px-3 py-2 font-mono text-xs text-gray-700 shadow-sm">
                  {url} <Copy size={13} />
                </button>
              ))}
            </div>
          )}
          {status?.accessKey && (
            <div>
              <p className="mb-1 text-xs font-semibold text-gray-600">Код підключення</p>
              <button type="button" onClick={() => copy(status.accessKey, 'Код')}
                className="inline-flex max-w-full items-center gap-2 rounded-lg bg-white px-3 py-2 font-mono text-xs text-gray-700 shadow-sm">
                <span className="truncate">{status.accessKey}</span> <Copy size={13} className="shrink-0" />
              </button>
            </div>
          )}
          </details>}
        </div>
      )}

      {mode === 'client' && (
        <div className="space-y-3 rounded-xl border border-blue-200 bg-white p-4">
          <div className="flex flex-wrap items-center gap-3">
            {!problem && !changed && <span role="status" className={`text-sm font-semibold ${status.connected ? 'text-emerald-700' : 'text-red-700'}`}>
              {status.connected ? 'Підключено до головного ПК' : status.lastError || 'Немає звʼязку'}
            </span>}
            {changed ? <p className="text-sm font-medium text-amber-900">Нові дані ще не перевірено. «Зберегти мережу» застосує їх і перевірить звʼязок.</p> :
              typeof lan.test !== 'function' ? <p className="text-sm text-amber-900">У цій версії перевірка без збереження недоступна.</p> :
              <Button type="button" variant="secondary" loading={testing} onClick={test}>
                <RefreshCw size={15} /> Перевірити збережений звʼязок
              </Button>}
          </div>
          <details open={status.mode !== 'client'} data-lan-details>
          <summary className="cursor-pointer text-sm font-medium">Адреса та код підключення</summary>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-gray-600">Адреса головного ПК</span>
            <input value={hubAddress} onChange={(event) => setHubAddress(event.target.value)}
              placeholder="192.168.1.20 або http://192.168.1.20:3210"
              className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200" />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-gray-600">Код підключення з ПК каси</span>
            <input type="password" autoComplete="off" value={accessKey} onChange={(event) => setAccessKey(event.target.value.trim())}
              className="w-full rounded-lg border border-gray-200 px-3 py-2.5 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-blue-200" />
          </label>
          </div>
          </details>
        </div>
      )}

      {!changed && status.mode !== 'standalone' && <LanReadinessPanel lan={lan} />}
      {status?.mode === 'hub' && mode === 'hub' && <PhoneWifiCard />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <details className="text-sm" onInvalidCapture={event => { event.currentTarget.open = true }}>
        <summary className="cursor-pointer">Порт{status.port !== port ? ' · змінено' : ''}</summary>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          Порт
          <input type="number" min={1024} max={65535} value={port}
            onChange={(event) => setPort(Number(event.target.value) || 3210)}
            className="w-24 rounded-lg border border-gray-200 bg-white px-2 py-1.5" />
        </label>
        </details>
        {(mode !== 'client' || changed) && <Button type="button" loading={saving} onClick={save}>Зберегти мережу</Button>}
      </div>
      </fieldset>
    </Card>
  )
}
