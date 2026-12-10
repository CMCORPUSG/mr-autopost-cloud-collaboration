#Requires -Version 5.1
param(
  [int]$Port = 4173,
  [int]$MuseMcpPort = 4174,
  [switch]$NoBrowser,
  [switch]$HybridPublish
)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'mr-autopost-manager.ps1') -Action Start -Port $Port -MuseMcpPort $MuseMcpPort -NoBrowser:$NoBrowser -HybridPublish:$HybridPublish
exit $LASTEXITCODE
