# Create one take of the fictional Atlas 2.0 launch on the development site (idempotent per take).
# Usage: run-atlas.ps1 -Take a -Mode sources|ready [-Wait 100]. Results: forge logs -e development, check "live_atlas".
# Your account id comes from `forge whoami`, is never printed, and goes in the POST body. Run it in the Terminal panel.
param([Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9]{1,12}$')][string]$Take, [ValidateSet('sources','ready')][string]$Mode = 'sources', [int]$Wait = 100, [string]$Projects = '')
Set-Location (Join-Path $PSScriptRoot '..')
$who = (forge whoami 2>&1 | Out-String)
$ErrorActionPreference = 'Stop'
$m = [regex]::Match($who, '(712020:[0-9a-f-]{36}|557058:[0-9a-f-]{36}|[0-9a-f]{24})')
if (-not $m.Success) { Write-Output 'NO_ACCOUNT_ID_IN_WHOAMI'; exit 1 }
$key = (Get-Content -Raw .harness\key).Trim()
$url = (Get-Content -Raw .harness\url).Trim()
$run = 'atl' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
# Optional: one project per department, as eng,legal,mkt,launch,docs keys (for example ENG,LEG,MKT,SALES,ENG).
$payload = @{ assignee = $m.Value }
if ($Projects) { $k = $Projects.Split(','); $payload.projects = @{ eng = $k[0]; legal = $k[1]; mkt = $k[2]; launch = $k[3]; docs = $k[4] } }
$body = $payload | ConvertTo-Json -Compress
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url`?spike=atlas&run=$run&ns=$Take&mode=$Mode" -Headers @{ 'x-impasse-harness' = $key } -ContentType 'application/json' -Body $body -TimeoutSec 60
Write-Output ("queued atlas $Take $Mode $run " + $r.StatusCode)
Start-Sleep -Seconds $Wait
Write-Output 'HARNESS_DONE'
