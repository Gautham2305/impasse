# L1 single-invocation only. Results: forge logs -e development
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$key = (Get-Content -Raw .harness\key).Trim()
$url = (Get-Content -Raw .harness\url).Trim()
$run = 's' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url`?spike=l1&run=$run" -Headers @{ 'x-impasse-harness' = $key } -TimeoutSec 60
Write-Output ("queued $run " + $r.StatusCode)
Start-Sleep -Seconds 120
Write-Output 'L1S_DONE'
