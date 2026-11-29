# 28.11.2026: картинка, яку portable-EXE показує, поки розпаковує програму (electron-builder portable.splashImage).
# Власник: «окно загрузки» — на ПК менеджера запуск із Forsage.exe йшов ~50 с без жодного вікна.
# Запуск: powershell -NoProfile -File apps/desktop/scripts/make-splash.ps1  → apps/desktop/build/splash.bmp
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$out = Join-Path (Split-Path -Parent $PSScriptRoot) 'build\splash.bmp'
# 24 біти без прозорості: саме такий BMP гарантовано показує заставка NSIS (BgImage).
$bitmap = New-Object System.Drawing.Bitmap 480, 200, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($bitmap)
try {
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.Clear([System.Drawing.Color]::FromArgb(17, 24, 39))
  $accent = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(16, 185, 129))
  $white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
  $grey = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(209, 213, 219))
  $g.FillRectangle($accent, 0, 0, 480, 6)
  $title = New-Object System.Drawing.Font 'Segoe UI', 30, ([System.Drawing.FontStyle]::Bold)
  $text = New-Object System.Drawing.Font 'Segoe UI', 13
  $small = New-Object System.Drawing.Font 'Segoe UI', 10
  $g.DrawString('ФОРСАЖ', $title, $white, 32, 36)
  $g.DrawString('Завантаження програми…', $text, $grey, 36, 100)
  $g.DrawString('Зачекайте, вікно каси відкриється саме', $small, $grey, 36, 132)
  $g.FillRectangle($accent, 36, 166, 408, 4)
} finally { $g.Dispose() }
$bitmap.Save($out, [System.Drawing.Imaging.ImageFormat]::Bmp)
$bitmap.Dispose()
Write-Output $out
