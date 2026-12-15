# Sets the DEVELOPMENT-only harness gates. Never run against production.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$key = (Get-Content -Raw .harness\key).Trim()
forge variables set -e development IMPASSE_DEV_HARNESS 1
forge variables set --encrypt -e development IMPASSE_HARNESS_KEY $key
Write-Output 'Harness variables set for development (key value not shown).'
