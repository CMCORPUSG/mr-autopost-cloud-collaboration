#Requires -Version 5.1
param([int]$Port = 4173)
& (Join-Path $PSScriptRoot 'mr-autopost-manager.ps1') -Action Diagnose -Port $Port
