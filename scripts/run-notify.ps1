# Live L16b: notification comment path on the newest dev-site issue (posts, dedups, cleans up). Results: forge logs -e development
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$key = (Get-Content -Raw .harness\key).Trim()
$url = (Get-Content -Raw .harness\url).Trim()
$run = 'n' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url`?spike=ntf&run=$run" -Headers @{ 'x-impasse-harness' = $key } -TimeoutSec 60
Write-Output ("queued ntf $run " + $r.StatusCode)
Start-Sleep -Seconds 45
Write-Output 'NOTIFY_DONE'
