# Live recovery (L6, L10, L14, L15) and negotiation (L4, ledger journey) checks. Results: forge logs -e development
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$key = (Get-Content -Raw .harness\key).Trim()
$url = (Get-Content -Raw .harness\url).Trim()
$run = 'r' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
foreach ($s in 'rec', 'neg') {
  $r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url`?spike=$s&run=$run" -Headers @{ 'x-impasse-harness' = $key } -TimeoutSec 60
  Write-Output ("queued $s $run " + $r.StatusCode)
}
Start-Sleep -Seconds 90
Write-Output 'LIVE_DONE'
