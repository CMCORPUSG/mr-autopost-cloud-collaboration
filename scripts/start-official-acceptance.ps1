param([ValidateSet('Check','ReadOnly','Publish')][string]$Mode='Check')
# Windows local Git checkout. Never overwrite an existing credential master or ledger.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
function Get-Plain([Security.SecureString]$value) {
  $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($value)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
function New-Hex {
  $bytes=New-Object byte[] 32
  $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes); return (-join ($bytes | ForEach-Object { $_.ToString('x2') })) }
  finally { $rng.Dispose(); [Array]::Clear($bytes,0,$bytes.Length) }
}
$remote=& git remote get-url origin
if($LASTEXITCODE -ne 0 -or !$remote) { throw 'Use a valid Git repository checkout.' }
$dirty=& git status --porcelain --untracked-files=no
if($LASTEXITCODE -ne 0 -or $dirty) { throw 'Tracked local changes exist. Refusing to overwrite or run a modified candidate.' }
$node=(Get-Command node.exe -CommandType Application).Source
$version=& $node --version
if($version -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) { throw 'Node.js 22+ is required.' }
Write-Host "Node: $version"
Write-Host ('Commit: '+(& git rev-parse HEAD))
$busy=Get-NetTCPConnection -LocalPort 4173 -State Listen -ErrorAction SilentlyContinue
Write-Host ('Local port 4173 busy: '+[bool]$busy)
Get-Service | Where-Object {$_.Name -match 'mysql|mariadb'} | Select-Object Name,Status | Format-Table -AutoSize | Out-Host
$isolatedMarker=Join-Path $root '.mr-collaborator-isolated'
$vaultDir=if($env:MR_VAULT_DIR){$env:MR_VAULT_DIR}elseif(Test-Path -LiteralPath $isolatedMarker){Join-Path $root '.runtime\credentials'}else{Join-Path $env:LOCALAPPDATA 'MR AUTOPOST CLOUD\credentials'}
$vaultPath=Join-Path $vaultDir 'connections.enc'
$master=Join-Path $vaultDir 'master.dpapi'
$hmacPath=Join-Path $vaultDir 'publishing-hmac.dpapi'
if(!(Test-Path -LiteralPath $master) -or !(Test-Path -LiteralPath $vaultPath)) {
  throw 'Existing DPAPI vault not found. No credential was changed.'
}
$password=$null
$owner=$null
try {
  $secureMaster=ConvertTo-SecureString (Get-Content -LiteralPath $master -Raw)
  try { $env:MR_VAULT_KEY=Get-Plain $secureMaster } finally { $secureMaster.Dispose() }
  $env:MR_VAULT_PATH=$vaultPath
  $env:PORT='4173'
  if($Mode -eq 'Check') {
    & $node scripts/official-preflight.mjs
    if($LASTEXITCODE -ne 0) { throw 'Vault check failed.' }
    return
  }
  if($busy) { throw 'Port 4173 is busy. Stop only the existing MR AUTOPOST instance first.' }
  if($Mode -eq 'Publish') {
    if(!(Test-Path -LiteralPath (Join-Path $root 'node_modules\mysql2\package.json'))) {
      & npm.cmd ci --ignore-scripts --include=dev
      if($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
    }
    $port=Read-Host 'Local MySQL port [3306]'
    if(!$port){$port='3306'}
    if($port -notmatch '^\d{1,5}$' -or [int]$port -lt 1 -or [int]$port -gt 65535){throw 'Invalid MySQL port.'}
    $user=Read-Host 'MySQL user for mr_autopost_cloud_acceptance'
    if(!$user){throw 'MySQL user required.'}
    $password=Read-Host 'MySQL password (hidden)' -AsSecureString
    $env:MYSQL_URL='mysql://'+[Uri]::EscapeDataString($user)+':'+[Uri]::EscapeDataString((Get-Plain $password))+'@127.0.0.1:'+$port+'/mr_autopost_cloud_acceptance'
    $env:MR_PUBLISH_HMAC_EXISTS=if(Test-Path -LiteralPath $hmacPath){'1'}else{'0'}
    & $node scripts/official-preflight.mjs --publish
    if($LASTEXITCODE -ne 0){throw 'Publication preflight failed. No provider was called.'}
    $owner=Read-Host 'Choose owner approval secret (32+ characters, hidden; use the same in the app)' -AsSecureString
    $env:MR_PUBLISH_OWNER_SECRET=Get-Plain $owner
    if($env:MR_PUBLISH_OWNER_SECRET.Length -lt 32){throw 'Owner approval secret too short.'}
    if(!(Test-Path -LiteralPath $hmacPath)){
      $new=ConvertTo-SecureString (New-Hex) -AsPlainText -Force
      try {
        $protected=ConvertFrom-SecureString $new
        # Exclusive create: never overwrite an existing key.
        $file=[IO.File]::Open($hmacPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try { $bytes=[Text.Encoding]::ASCII.GetBytes($protected);$file.Write($bytes,0,$bytes.Length) } finally {$file.Dispose()}
      } finally {$new.Dispose()}
    }
    $protectedHmac=ConvertTo-SecureString (Get-Content -LiteralPath $hmacPath -Raw)
    try {$env:MR_PUBLISH_HMAC_KEY=Get-Plain $protectedHmac} finally {$protectedHmac.Dispose()}
    if($env:MR_PUBLISH_HMAC_KEY -notmatch '^[a-f0-9]{64}$'){throw 'Existing HMAC key is invalid; refusing replacement.'}
    Write-Host 'Open http://127.0.0.1:4173. No upload begins without your explicit approval in the app.'
    & $node src/integration/simulation-http.js --simulation --local-account-check --local-official-publishing
  } else {
    & $node scripts/official-preflight.mjs
    if($LASTEXITCODE -ne 0){throw 'Vault check failed.'}
    Write-Host 'Open http://127.0.0.1:4173. Read-only account verification; publishing disabled.'
    & $node src/integration/simulation-http.js --simulation --local-account-check
  }
  if($LASTEXITCODE -ne 0){throw 'Local server stopped with an error.'}
} finally {
  if($password){$password.Dispose()}
  if($owner){$owner.Dispose()}
  'MYSQL_URL','MR_VAULT_KEY','MR_VAULT_PATH','MR_PUBLISH_HMAC_EXISTS','MR_PUBLISH_HMAC_KEY','MR_PUBLISH_OWNER_SECRET','PORT' | ForEach-Object {Remove-Item "Env:$_" -ErrorAction SilentlyContinue}
}
