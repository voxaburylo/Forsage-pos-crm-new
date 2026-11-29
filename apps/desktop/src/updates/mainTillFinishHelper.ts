/**
 * 28.11.2026: помічник встановлення головної каси при запуску (mainTillUpdate.ts, крок 3).
 * Фіксований скрипт, завдання — у змінній середовища FORSAGE_MAIN_TILL_JOB (JSON у base64).
 * Чекає, поки старий процес і всі процеси з теки app завершаться (не довше строку), потім:
 * стара тека → old-builds\app-before-update (відкат), app.pending → app. Не вдалося — повертає стару теку.
 * Підсумок — у result.json. Програму відкриває знову: вікно — через Explorer (середовище користувача),
 * фон — завданням Windows \Forsage\TillBackground. Жодних примусових зупинок процесів, бази не торкається.
 * Пояснення тут, а не в скрипті: скрипт іде в командний рядок (межа Windows — 30 000 символів).
 */
export const MAIN_TILL_FINISH_POWERSHELL = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$job = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:FORSAGE_MAIN_TILL_JOB)) | ConvertFrom-Json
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
try {
  $exe = Join-Path $job.appDir 'Forsage.exe'
  if ($job.relaunch -eq 'background') { & (Join-Path $env:SystemRoot 'System32\schtasks.exe') /Run /TN '\Forsage\TillBackground' | Out-Null }
  elseif ($job.relaunch -eq 'window' -and (Test-Path -LiteralPath $exe)) { Start-Process (Join-Path $env:SystemRoot 'explorer.exe') ('"' + $exe + '"') }
} catch { }
`
