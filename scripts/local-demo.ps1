param(
  [Parameter(Mandatory=$true)][ValidateSet('Install','Verify','Start','StartOfficial','Stop')][string]$Action,
  [string]$InstallDir = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $root 'src\integration\simulation-http.js'
$runDir = Join-Path $root '.mr-demo-run'
$record = Join-Path $runDir 'process.json'
$manifest = Join-Path $root 'MANIFEST.sha256'
function Verify-Files([string]$dir) {
  $mf = Join-Path $dir 'MANIFEST.sha256'
  if (!(Test-Path -LiteralPath $mf -PathType Leaf)) { throw 'Use the extracted candidate ZIP (manifest required).' }
  foreach ($line in Get-Content -LiteralPath $mf) {
    if ($line -notmatch '^([a-f0-9]{64})  ([A-Za-z0-9_./-]+)$') { throw 'Invalid manifest.' }
    $expected = $Matches[1]; $relative = $Matches[2]
    if ($relative.StartsWith('/') -or $relative.Split('/') -contains '..') { throw 'Unsafe manifest path.' }
    $file = Join-Path $dir $relative
    if (!(Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) { throw "Missing or changed file: $relative" }
  }
}
function Verify-Node {
  $node = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
  $version = & $node --version
  if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v(\d+)\.') { throw 'Cannot verify Node.js.' }
  if ([int]$Matches[1] -lt 22) { throw 'Node.js 22 or newer is required. No tools are installed automatically.' }
  return $node
}
function Owned-Process {
  if (!(Test-Path -LiteralPath $record)) { return $null }
  $meta = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
  $p = Get-Process -Id ([int]$meta.pid) -ErrorAction SilentlyContinue
  if (!$p) { return $null }
  if ($p.StartTime.ToUniversalTime().Ticks.ToString() -ne [string]$meta.startedTicks) { throw 'PID was reused; refusing to stop an unrelated process.' }
  $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)"
  if (!$cim -or $cim.CommandLine -notlike ('*"' + $entry + '"*') -or $cim.CommandLine -notmatch '(?:^|\s)--simulation(?:\s|$)') { throw 'Process identity could not be verified.' }
  return $p
}
if ($Action -eq 'Install') {
  Verify-Files $root; $null = Verify-Node
  $isolatedMarker = Join-Path $root '.mr-collaborator-isolated'
  $dest = if ($InstallDir) { $InstallDir } elseif ($env:MR_INSTALL_DIR) { $env:MR_INSTALL_DIR } elseif (Test-Path -LiteralPath $isolatedMarker) { $root } else { Join-Path $env:LOCALAPPDATA 'MR AUTOPOST CLOUD\app' }
  if ($root.TrimEnd('\') -ieq $dest) { Write-Host 'Already extracted at the requested location.'; exit 0 }
  if (Test-Path -LiteralPath $dest) {
    if (!(Test-Path -LiteralPath (Join-Path $dest 'MANIFEST.sha256'))) { throw 'Destination already exists; refusing to overwrite.' }
    if ((Get-FileHash -LiteralPath $manifest).Hash -ne (Get-FileHash -LiteralPath (Join-Path $dest 'MANIFEST.sha256')).Hash) { throw 'Different package at destination; refusing to overwrite.' }
    Verify-Files $dest; Write-Host 'Same package already installed.'; exit 0
  }
  New-Item -ItemType Directory -Path $dest | Out-Null
  foreach ($line in Get-Content -LiteralPath $manifest) {
    $rel = ($line -split '  ',2)[1]
    $target = Join-Path $dest $rel
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $root $rel) -Destination $target
  }
  Copy-Item -LiteralPath $manifest -Destination (Join-Path $dest 'MANIFEST.sha256')
  Verify-Files $dest
  Write-Host "Installed simulation candidate at $dest"
  exit 0
}
if ($Action -eq 'Stop') {
  $p = Owned-Process
  if ($p) { Stop-Process -InputObject $p -ErrorAction Stop }
  if (Test-Path -LiteralPath $record) { Remove-Item -LiteralPath $record -Force }
  Write-Host 'Simulation stopped (no other programs affected).'
  exit 0
}
Verify-Files $root
$node = Verify-Node
if ($Action -eq 'Verify') {
  & $node --check $entry
  if ($LASTEXITCODE -ne 0) { throw 'Syntax validation failed.' }
  Write-Host 'Files and Node.js verified. Simulation only.'
  exit 0
}
$p = Owned-Process
if ($p) {
  $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)"
  $official = $cim.CommandLine -match '(?:^|\s)--local-caption-upload(?:\s|$)'
  if ($official -ne ($Action -eq 'StartOfficial')) { throw 'Different mode running. Execute DETENER.bat before switching.' }
  Start-Process 'http://127.0.0.1:4173'
  exit 0
}
New-Item -ItemType Directory -Path $runDir -Force | Out-Null
if (Test-Path -LiteralPath $record) { Remove-Item -LiteralPath $record -Force }
$env:PORT = '4173'
$argsNode = '"' + $entry + '" --simulation'
if ($Action -eq 'StartOfficial') { $argsNode += ' --local-account-check --local-caption-upload' }
# Windows DPAPI CurrentUser protects the vault master, separate from the portable package.
try {
  if ($Action -eq 'StartOfficial') {
    $isolatedMarker = Join-Path $root '.mr-collaborator-isolated'
    $vaultDir = if ($env:MR_VAULT_DIR) { $env:MR_VAULT_DIR } elseif (Test-Path -LiteralPath $isolatedMarker) { Join-Path $root '.runtime\credentials' } else { Join-Path $env:LOCALAPPDATA 'MR AUTOPOST CLOUD\credentials' }
    New-Item -ItemType Directory -Path $vaultDir -Force | Out-Null
    $protectedKey = Join-Path $vaultDir 'master.dpapi'
    $env:MR_VAULT_PATH = Join-Path $vaultDir 'connections.enc'
    if (!(Test-Path -LiteralPath $protectedKey)) {
      if (Test-Path -LiteralPath $env:MR_VAULT_PATH) { throw 'Credential vault master is missing. Refusing overwrite.' }
      $bytes = New-Object byte[] 32
      $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
      try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
      $hex = -join ($bytes | ForEach-Object { $_.ToString('x2') })
      $protected = ConvertFrom-SecureString (ConvertTo-SecureString $hex -AsPlainText -Force)
      $protected | Set-Content -LiteralPath $protectedKey -Encoding ASCII -NoNewline
      [Array]::Clear($bytes,0,$bytes.Length)
      $hex = $null
    }
    $secret = ConvertTo-SecureString (Get-Content -LiteralPath $protectedKey -Raw)
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    try { $env:MR_VAULT_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secret.Dispose() }
  }
  $p = Start-Process -FilePath $node -ArgumentList $argsNode -WorkingDirectory $root -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runDir 'stdout.log') -RedirectStandardError (Join-Path $runDir 'stderr.log')
} finally {
  Remove-Item Env:MR_VAULT_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:MR_VAULT_PATH -ErrorAction SilentlyContinue
}
$meta = @{pid=$p.Id;startedTicks=$p.StartTime.ToUniversalTime().Ticks.ToString()}
$meta | ConvertTo-Json -Compress | Set-Content -LiteralPath $record -Encoding ASCII
try {
  $ready = $false
  for ($i=0;$i -lt 15;$i++) {
    if ($p.HasExited) { throw 'Node process exited. See stderr.log.' }
    try {
      $response = Invoke-RestMethod -Uri 'http://127.0.0.1:4173/api/v1/demo/bootstrap' -TimeoutSec 2
      if ($response.mode -eq 'simulation' -and $response.authenticated -eq $false -and !$p.HasExited) { $ready=$true; break }
    } catch { }
    Start-Sleep -Milliseconds 200
  }
  if (!$ready) { throw 'Simulation did not respond.' }
} catch {
  if (!$p.HasExited) { Stop-Process -InputObject $p -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $record -Force -ErrorAction SilentlyContinue
  throw
}
if ($Action -eq 'StartOfficial') { Write-Host 'LOCAL OFFICIAL CHECK + EXPLICIT YOUTUBE SRT TEST - http://127.0.0.1:4173' } else { Write-Host 'SIMULATION ONLY - http://127.0.0.1:4173' }
Start-Process 'http://127.0.0.1:4173'
