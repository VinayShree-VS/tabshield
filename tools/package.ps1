# Builds dist\tabshield-<version>.zip containing only the extension files
# (no tests or tools). Load the unzipped folder via chrome://extensions → Load unpacked,
# or upload the ZIP to the Chrome Web Store.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version
$dist = Join-Path $root 'dist'
$stage = Join-Path $dist 'tabshield'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $stage | Out-Null

$items = @('manifest.json', 'managed_schema.json', 'background.js',
  'popup.html', 'popup.css', 'popup.js',
  'dashboard.html', 'dashboard.css', 'dashboard.js',
  'settings.html', 'settings.css', 'settings.js',
  'activity.html', 'activity.css', 'activity.js',
  'blocked.html', 'blocked.css', 'blocked.js', '_locales',
  'rules', 'content', 'ui', 'icons', 'README.md', 'USER-GUIDE.md')
foreach ($i in $items) {
  $src = Join-Path $root $i
  if (Test-Path $src) { Copy-Item $src -Destination $stage -Recurse }
}

$zip = Join-Path $dist "tabshield-$version.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
# Write entries with forward slashes (Compress-Archive on Windows PowerShell 5.1
# uses backslashes, which the Chrome Web Store and non-Windows tools reject).
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [System.IO.Compression.ZipFile]::Open($zip, 'Create')
try {
  Get-ChildItem $stage -Recurse -File | ForEach-Object {
    $entry = $_.FullName.Substring($stage.Length + 1).Replace('\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $entry, 'Optimal') | Out-Null
  }
} finally {
  $archive.Dispose()
}
Write-Host "Created $zip"
