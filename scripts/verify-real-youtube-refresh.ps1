param([Parameter(Mandatory=$true)][ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$ChannelId)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
# Refuse to access the vault while any candidate server may still be running.
$servers=Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*simulation-http.js*' }
if($servers){throw 'Stop the MR AUTOPOST CLOUD server before testing.'}
$isolatedMarker=Join-Path $root '.mr-collaborator-isolated'
$vaultDir=if($env:MR_VAULT_DIR){$env:MR_VAULT_DIR}elseif(Test-Path -LiteralPath $isolatedMarker){Join-Path $root '.runtime\credentials'}else{Join-Path $env:LOCALAPPDATA 'MR AUTOPOST CLOUD\credentials'}
$protectedKey=Join-Path $vaultDir 'master.dpapi'
$vaultFile=Join-Path $vaultDir 'connections.enc'
if(!(Test-Path -LiteralPath $protectedKey) -or !(Test-Path -LiteralPath $vaultFile)){throw 'Existing vault required; no vault will be created.'}
$node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
$secret=ConvertTo-SecureString (Get-Content -LiteralPath $protectedKey -Raw)
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
  $env:MR_VAULT_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  $env:MR_VAULT_PATH=$vaultFile
  foreach($phase in 1,2){
    Write-Host "Live Google refresh, fresh Node process $phase/2"
    & $node (Join-Path $PSScriptRoot 'verify-real-youtube-refresh.js') $ChannelId
    if($LASTEXITCODE -ne 0){throw 'Live refresh failed; acceptance remains pending.'}
  }
  Write-Host 'Two real refreshes with vault reopen passed. Restart the official app and verify its connection card separately.'
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $secret.Dispose()
  Remove-Item Env:MR_VAULT_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:MR_VAULT_PATH -ErrorAction SilentlyContinue
}
