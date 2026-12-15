# Sets the DEVELOPMENT-only harness gates. Never run against production.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$key = (Get-Content -Raw .harness\key).Trim()
forge variables set -e development IMPASSE_DEV_HARNESS 1
$key | forge variables set --encrypt --read-secret-value -e development IMPASSE_HARNESS_KEY
if ($LASTEXITCODE -ne 0) { throw "forge variables set failed" }
Write-Output 'Harness variables set for development (key value not shown).'
