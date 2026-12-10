<#
.SYNOPSIS
  MR AUTOPOST CLOUD — Script definitivo de verificación y prueba real (Muse MCP + Cloudflare bajo demanda + 4 IA + Publicación real)

.DESCRIPTION
  - Conserva todas tus credenciales cifradas (DPAPI), tus marcas conectadas y el lote editorial pendiente.
  - Verifica que el gateway MCP aislado escuche SOLO en http://127.0.0.1:4174/mcp con autenticación Bearer.
  - Confirma que Cloudflare esté APAGADO por defecto (sin servicio de Windows ni inicio automático) y listo bajo demanda.
  - Verifica el estado real de las 4 IA (Gemini, Muse AI Web, GPT, Claude) y las redes conectadas (Facebook, Instagram, TikTok, YouTube).
  - Nunca publica contenido real automáticamente sin tu aprobación explícita en la interfaz.
#>
param(
  [switch]$UpdateGit,
  [switch]$Restart,
  [switch]$SkipBrowser
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if ($UpdateGit) {
  Write-Host '[..] Actualizando rama feature/multichannel-hybrid-zero-cost desde GitHub...' -ForegroundColor Cyan
  git fetch origin
  git checkout feature/multichannel-hybrid-zero-cost
  git pull --ff-only origin feature/multichannel-hybrid-zero-cost
}

Write-Host '==============================================================' -ForegroundColor Cyan
Write-Host '  MR AUTOPOST CLOUD — PRUEBA REAL (MUSE MCP + CLOUDFLARE)' -ForegroundColor Cyan
Write-Host '==============================================================' -ForegroundColor Cyan

# 1. Verificar Node.js >= 22
$nodeCmd = Get-Command node.exe -CommandType Application -ErrorAction Stop
$nodeVer = & $nodeCmd.Source --version
if ($nodeVer -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) {
  throw "Se requiere Node.js >= 22 (detectado: $nodeVer)."
}
Write-Host "[OK] Node.js: $nodeVer ($($nodeCmd.Source))" -ForegroundColor Green

# 2. Detectar cloudflared (reutilizar existente o ruta local del proyecto; NUNCA instalar servicio de Windows)
$cfCandidates = @(
  $env:MR_CLOUDFLARED_PATH,
  (Join-Path $root '.runtime\cloudflared\cloudflared.exe'),
  "$env:ProgramFiles\cloudflared\cloudflared.exe",
  "${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe",
  "$env:LOCALAPPDATA\cloudflared\cloudflared.exe",
  "$env:USERPROFILE\.cloudflared\cloudflared.exe"
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }

$cfPath = $cfCandidates | Select-Object -First 1
if (-not $cfPath) {
  $fromPath = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($fromPath) { $cfPath = $fromPath.Source }
}

if ($cfPath) {
  $cfVer = (& $cfPath --version 2>&1 | Select-Object -First 1)
  Write-Host "[OK] cloudflared detectado: $cfPath ($cfVer)" -ForegroundColor Green
} else {
  $expectedCf = Join-Path $root '.runtime\cloudflared\cloudflared.exe'
  Write-Host "[AVISO] cloudflared no detectado aún." -ForegroundColor Yellow
  Write-Host "        Para activar Cloudflare bajo demanda, coloca cloudflared.exe en:" -ForegroundColor Yellow
  Write-Host "        $expectedCf" -ForegroundColor Yellow
  Write-Host "        (Descarga oficial gratuita: https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe)" -ForegroundColor Yellow
  Write-Host "        NOTA: No instales ningún servicio de Windows; MR AUTOPOST CLOUD lo ejecuta bajo demanda en segundo plano." -ForegroundColor Yellow
}

# 3. Reiniciar o iniciar MR AUTOPOST CLOUD en modo oficial conservando bóveda y lote actual
if ($Restart) {
  Write-Host '[..] Deteniendo instancia anterior de MR AUTOPOST CLOUD...' -ForegroundColor Yellow
  & (Join-Path $root '06_DETENER.bat') | Out-Null
  Start-Sleep -Seconds 1
}

$appOnline = $false
try {
  $boot = Invoke-RestMethod -Uri 'http://127.0.0.1:4173/api/v1/demo/bootstrap' -TimeoutSec 2
  if ($boot) { $appOnline = $true }
} catch {
  $appOnline = $false
}

if (-not $appOnline) {
  Write-Host '[..] Iniciando MR AUTOPOST CLOUD en modo oficial local (conservando credenciales y lote)...' -ForegroundColor Cyan
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', (Join-Path $root '04_INICIAR_MR_AUTOPOST.bat') -WorkingDirectory $root -WindowStyle Hidden
  for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 400
    try {
      $boot = Invoke-RestMethod -Uri 'http://127.0.0.1:4173/api/v1/demo/bootstrap' -TimeoutSec 2
      if ($boot) { $appOnline = $true; break }
    } catch {}
  }
  if (-not $appOnline) {
    throw 'MR AUTOPOST CLOUD no respondió en http://127.0.0.1:4173. Revisa .mr-autopost-run\stderr.log.'
  }
}
Write-Host '[OK] Aplicativo principal activo en http://127.0.0.1:4173' -ForegroundColor Green

