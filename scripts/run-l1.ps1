# Live L1 (blueprint §14.3, A7): concurrent accepts through the real ledger code.
#  1) one invocation: 20 accepts under Promise.all (spike=l1)
#  2) across invocations: prep, then 20 parallel web-trigger calls (one accept each), then check
# Results are in the function log: forge logs -e development
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$key = (Get-Content -Raw .harness\key).Trim()
$url = (Get-Content -Raw .harness\url).Trim()
$h = @{ 'x-impasse-harness' = $key }
$run = 'x' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
Write-Output "run $run"
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url`?spike=l1&run=s$run" -Headers $h -TimeoutSec 320
Write-Output ('single invocation queued: ' + $r.StatusCode)
Start-Sleep -Seconds 90
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url`?spike=l1x-prep&run=$run" -Headers $h -TimeoutSec 320
Write-Output ('prep queued: ' + $r.StatusCode)
Start-Sleep -Seconds 60
$jobs = 0..19 | ForEach-Object {
  Start-Job -ScriptBlock { param($u, $k, $hk) (Invoke-WebRequest -UseBasicParsing -Method Post -Uri $u -Headers @{ 'x-impasse-harness' = $hk } -TimeoutSec 320).StatusCode } -ArgumentList "$url`?spike=l1x-go&run=$run&k=$_", $_, $key
}
$codes = $jobs | Wait-Job | Receive-Job
$jobs | Remove-Job
Write-Output ('parallel accepts: ' + (($codes | Group-Object | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ' '))
Start-Sleep -Seconds 3
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url`?spike=l1x-check&run=$run" -Headers $h -TimeoutSec 320
Write-Output ('check: ' + $r.StatusCode)
Write-Output 'L1_DONE'
