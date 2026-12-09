# WK Coach updater (Windows). Brave starts this (through updater.bat) when you press
# "Update now" in WK Coach (Chrome's "native messaging"): it reads one message, fetches
# the newest WK Coach from GitHub into the extension's folder, and answers.
# Installed by "Install updater (Windows).bat"; the folder it updates is in dir.txt.
# Nothing may be written to the console except the answer.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$RepoZip = 'https://codeload.github.com/bumsar1/wk-coach/zip/refs/heads/master'
$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()

function Read-Exact([int]$n) {
  $buf = New-Object byte[] $n
  $got = 0
  while ($got -lt $n) {
    $r = $stdin.Read($buf, $got, $n - $got)
    if ($r -le 0) { break }
    $got += $r
  }
  return ,$buf
}
# Messages are 4 bytes of length (little-endian) and then JSON.
function Reply($obj) {
  $b = [Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Compress))
  $stdout.Write([BitConverter]::GetBytes([int]$b.Length), 0, 4)
  $stdout.Write($b, 0, $b.Length)
  $stdout.Flush()
  exit 0
}
function Fail([string]$m) { Reply @{ ok = $false; error = $m.Substring(0, [Math]::Min(300, $m.Length)) } }

$len = [BitConverter]::ToInt32((Read-Exact 4), 0)
$msg = ''
if ($len -gt 0) { $msg = [Text.Encoding]::UTF8.GetString((Read-Exact $len)) }
if ($msg -notlike '*"update"*') { Reply @{ ok = $true; helper = 1 } }

$dir = ''
try { $dir = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'dir.txt') -Raw).Trim() } catch { }
if (-not $dir -or -not (Test-Path -LiteralPath (Join-Path $dir 'manifest.json'))) {
  Fail "WK Coach folder not found: $dir. Run Install updater (Windows).bat again."
}

try {
  # A git checkout updates with git, if git is installed.
  if ((Test-Path -LiteralPath (Join-Path $dir '.git')) -and (Get-Command git -ErrorAction SilentlyContinue)) {
    $ErrorActionPreference = 'Continue'   # git writes progress to stderr; that is not an error
    $out = (& git -C $dir pull --ff-only 2>&1 | Out-String)
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($code -ne 0) { Fail "git pull failed: $out" }
    Reply @{ ok = $true; how = 'git' }
  }

  # Anything else: the zip from GitHub, copied over the folder.
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('wkcoach-' + [guid]::NewGuid().ToString('N'))
  $null = New-Item -ItemType Directory -Path $tmp
  $zip = Join-Path $tmp 'wk.zip'
  Invoke-WebRequest -UseBasicParsing -Uri $RepoZip -OutFile $zip
  Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $tmp 'x') -Force
  $src = Get-ChildItem -LiteralPath (Join-Path $tmp 'x') -Directory | Select-Object -First 1
  if (-not $src -or -not (Test-Path -LiteralPath (Join-Path $src.FullName 'manifest.json'))) { Fail 'The download did not look like WK Coach.' }
  # robocopy: exit codes below 8 mean success.
  $null = & robocopy $src.FullName $dir /E /XD .git /NFL /NDL /NJH /NJS /NP /R:1 /W:1
  $code = $LASTEXITCODE
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  if ($code -ge 8) { Fail "Copying the new files failed (robocopy $code). Is the WK Coach folder open in another program?" }
  Reply @{ ok = $true; how = 'zip' }
} catch {
  Fail $_.Exception.Message
}
