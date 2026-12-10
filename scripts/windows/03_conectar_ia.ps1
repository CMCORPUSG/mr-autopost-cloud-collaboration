#Requires -Version 5.1
param([int]$Port = 4173, [switch]$NoBrowser)
& (Join-Path $PSScriptRoot 'mr-autopost-manager.ps1') -Action ConnectAI -Port $Port -NoBrowser:$NoBrowser
