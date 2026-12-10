#Requires -Version 5.1
param([ValidateSet('all','gpt','claude','gemini','muse')][string]$Agent = 'all', [switch]$ApproveInstall)
& (Join-Path $PSScriptRoot 'mr-autopost-manager.ps1') -Action Install -Agent $Agent -ApproveInstall:$ApproveInstall
