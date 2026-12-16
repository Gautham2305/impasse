# Queue one dev-harness step on the consumer. Usage: run-harness.ps1 -Spike srch -Issue PLAT-33510 [-Wait 45]. Results: forge logs -e development
param([Parameter(Mandatory=$true)][string]$Spike, [string]$Issue = '', [string]$Query = '', [int]$Wait = 45)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$key = (Get-Content -Raw .harness\key).Trim()
$url = (Get-Content -Raw .harness\url).Trim()
$run = $Spike.Substring(0, [Math]::Min(3, $Spike.Length)) + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url`?spike=$Spike&run=$run&issue=$Issue&$Query" -Headers @{ 'x-impasse-harness' = $key } -TimeoutSec 60
Write-Output ("queued $Spike $run " + $r.StatusCode)
Start-Sleep -Seconds $Wait
Write-Output 'HARNESS_DONE'
