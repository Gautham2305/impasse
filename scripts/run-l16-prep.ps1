# L16 preparation: reads the developer's own account id from `forge whoami` (never printed),
# and sends it in the POST body to the dev harness, which assigns the test issue to it.
param([int]$Wait = 120)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
# The CLI writes an update warning to stderr; do not let that stop the script.
$ErrorActionPreference = 'Continue'
$who = (forge whoami 2>&1 | Out-String)
$ErrorActionPreference = 'Stop'
$m = [regex]::Match($who, '(712020:[0-9a-f-]{36}|557058:[0-9a-f-]{36}|[0-9a-f]{24})')
if (-not $m.Success) { Write-Output 'NO_ACCOUNT_ID_IN_WHOAMI'; exit 1 }
$key = (Get-Content -Raw .harness\key).Trim()
$url = (Get-Content -Raw .harness\url).Trim()
$run = 'l16' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
$body = @{ assignee = $m.Value } | ConvertTo-Json -Compress
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url`?spike=l16p&run=$run" -Headers @{ 'x-impasse-harness' = $key } -ContentType 'application/json' -Body $body -TimeoutSec 60
Write-Output ("queued l16p $run " + $r.StatusCode + ' (account id found: yes)')
Start-Sleep -Seconds $Wait
Write-Output 'HARNESS_DONE'