# 4. Verificar aislamiento y salud del Gateway MCP de Muse en puerto 4174
try {
  $mcpHealth = Invoke-RestMethod -Uri 'http://127.0.0.1:4174/health' -TimeoutSec 3
  Write-Host "[OK] Gateway MCP aislado activo en http://127.0.0.1:4174/mcp (alcance: $($mcpHealth.scope) · espacio: $($mcpHealth.workspaceName) · lotes pendientes: $($mcpHealth.pendingBatches))" -ForegroundColor Green
} catch {
  Write-Host '[AVISO] El gateway MCP en 127.0.0.1:4174 no respondió. Ejecuta este script con -Restart para cargar la nueva versión.' -ForegroundColor Yellow
}

# Verificar que /mcp rechace solicitudes sin Bearer Token (401)
try {
  Invoke-WebRequest -Uri 'http://127.0.0.1:4174/mcp' -Method Post -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":1,"method":"ping"}' -TimeoutSec 3 -ErrorAction Stop | Out-Null
  Write-Host '[ERROR] /mcp aceptó una solicitud sin autenticación!' -ForegroundColor Red
} catch {
  $statusCode = $_.Exception.Response.StatusCode.value__
  if ($statusCode -eq 401) {
    Write-Host '[OK] Seguridad MCP verificada: /mcp rechaza accesos sin Bearer Token (HTTP 401).' -ForegroundColor Green
  }
}

# 5. Consultar estado real de las 4 IA, Cloudflare bajo demanda y marcas conectadas
try {
  $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
  $bootRes = Invoke-RestMethod -Uri 'http://127.0.0.1:4173/api/v1/demo/bootstrap' -WebSession $session -TimeoutSec 3
  if (-not $bootRes.authenticated) {
    Invoke-RestMethod -Uri 'http://127.0.0.1:4173/api/v1/demo/session' -Method Post -ContentType 'application/json' -Body '{}' -WebSession $session -TimeoutSec 3 | Out-Null
  }
  $agents = Invoke-RestMethod -Uri 'http://127.0.0.1:4173/api/v1/local/agents/status' -WebSession $session -TimeoutSec 5
  Write-Host "`n--- Estado real de los 4 Agentes IA ---" -ForegroundColor Cyan
  foreach ($id in @('gemini', 'muse', 'gpt', 'claude')) {
    $a = $agents.agents.$id
    $color = if ($a.status -eq 'ON') { 'Green' } else { 'Yellow' }
    Write-Host ("  {0,-8} : {1,-14} | Cuenta: {2}" -f $id.ToUpper(), ($a.status ?? 'OFF'), ($a.account ?? 'N/D')) -ForegroundColor $color
  }

  $orch = $agents.orchestrator
  if ($orch) {
    Write-Host "`n--- Orquestador Colectivo MR (Resiliente · sin punto único de fallo) ---" -ForegroundColor Cyan
    Write-Host ("  Modo     : {0} | Coordinador activo: {1}" -f $orch.healthMode, ($orch.activeCoordinator ?? 'NINGUNO')) -ForegroundColor Green
    if ($orch.limitations -and $orch.limitations.Count -gt 0) {
      Write-Host ("  Aviso    : {0}" -f ($orch.limitations -join ' ')) -ForegroundColor Yellow
    }
  }

  $cf = $agents.cloudflareTunnel
  if ($cf) {
    Write-Host "`n--- Cloudflare Tunnel bajo demanda (solo puerto $($cf.exposedPort)) ---" -ForegroundColor Cyan
    Write-Host ("  Estado   : {0} | Habilitado bajo demanda: {1} | Inicio con Windows: {2}" -f $cf.state, $cf.enabled, $cf.startOnWindowsBoot)
    Write-Host ("  URL HTTPS: {0}" -f ($cf.publicHostnameUrl ?? 'Sin configurar (configúrala en la tarjeta Muse AI Web)'))
  }

  $brands = Invoke-RestMethod -Uri 'http://127.0.0.1:4173/api/v1/local/brands' -WebSession $session -TimeoutSec 5
  Write-Host "`n--- Marcas y destinos reales conectados ---" -ForegroundColor Cyan
  foreach ($b in ($brands.brands ?? @())) {
    Write-Host ("  Marca: {0} ({1}/{2} redes ON)" -f $b.name, $b.totals.connectedPlatforms, $b.totals.totalPlatforms) -ForegroundColor Green
  }
} catch {
  Write-Host "[AVISO] No se pudo consultar el resumen autenticado local: $($_.Exception.Message)" -ForegroundColor Yellow
}

Write-Host "`n--- Pasos para completar tu publicación real de principio a fin ---" -ForegroundColor Cyan
Write-Host '1. Abre "Inteligencia Artificial" -> "Muse AI Web" y configura tu Named Tunnel (URL HTTPS permanente + Token cifrado) y marca encendido bajo demanda.'
Write-Host '2. Crea una sola vez el Custom Connector y la tarea programada en tu espacio de trabajo de Muse AI usando los prompts de la tarjeta (token en Secure Credentials Store).'
Write-Host '3. En "Cronograma inteligente", selecciona hoy y ajusta las horas que desees.'
Write-Host '4. Aprueba el lote: YouTube Research -> Gemini -> (Cloudflare ON) -> Muse (MCP) -> (Cloudflare OFF) -> GPT -> Claude (100 %).'
Write-Host '5. Revisa los textos generados y aprueba la publicación real; confirma los IDs y enlaces oficiales devueltos por cada plataforma.'

if (-not $SkipBrowser) {
  Start-Process 'http://127.0.0.1:4173'
}
