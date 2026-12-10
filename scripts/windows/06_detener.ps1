#Requires -Version 5.1
param(
  [int]$Port = 4173,
  [int]$MuseMcpPort = 4174
)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'mr-autopost-manager.ps1') -Action Stop -Port $Port -MuseMcpPort $MuseMcpPort
exit $LASTEXITCODE
