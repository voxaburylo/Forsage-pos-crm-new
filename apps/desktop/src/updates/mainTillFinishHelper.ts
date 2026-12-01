/**
 * 28.11.2026: помічник встановлення головної каси при запуску (mainTillUpdate.ts, крок 3).
 * Фіксований скрипт, завдання — у змінній середовища FORSAGE_MAIN_TILL_JOB (JSON у base64).
 * Чекає, поки старий процес і всі процеси з теки app завершаться (не довше строку), потім:
 * стара тека → old-builds\app-before-update (відкат), app.pending → app. Не вдалося — повертає стару теку.
 * Підсумок — у result.json. Програму відкриває знову: вікно — через Explorer (середовище користувача),
 * фон — завданням Windows \Forsage\TillBackground. Жодних примусових зупинок процесів, бази не торкається.
 * 29.11.2026: теки міняє лише власник замка apply.lock (той самий jobId) — чужий чи відсутній замок означає, що
 * установку веде інший помічник або її скасовано: тоді цей скрипт нічого не чіпає й нічого не запускає.
 * Наприкінці сам прибирає замок. Якщо вікно каси просило відкритись після установки (open-window.request) —
 * відкриває вікно, навіть коли установку починав фон.
 * 30.11.2026: помічника запускає проміжний cmd.exe (helperLaunch.ts), тож програма не знає його номера процесу —
 * помічник сам дописує свій номер у замок (finisherPid): поки він живий, другий запуск каси установку не почне.
 * Пояснення тут, а не в скрипті: скрипт іде в командний рядок cmd.exe (межа — 8 191 символ, див. helperLaunch.ts).
 */
export const MAIN_TILL_FINISH_POWERSHELL = String.raw`
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $env:SystemRoot
$ProgressPreference = 'SilentlyContinue'
$job = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:FORSAGE_MAIN_TILL_JOB)) | ConvertFrom-Json
function OwnLock {
  try { return ((Get-Content -LiteralPath $job.lock -Raw -Encoding UTF8 | ConvertFrom-Json).jobId -eq $job.jobId) } catch { return $false }
}
if (-not (OwnLock)) { exit 0 }
try {
  $mine = Get-Content -LiteralPath $job.lock -Raw -Encoding UTF8 | ConvertFrom-Json
  $mine | Add-Member -NotePropertyName finisherPid -NotePropertyValue $PID -Force
  [IO.File]::WriteAllText($job.lock, ($mine | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
} catch { }
$state = 'installed'; $message = ''
function Busy {
  $prefix = $job.appDir.TrimEnd('\') + '\'
  @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq $job.pid -or ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) }).Count -gt 0
}
try {
  $deadline = [DateTimeOffset]::Parse($job.deadline)
  while (Busy) {
    if ([DateTimeOffset]::UtcNow -ge $deadline) { throw 'Програма ще працює - оновлення не встановлено' }
    Start-Sleep -Milliseconds 400
  }
  if (-not (OwnLock)) { exit 0 }
  if (-not (Test-Path -LiteralPath $job.pending -PathType Container)) { throw 'Немає підготовленої теки' }
  if (-not (Test-Path -LiteralPath (Join-Path $job.pending 'Forsage.exe'))) { throw 'Підготовлена тека неповна' }
  $parent = Split-Path -Parent $job.previous
  if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  if (Test-Path -LiteralPath $job.previous) { Remove-Item -LiteralPath $job.previous -Recurse -Force }
  Move-Item -LiteralPath $job.appDir -Destination $job.previous
  try { Move-Item -LiteralPath $job.pending -Destination $job.appDir }
  catch { Move-Item -LiteralPath $job.previous -Destination $job.appDir; throw }
} catch { $state = 'failed'; $message = $_.Exception.Message }
try {
  $json = @{ protocol = 1; releaseId = $job.releaseId; state = $state; message = $message; finishedAt = [DateTimeOffset]::UtcNow.ToString('o') } | ConvertTo-Json -Compress
  [IO.File]::WriteAllText($job.result, $json, (New-Object Text.UTF8Encoding($false)))
} catch { }
$relaunch = $job.relaunch
try {
  if (Test-Path -LiteralPath $job.openWindow) { Remove-Item -LiteralPath $job.openWindow -Force; if ($relaunch -ne 'none') { $relaunch = 'window' } }
} catch { }
try { if (OwnLock) { Remove-Item -LiteralPath $job.lock -Force } } catch { }
try {
  $exe = Join-Path $job.appDir 'Forsage.exe'
  if ($relaunch -eq 'background') { & (Join-Path $env:SystemRoot 'System32\schtasks.exe') /Run /TN '\Forsage\TillBackground' | Out-Null }
  elseif ($relaunch -eq 'window' -and (Test-Path -LiteralPath $exe)) { Start-Process (Join-Path $env:SystemRoot 'explorer.exe') ('"' + $exe + '"') }
} catch { }
`
