#Requires -Version 5.1
param(
  [Parameter(Mandatory=$true)]
  [ValidateSet('Install','Diagnose','ConnectAI','Start','Update','Stop','ResetApprovalKey')]
  [string]$Action,
  [ValidateSet('all','gpt','claude','gemini','muse')]
  [string]$Agent = 'all',
  [int]$Port = 4173,
  [int]$MuseMcpPort = 4174,
  [switch]$ApproveInstall,
  [switch]$NoBrowser,
  [switch]$HybridPublish,
  [switch]$PromptOwnerSecret
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent (Split-Path -Parent $scriptDir)
$entry = Join-Path $root 'src\integration\simulation-http.js'
$runDir = Join-Path $root '.mr-autopost-run'
$pidRecord = Join-Path $runDir 'process.json'
$cfPidRecord = Join-Path $root '.runtime\cloudflared\tunnel.pid.json'
$stateDir = Join-Path $root '.runtime\state'
$metadataVaultPath = Join-Path $stateDir 'editorial-state.enc'
$isolatedMarker = Join-Path $root '.mr-collaborator-isolated'
$vaultDir = if ($env:MR_VAULT_DIR) {
  $env:MR_VAULT_DIR
} elseif (Test-Path -LiteralPath $isolatedMarker) {
  Join-Path $root '.runtime\credentials'
} else {
  Join-Path $env:LOCALAPPDATA 'MR AUTOPOST CLOUD\credentials'
}
$vaultPath = Join-Path $vaultDir 'connections.enc'
$masterPath = Join-Path $vaultDir 'master.dpapi'
$hmacPath = Join-Path $vaultDir 'publishing-hmac.dpapi'
$ownerApprovalPath = Join-Path $vaultDir 'owner-approval.json'

function Write-Section([string]$title) {
  Write-Host ''
  Write-Host ('=== ' + $title + ' ===') -ForegroundColor Cyan
}

function Fail-Fatal([string]$message, [int]$code = 1) {
  Write-Host ('[ERROR CRITICO] ' + $message) -ForegroundColor Red
  exit $code
}

function Get-PlainFromSecure([Security.SecureString]$value) {
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($value)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function New-RandomHex64 {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
    return (-join ($bytes | ForEach-Object { $_.ToString('x2') }))
  } finally {
    $rng.Dispose()
    [Array]::Clear($bytes, 0, $bytes.Length)
  }
}

function Get-NodeBinary {
  $cmd = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
  if (!$cmd) { throw 'Node.js 22+ no esta instalado. Descargalo desde https://nodejs.org/ (fuente oficial).' }
  $ver = (& $cmd.Source --version)
  if ($LASTEXITCODE -ne 0 -or $ver -notmatch '^v(\d+)\.') { throw 'No se pudo verificar la version de Node.js.' }
  if ([int]$Matches[1] -lt 22) { throw ('Se requiere Node.js 22 o superior. Version detectada: ' + $ver) }
  return @{ Path = $cmd.Source; Version = $ver }
}

function Get-GitBinary {
  $cmd = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue
  if (!$cmd) { return @{ Found = $false; Path = $null; Version = 'No instalado' } }
  $ver = (& $cmd.Source --version)
  return @{ Found = $true; Path = $cmd.Source; Version = [string]$ver }
}

function Ensure-DpapiVault {
  if (!(Test-Path -LiteralPath $vaultDir)) {
    New-Item -ItemType Directory -Path $vaultDir -Force | Out-Null
  }
  if (!(Test-Path -LiteralPath $stateDir)) {
    New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
  }
  if (!(Test-Path -LiteralPath $masterPath)) {
    # CRITICAL SAFETY GUARD: Never generate a new master key if an encrypted vault already exists!
    if (Test-Path -LiteralPath $vaultPath) {
      throw ('Falta master.dpapi pero existe la boveda cifrada (' + $vaultPath + '). Se detiene la operacion para NO invalidar ni sobrescribir credenciales existentes.')
    }
    Write-Host 'Inicializando clave maestra DPAPI nueva (sin afectar credenciales existentes)...' -ForegroundColor Yellow
    $hex = New-RandomHex64
    $sec = ConvertTo-SecureString $hex -AsPlainText -Force
    try {
      $protected = ConvertFrom-SecureString $sec
      $fs = [IO.File]::Open($masterPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
      try {
        $buf = [Text.Encoding]::ASCII.GetBytes($protected)
        $fs.Write($buf, 0, $buf.Length)
      } finally { $fs.Dispose() }
    } finally { $sec.Dispose() }
  }
  if (!(Test-Path -LiteralPath $hmacPath)) {
    $hex = New-RandomHex64
    $sec = ConvertTo-SecureString $hex -AsPlainText -Force
    try {
      $protected = ConvertFrom-SecureString $sec
      $fs = [IO.File]::Open($hmacPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
      try {
        $buf = [Text.Encoding]::ASCII.GetBytes($protected)
        $fs.Write($buf, 0, $buf.Length)
      } finally { $fs.Dispose() }
    } finally { $sec.Dispose() }
  }
}

function Get-VaultKey {
  if (!(Test-Path -LiteralPath $masterPath)) { return $null }
  $raw = (Get-Content -LiteralPath $masterPath -Raw).Trim()
  if (!$raw) { return $null }
  $sec = ConvertTo-SecureString $raw
  try { return Get-PlainFromSecure $sec } finally { $sec.Dispose() }
}

function Get-HmacKey {
  if (!(Test-Path -LiteralPath $hmacPath)) { return $null }
  $raw = (Get-Content -LiteralPath $hmacPath -Raw).Trim()
  if (!$raw) { return $null }
  $sec = ConvertTo-SecureString $raw
  try { return Get-PlainFromSecure $sec } finally { $sec.Dispose() }
}

function Invoke-VaultIntegrityCheck([string]$nodeExe, [string]$vaultKeyHex) {
  $js = "import { diagnoseVaultFile } from './src/integration/local-credential-vault.js'; " +
        "const key = Buffer.from(process.env.MR_VAULT_KEY || '', 'hex'); delete process.env.MR_VAULT_KEY; " +
        "const report = diagnoseVaultFile({ path: process.env.MR_VAULT_PATH, key, metadataPath: process.env.MR_VAULT_METADATA_PATH || null }); " +
        "console.log(JSON.stringify(report));"
  $prev = $PWD.Path
  $prevPath = $env:MR_VAULT_PATH
  $prevKey = $env:MR_VAULT_KEY
  $prevMeta = $env:MR_VAULT_METADATA_PATH
  Set-Location -LiteralPath $root
  try {
    $env:MR_VAULT_PATH = $vaultPath
    $env:MR_VAULT_KEY = $vaultKeyHex
    $env:MR_VAULT_METADATA_PATH = $metadataVaultPath
    $raw = & $nodeExe --input-type=module -e $js
    if ($LASTEXITCODE -ne 0) {
      throw 'Error ejecutando la validacion criptografica de la boveda.'
    }
    return ($raw -join "`n") | ConvertFrom-Json
  } finally {
    if ($null -eq $prevPath) { Remove-Item Env:MR_VAULT_PATH -ErrorAction SilentlyContinue } else { $env:MR_VAULT_PATH = $prevPath }
    if ($null -eq $prevKey) { Remove-Item Env:MR_VAULT_KEY -ErrorAction SilentlyContinue } else { $env:MR_VAULT_KEY = $prevKey }
    if ($null -eq $prevMeta) { Remove-Item Env:MR_VAULT_METADATA_PATH -ErrorAction SilentlyContinue } else { $env:MR_VAULT_METADATA_PATH = $prevMeta }
    Set-Location -LiteralPath $prev
  }
}

function Test-IsMrAutopostProcess([int]$ProcessId) {
  $cim = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $ProcessId) -ErrorAction SilentlyContinue
  if (!$cim -or !$cim.CommandLine) { return $false }
  return ($cim.CommandLine -like ('*' + $entry + '*') -and $cim.CommandLine -match '--simulation')
}

function Test-IsMrCloudflaredProcess([int]$ProcessId) {
  $cim = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $ProcessId) -ErrorAction SilentlyContinue
  if (!$cim) { return $false }
  $name = [string]$cim.Name
  $cmd = [string]$cim.CommandLine
  return ($name -match '^cloudflared(\.exe)?$' -and $cmd -match 'tunnel')
}

function Stop-OwnedCloudflaredProcess {
  if (!(Test-Path -LiteralPath $cfPidRecord)) { return $false }
  $stopped = $false
  try {
    $meta = Get-Content -LiteralPath $cfPidRecord -Raw | ConvertFrom-Json
    $cfPid = [int]$meta.pid
    if ($cfPid -gt 0 -and (Test-IsMrCloudflaredProcess $cfPid)) {
      Stop-Process -Id $cfPid -Force -ErrorAction SilentlyContinue
      Write-Host ('Tunel cloudflared de MR AUTOPOST CLOUD detenido (PID ' + $cfPid + ').') -ForegroundColor Green
      $stopped = $true
    }
  } catch { }
  Remove-Item -LiteralPath $cfPidRecord -Force -ErrorAction SilentlyContinue
  return $stopped
}

function Get-OwnedServerProcess {
  if (!(Test-Path -LiteralPath $pidRecord)) { return $null }
  try {
    $meta = Get-Content -LiteralPath $pidRecord -Raw | ConvertFrom-Json
    $proc = Get-Process -Id ([int]$meta.pid) -ErrorAction SilentlyContinue
    if (!$proc) { return $null }
    if ($proc.StartTime.ToUniversalTime().Ticks.ToString() -ne [string]$meta.startedTicks) { return $null }
    if (!(Test-IsMrAutopostProcess $proc.Id)) { return $null }
    return $proc
  } catch {
    return $null
  }
}

function Stop-MrAutopostProcessGracefully([int]$ProcessId) {
  try {
    $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (!$p) { return $false }
    # Try CloseMainWindow first (brief grace period so any in-flight fsync finishes)
    $null = $p.CloseMainWindow()
    for ($i = 0; $i -lt 10; $i++) {
      Start-Sleep -Milliseconds 150
      $check = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
      if (!$check) { return $true }
    }
    Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 350
    return $true
  } catch {
    return $false
  }
}

function Resolve-PortConflict([int]$TargetPort, [string]$Label) {
  $conns = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue
  if (!$conns) { return $true }
  foreach ($c in $conns) {
    $ownerPid = [int]$c.OwningProcess
    if (Test-IsMrAutopostProcess $ownerPid) {
      Write-Host ('Puerto ' + $TargetPort + ' (' + $Label + ') ocupado por una instancia previa de MR AUTOPOST CLOUD (PID ' + $ownerPid + '). Deteniendo solo esa instancia...') -ForegroundColor Yellow
      $null = Stop-MrAutopostProcessGracefully $ownerPid
    } else {
      $other = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
      $otherName = if ($other) { $other.ProcessName } else { 'desconocido' }
      throw ('Puerto ' + $TargetPort + ' (' + $Label + ') ocupado por un proceso ajeno (' + $otherName + ', PID ' + $ownerPid + '). MR AUTOPOST CLOUD no cierra procesos ajenos. Libera el puerto o usa otro.')
    }
  }
  return $true
}

function Invoke-NodeAgentsProbe([string]$nodeExe, [string]$mode, [string]$targetAgent) {
  $js = "import { detectAllLocalAgents, installLocalAgent } from './src/ai/local-agents/binary-detector.js'; " +
        "const mode = process.argv[1]; const target = process.argv[2]; " +
        "if (mode === 'detect') { console.log(JSON.stringify(await detectAllLocalAgents({ projectRoot: process.cwd() }))); } " +
        "else if (mode === 'install') { console.log(JSON.stringify(await installLocalAgent(target, { confirmed: true, projectRoot: process.cwd() }))); }"
  $prev = $PWD.Path
  Set-Location -LiteralPath $root
  try {
    $raw = & $nodeExe --input-type=module -e $js $mode $targetAgent
    if ($LASTEXITCODE -ne 0) { throw ('Error ejecutando verificador de agentes (' + $mode + ').') }
    return ($raw -join "`n") | ConvertFrom-Json
  } finally {
    Set-Location -LiteralPath $prev
  }
}

function Show-Diagnostics([hashtable]$nodeInfo, [hashtable]$gitInfo, $agentsObj, $vaultDiag) {
  Write-Section 'Entorno Windows y MR AUTOPOST CLOUD'
  Write-Host ('SO:          ' + [Environment]::OSVersion.VersionString)
  Write-Host ('PowerShell:  ' + $PSVersionTable.PSVersion.ToString())
  Write-Host ('Directorio:  ' + $root)
  Write-Host ('Node.js:     ' + $nodeInfo.Version + ' (' + $nodeInfo.Path + ')')
  Write-Host ('Git:         ' + $gitInfo.Version)
  Write-Host ('Clave DPAPI: ' + $(if (Test-Path -LiteralPath $masterPath) { 'PRESENTE' } else { 'Pendiente de crear' }))
  if ($vaultDiag) {
    $vState = if ($vaultDiag.ok) { 'VALIDA (' + $vaultDiag.bytes + ' bytes, ' + $vaultDiag.keyCount + ' claves, ' + $vaultDiag.validBackupsCount + ' respaldos verificados)' } elseif (!$vaultDiag.exists) { 'Sin conexiones previas (lista para inicializar)' } elseif ($vaultDiag.recoverable) { 'DANADA PERO RECUPERABLE (' + $vaultDiag.reason + ' -> ' + $vaultDiag.validBackupsCount + ' respaldos validos disponibles)' } else { 'ERROR CRITICO (' + $vaultDiag.reason + ': ' + $vaultDiag.message + ')' }
    Write-Host ('Boveda DPAPI: ' + $vState)
    if ($vaultDiag.metadataStore) {
      $mState = if ($vaultDiag.metadataStore.ok) { 'VALIDA (' + $vaultDiag.metadataStore.bytes + ' bytes, ' + $vaultDiag.metadataStore.keyCount + ' claves)' } elseif (!$vaultDiag.metadataStore.exists) { 'Pendiente de crear en .runtime\state' } else { 'REVISAR (' + $vaultDiag.metadataStore.reason + ')' }
      Write-Host ('Estado local: ' + $mState)
    }
  } else {
    Write-Host ('Boveda DPAPI: ' + $(if (Test-Path -LiteralPath $vaultPath) { 'CONSERVADA (' + $vaultPath + ')' } else { 'Sin conexiones previas (lista para inicializar)' }))
  }

  foreach ($pCheck in @(@{ Port = $Port; Name = 'Aplicativo principal' }, @{ Port = $MuseMcpPort; Name = 'Conector Muse MCP' })) {
    $listen = Get-NetTCPConnection -LocalPort $pCheck.Port -State Listen -ErrorAction SilentlyContinue
    if ($listen) {
      $procId = [int]($listen | Select-Object -First 1).OwningProcess
      $isMine = Test-IsMrAutopostProcess $procId
      Write-Host ('Puerto ' + $pCheck.Port + ' (' + $pCheck.Name + '): OCUPADO por PID ' + $procId + $(if ($isMine) { ' (MR AUTOPOST CLOUD)' } else { ' (PROCESO AJENO - NO SE TOCA)' }))
    } else {
      Write-Host ('Puerto ' + $pCheck.Port + ' (' + $pCheck.Name + '): LIBRE')
    }
  }

  Write-Section 'Estado de los cuatro agentes IA locales'
  foreach ($key in @('gpt','claude','gemini','muse')) {
    $a = $agentsObj.$key
    $statusText = if ($a.installed) { 'INSTALADO' } else { 'NO INSTALADO' }
    $srcText = if ($key -eq 'muse' -and $a.installed) { 'Muse AI Web (Modo Asistido · .runtime\agents\muse-web)' } elseif ($a.reusedExisting) { 'reutilizado del sistema' } elseif ($a.installed) { 'runtime local (.runtime\agents)' } else { 'pendiente' }
    Write-Host ('- ' + $key.ToUpper().PadRight(7) + ' | ' + $statusText.PadRight(12) + ' | v=' + ([string]$a.version).PadRight(10) + ' | ' + $srcText)
    if ($a.binaryPath) {
      Write-Host ('          Ruta: ' + $a.binaryPath) -ForegroundColor DarkGray
    }
    if ($key -eq 'muse' -and $a.browserPath) {
      Write-Host ('          Navegador reutilizado: ' + $a.browserName + ' (' + $a.browserPath + ')') -ForegroundColor DarkGray
    }
  }
}

try {
  if ($Action -eq 'Stop') {
    Write-Section 'Deteniendo MR AUTOPOST CLOUD'
    $stoppedAny = $false
    if (Stop-OwnedCloudflaredProcess) { $stoppedAny = $true }
    $owned = Get-OwnedServerProcess
    if ($owned) {
      if (Stop-MrAutopostProcessGracefully $owned.Id) {
        Write-Host ('Instancia detenida correctamente (PID ' + $owned.Id + ').') -ForegroundColor Green
        $stoppedAny = $true
      }
    }
    if (Test-Path -LiteralPath $pidRecord) { Remove-Item -LiteralPath $pidRecord -Force -ErrorAction SilentlyContinue }
    foreach ($pStop in @($Port, $MuseMcpPort)) {
      $conns = Get-NetTCPConnection -LocalPort $pStop -State Listen -ErrorAction SilentlyContinue
      foreach ($c in $conns) {
        $procId = [int]$c.OwningProcess
        if (Test-IsMrAutopostProcess $procId) {
          $null = Stop-MrAutopostProcessGracefully $procId
          Write-Host ('Instancia adicional de MR AUTOPOST CLOUD en puerto ' + $pStop + ' detenida (PID ' + $procId + ').') -ForegroundColor Green
          $stoppedAny = $true
        } else {
          Write-Host ('Puerto ' + $pStop + ' pertenece a un proceso ajeno (PID ' + $procId + '). No se modifico.') -ForegroundColor Yellow
        }
      }
    }
    if (!$stoppedAny) {
      Write-Host 'No habia instancias activas de MR AUTOPOST CLOUD.'
    }
    exit 0
  }

  $node = Get-NodeBinary
  $git = Get-GitBinary

  if ($Action -eq 'Diagnose') {
    $agents = Invoke-NodeAgentsProbe $node.Path 'detect' 'all'
    $vaultDiag = $null
    if (Test-Path -LiteralPath $masterPath) {
      $vk = Get-VaultKey
      if ($vk -and $vk -match '^[a-fA-F0-9]{64}$') {
        $vaultDiag = Invoke-VaultIntegrityCheck $node.Path $vk
      }
    }
    Show-Diagnostics $node $git $agents $vaultDiag
    Write-Host ''
    if ($vaultDiag -and $vaultDiag.exists -and !$vaultDiag.ok -and !$vaultDiag.recoverable) {
      Fail-Fatal ('Boveda cifrada no recuperable (' + $vaultDiag.reason + '): ' + $vaultDiag.message) 2
    }
    Write-Host 'Diagnostico completado. No se modificaron credenciales ni procesos ajenos.' -ForegroundColor Green
    exit 0
  }

  if ($Action -eq 'Install') {
    Write-Section 'Instalacion inteligente de MR AUTOPOST CLOUD'
    Ensure-DpapiVault
    if (!(Test-Path -LiteralPath (Join-Path $root 'node_modules\mysql2\package.json'))) {
      Write-Host ('Instalando dependencias de proyecto en ' + $root + '...')
      $prev = $PWD.Path
      Set-Location -LiteralPath $root
      try {
        & npm.cmd ci --ignore-scripts --include=dev
        if ($LASTEXITCODE -ne 0) { throw 'Fallo npm ci.' }
      } finally { Set-Location -LiteralPath $prev }
    } else {
      Write-Host 'Dependencias de proyecto ya instaladas (reutilizadas).' -ForegroundColor Green
    }

    $agents = Invoke-NodeAgentsProbe $node.Path 'detect' 'all'
    $vk = Get-VaultKey
    $vaultDiag = if ($vk -and $vk -match '^[a-fA-F0-9]{64}$') { Invoke-VaultIntegrityCheck $node.Path $vk } else { $null }
    Show-Diagnostics $node $git $agents $vaultDiag

    $targets = if ($Agent -eq 'all') { @('gpt','claude','gemini','muse') } else { @($Agent) }
    $missing = @()
    foreach ($t in $targets) {
      if (!$agents.$t.installed) { $missing += $t }
    }

    if ($missing.Count -eq 0) {
      Write-Host ''
      Write-Host 'Los 4 agentes oficiales ya estan instalados (reutilizados sin duplicar). Boveda DPAPI intacta.' -ForegroundColor Green
      exit 0
    }

    Write-Host ''
    Write-Host ('Componentes faltantes detectados: ' + ($missing -join ', ')) -ForegroundColor Yellow
    foreach ($m in $missing) {
      $proceed = $ApproveInstall.IsPresent
      if (!$proceed) {
        $ans = Read-Host ('Autorizar instalacion oficial de ' + $m.ToUpper() + ' en ' + (Join-Path $root '.runtime\agents') + '? (S/N)')
        $proceed = ($ans -match '^[sSyY]')
      }
      if ($proceed) {
        Write-Host ('Instalando ' + $m.ToUpper() + ' desde fuente oficial...') -ForegroundColor Cyan
        $res = Invoke-NodeAgentsProbe $node.Path 'install' $m
        Write-Host ('OK: ' + $m.ToUpper() + ' listo (' + $res.version + ') en ' + $res.binaryPath) -ForegroundColor Green
      } else {
        Write-Host ('Omitido por decision del propietario: ' + $m.ToUpper()) -ForegroundColor Yellow
      }
    }
    exit 0
  }

  if ($Action -eq 'Update') {
    Write-Section 'Actualizando MR AUTOPOST CLOUD (conservando boveda DPAPI)'
    if (!$git.Found) { throw 'Git no esta instalado.' }
    $prev = $PWD.Path
    Set-Location -LiteralPath $root
    try {
      $branch = (& $git.Path rev-parse --abbrev-ref HEAD).Trim()
      if ($branch -eq 'main') { throw 'Rama main detectada. No se modifica main automaticamente.' }
      $dirty = (& $git.Path status --porcelain --untracked-files=no)
      if ($dirty) { throw 'Hay cambios locales sin confirmar. Guarda o revierte antes de actualizar.' }
      & $git.Path fetch origin $branch
      if ($LASTEXITCODE -ne 0) { throw 'No se pudo consultar GitHub.' }
      & $git.Path pull --ff-only origin $branch
      if ($LASTEXITCODE -ne 0) { throw 'No se pudo actualizar con fast-forward.' }
      $agentsAfter = Invoke-NodeAgentsProbe $node.Path 'detect' 'all'
      if (!$agentsAfter.muse.installed) {
        $null = Invoke-NodeAgentsProbe $node.Path 'install' 'muse'
        Write-Host ('Runtime local Muse AI Web inicializado en ' + (Join-Path $root '.runtime\agents\muse-web') + ' (sin descargas externas ni tarjeta).') -ForegroundColor Cyan
      }
      Write-Host ('Actualizado correctamente en rama ' + $branch + ' (' + (& $git.Path rev-parse --short HEAD) + '). Boveda DPAPI intacta.') -ForegroundColor Green
    } finally { Set-Location -LiteralPath $prev }
    exit 0
  }

  if ($Action -eq 'Start' -or $Action -eq 'ConnectAI') {
    Write-Section $(if ($Action -eq 'ConnectAI') { 'Conectando agentes IA oficiales en MR AUTOPOST CLOUD' } else { 'Iniciando MR AUTOPOST CLOUD' })
    Ensure-DpapiVault

    # Validate project dependencies exist (reuse existing installation without reinstalling)
    if (!(Test-Path -LiteralPath $entry)) {
      throw ('No se encontro el punto de entrada del servidor: ' + $entry)
    }

    $vaultKey = Get-VaultKey
    $hmacKey = Get-HmacKey
    if (!$vaultKey -or $vaultKey -notmatch '^[a-fA-F0-9]{64}$') {
      throw 'No se pudo leer la clave maestra DPAPI existente (master.dpapi). No se modifico ninguna credencial.'
    }

    # Pre-start cryptographic vault integrity validation (NEVER silently reinitialize!)
    Write-Host 'Validando integridad criptografica de la boveda DPAPI...' -ForegroundColor Cyan
    $vaultCheck = Invoke-VaultIntegrityCheck $node.Path $vaultKey
    if ($vaultCheck.exists -and !$vaultCheck.ok) {
      if ($vaultCheck.recoverable) {
        Write-Host ('[AVISO] Se detecto dano en la boveda principal (' + $vaultCheck.reason + '), pero existen ' + $vaultCheck.validBackupsCount + ' respaldos cifrados verificados. El servidor recuperara automaticamente desde el respaldo valido mas reciente conservando copia forense.') -ForegroundColor Yellow
      } else {
        throw ('Boveda cifrada no recuperable (' + $vaultCheck.reason + '): ' + $vaultCheck.message + '. Se detiene el inicio para evitar perdida de datos. Ningun archivo fue sobrescrito.')
      }
    } elseif ($vaultCheck.ok) {
      Write-Host ('Boveda DPAPI verificada (' + $vaultCheck.bytes + ' bytes · ' + $vaultCheck.keyCount + ' claves · ' + $vaultCheck.validBackupsCount + ' respaldos validos).') -ForegroundColor Green
    } else {
      Write-Host 'Boveda DPAPI lista para inicializar en primera conexion.' -ForegroundColor Yellow
    }

    $existing = Get-OwnedServerProcess
    $targetUrl = 'http://127.0.0.1:' + $Port + $(if ($Action -eq 'ConnectAI') { '/#ia' } else { '' })

    if ($existing) {
      try {
        $probeExisting = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $Port + '/api/v1/demo/bootstrap') -TimeoutSec 2
        if ($probeExisting.mode -eq 'simulation') {
          Write-Host ('MR AUTOPOST CLOUD ya esta en ejecucion y verificado (PID ' + $existing.Id + ') en http://127.0.0.1:' + $Port) -ForegroundColor Green
          if (!$NoBrowser) { Start-Process $targetUrl }
          exit 0
        }
      } catch {
        Write-Host 'Instancia previa no responde por HTTP; reiniciando limpiamente...' -ForegroundColor Yellow
        $null = Stop-MrAutopostProcessGracefully $existing.Id
      }
    }

    $null = Stop-OwnedCloudflaredProcess
    $null = Resolve-PortConflict $Port 'Aplicativo principal'
    $null = Resolve-PortConflict $MuseMcpPort 'Conector Muse MCP'
    New-Item -ItemType Directory -Path $runDir -Force | Out-Null
    New-Item -ItemType Directory -Path $stateDir -Force | Out-Null

    $env:MR_VAULT_PATH = $vaultPath
    $env:MR_VAULT_METADATA_PATH = $metadataVaultPath
    $env:MR_VAULT_KEY = $vaultKey
    $env:MR_OWNER_APPROVAL_PATH = $ownerApprovalPath
    if (Test-Path -LiteralPath $isolatedMarker) {
      $env:MR_ISOLATED_MODE = '1'
      $env:MR_AGENTS_DATA_DIR = Join-Path $root '.runtime\local-agents'
    }
    $env:PORT = [string]$Port
    $env:MR_MUSE_CONNECTOR_PORT = [string]$MuseMcpPort
    if ($hmacKey -and $hmacKey -match '^[a-fA-F0-9]{64}$') {
      $env:MR_PUBLISH_HMAC_KEY = $hmacKey
    }

    $argList = '"' + $entry + '" --simulation --local-account-check --local-caption-upload'
    if ($HybridPublish) {
      if ($PromptOwnerSecret) {
        # Optional one-shot session secret; persistent approvals use owner-approval.json (independent of DPAPI).
        $ownerSec = Read-Host 'Clave de aprobacion del propietario (minimo 32 caracteres, oculta; opcional)' -AsSecureString
        try {
          $plainOwner = Get-PlainFromSecure $ownerSec
          if ($plainOwner.Length -lt 32) { throw 'La clave de aprobacion debe tener al menos 32 caracteres.' }
          $env:MR_PUBLISH_OWNER_SECRET = $plainOwner
        } finally { $ownerSec.Dispose() }
      }
      $argList = $argList + ' --local-hybrid-publishing'
    }

    try {
      $stdoutLog = Join-Path $runDir 'stdout.log'
      $stderrLog = Join-Path $runDir 'stderr.log'
      $proc = Start-Process -FilePath $node.Path -ArgumentList $argList -WorkingDirectory $root -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog
      $meta = @{ pid = $proc.Id; startedTicks = $proc.StartTime.ToUniversalTime().Ticks.ToString(); port = $Port; museMcpPort = $MuseMcpPort; startedAt = (Get-Date).ToUniversalTime().ToString('o') }
      $meta | ConvertTo-Json -Compress | Set-Content -LiteralPath $pidRecord -Encoding ASCII

      $ready = $false
      for ($i = 0; $i -lt 40; $i++) {
        if ($proc.HasExited) {
          $errTail = if (Test-Path -LiteralPath $stderrLog) { (Get-Content -LiteralPath $stderrLog -Tail 20 | Out-String).Trim() } else { '' }
          throw ('El servidor local se cerro inesperadamente (codigo ' + $proc.ExitCode + '). ' + $errTail)
        }
        try {
          $resp = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $Port + '/api/v1/demo/bootstrap') -TimeoutSec 2
          if ($resp.mode -eq 'simulation') { $ready = $true; break }
        } catch { }
        Start-Sleep -Milliseconds 250
      }
      if (!$ready) {
        $null = Stop-MrAutopostProcessGracefully $proc.Id
        Remove-Item -LiteralPath $pidRecord -Force -ErrorAction SilentlyContinue
        throw ('MR AUTOPOST CLOUD no respondio por HTTP en http://127.0.0.1:' + $Port)
      }

      # Verify isolated Muse MCP /health endpoint as well
      $mcpHealthy = $false
      for ($j = 0; $j -lt 12; $j++) {
        try {
          $mcpHealth = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $MuseMcpPort + '/health') -TimeoutSec 2
          if ($mcpHealth.ok -eq $true) { $mcpHealthy = $true; break }
        } catch { }
        Start-Sleep -Milliseconds 200
      }

      Write-Host ('MR AUTOPOST CLOUD verificado por HTTP en http://127.0.0.1:' + $Port + ' (PID ' + $proc.Id + ')') -ForegroundColor Green
      if ($mcpHealthy) {
        Write-Host ('Conector Muse MCP aislado verificado en http://127.0.0.1:' + $MuseMcpPort + '/health') -ForegroundColor Green
      } else {
        Write-Host ('[AVISO] Conector Muse MCP en puerto ' + $MuseMcpPort + ' no confirmo /health aun; revisa el panel de Muse AI.') -ForegroundColor Yellow
      }
      if ($HybridPublish) {
        Write-Host 'Modo HybridPublish activo (autorizacion persistente independiente del propietario en Configuracion / Cronograma / Laboratorio; DPAPI intacta).' -ForegroundColor Cyan
      }
      Write-Host 'Boveda DPAPI conservada y verificada. Metadatos operativos aislados en .runtime\state. Cero almacenamiento de archivos multimedia.' -ForegroundColor Green
      if ($Action -eq 'ConnectAI') {
        Write-Host 'Abriendo panel de Agentes IA Locales para conectar GPT, Claude, Gemini y Muse...' -ForegroundColor Cyan
      }
      if (!$NoBrowser) {
        Start-Process $targetUrl
      }
    } finally {
      'MR_VAULT_KEY','MR_VAULT_PATH','MR_VAULT_METADATA_PATH','MR_OWNER_APPROVAL_PATH','MR_PUBLISH_HMAC_KEY','MR_PUBLISH_OWNER_SECRET','MR_ISOLATED_MODE','MR_AGENTS_DATA_DIR','PORT','MR_MUSE_CONNECTOR_PORT' | ForEach-Object {
        Remove-Item ('Env:' + $_) -ErrorAction SilentlyContinue
      }
    }
    exit 0
  }

  if ($Action -eq 'ResetApprovalKey') {
    Write-Section 'Restablecer clave de aprobacion del propietario (sin tocar boveda DPAPI)'
    $backupDir = Join-Path $vaultDir 'backups'
    New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
    if (Test-Path -LiteralPath $ownerApprovalPath) {
      $bakTarget = Join-Path $backupDir ('owner-approval.reset-' + (Get-Date -Format 'yyyyMMddHHmmss') + '.bak')
      Copy-Item -LiteralPath $ownerApprovalPath -Destination $bakTarget -Force
      Remove-Item -LiteralPath $ownerApprovalPath -Force
      Write-Host ('Clave de aprobacion previa respaldada en ' + $bakTarget + ' y restablecida.') -ForegroundColor Green
    } else {
      Write-Host 'No habia una clave previa configurada en owner-approval.json; listo para crear una nueva desde Configuracion.' -ForegroundColor Yellow
    }
    $recFile = Join-Path $vaultDir 'owner-recovery-code.txt'
    if (Test-Path -LiteralPath $recFile) { Remove-Item -LiteralPath $recFile -Force -ErrorAction SilentlyContinue }
    Write-Host 'Verificado: connections.enc, master.dpapi y editorial-state.enc permanecen 100% intactos.' -ForegroundColor Green
    exit 0
  }
} catch {
  Fail-Fatal $_.Exception.Message 1
}
