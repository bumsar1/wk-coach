# One-time setup on Windows: after this, "Update now" in WK Coach updates it by itself.
# Started by "Install updater (Windows).bat" in the WK Coach folder.
param([string]$Dir)
$ErrorActionPreference = 'Stop'
$Name = 'dk.wkcoach.updater'
$Dir = (Resolve-Path -LiteralPath $Dir).Path.TrimEnd('\')
# Brave keeps the drive letter in capitals.
if ($Dir -match '^[a-z]:') { $Dir = $Dir.Substring(0, 1).ToUpper() + $Dir.Substring(1) }
$HostDir = Join-Path $env:LOCALAPPDATA 'WK Coach'

# Which ID did the browser give WK Coach? Look it up in each browser's settings
# (an extension loaded from a folder is listed with that folder's path) ...
$ids = New-Object System.Collections.Generic.List[string]
$browsers = @('BraveSoftware\Brave-Browser', 'Google\Chrome', 'Microsoft\Edge', 'Chromium', 'Vivaldi')
foreach ($b in $browsers) {
  $ud = Join-Path $env:LOCALAPPDATA "$b\User Data"
  if (-not (Test-Path -LiteralPath $ud)) { continue }
  foreach ($f in Get-ChildItem -LiteralPath $ud -Recurse -Depth 1 -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -in @('Secure Preferences', 'Preferences') }) {
    $text = ''
    try { $text = [IO.File]::ReadAllText($f.FullName) } catch { continue }
    $want = ($Dir.Replace('\', '\\'))
    $at = $text.IndexOf('"path":"' + $want + '"', [StringComparison]::OrdinalIgnoreCase)
    while ($at -ge 0) {
      # The extension's ID is the nearest "<32 letters a-p>":{ before its path.
      $m = [regex]::Matches($text.Substring(0, $at), '"([a-p]{32})":\{')
      if ($m.Count -gt 0) { $id = $m[$m.Count - 1].Groups[1].Value; if (-not $ids.Contains($id)) { $ids.Add($id) } }
      $at = $text.IndexOf('"path":"' + $want + '"', $at + 1, [StringComparison]::OrdinalIgnoreCase)
    }
  }
}
# ... and also work it out the way Chromium does: SHA-256 of the path (UTF-16), first 32 hex digits as a-p.
$sha = [Security.Cryptography.SHA256]::Create()
$hash = $sha.ComputeHash([Text.Encoding]::Unicode.GetBytes($Dir))
$hex = -join ($hash[0..15] | ForEach-Object { $_.ToString('x2') })
$calc = -join ($hex.ToCharArray() | ForEach-Object { [char]([int][char]'a' + [Convert]::ToInt32([string]$_, 16)) })
if (-not $ids.Contains($calc)) { $ids.Add($calc) }

$null = New-Item -ItemType Directory -Force -Path $HostDir
Copy-Item -LiteralPath (Join-Path $Dir 'tools\updater-host.ps1') -Destination (Join-Path $HostDir 'updater.ps1') -Force
Set-Content -LiteralPath (Join-Path $HostDir 'updater.bat') -Encoding ASCII -Value "@echo off`r`npowershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"%~dp0updater.ps1`" %*"
Set-Content -LiteralPath (Join-Path $HostDir 'dir.txt') -Encoding UTF8 -Value $Dir -NoNewline

$manifest = [ordered]@{
  name = $Name
  description = 'WK Coach updater'
  path = (Join-Path $HostDir 'updater.bat')
  type = 'stdio'
  allowed_origins = @($ids | ForEach-Object { "chrome-extension://$_/" })
}
$manifestPath = Join-Path $HostDir "$Name.json"
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))

# Each browser finds the helper through the registry.
foreach ($k in @('Google\Chrome', 'BraveSoftware\Brave-Browser', 'Microsoft\Edge', 'Chromium', 'Vivaldi')) {
  $key = "HKCU:\Software\$k\NativeMessagingHosts\$Name"
  $null = New-Item -Path $key -Force
  Set-ItemProperty -Path $key -Name '(default)' -Value $manifestPath
}

Write-Host ''
Write-Host 'Done. WK Coach can now update itself.'
Write-Host 'Press the reload arrow on WK Coach in brave://extensions once,'
Write-Host "then use 'Update now' in WK Coach from now on."
Write-Host ''
Write-Host ('(Set up for extension ID: ' + ($ids -join ', ') + ')')
Write-Host ''
