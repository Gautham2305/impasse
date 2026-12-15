# Calls the development harness web trigger. Usage: .\scripts\run-spike.ps1 [all|s1|s9]
param([string]$Spike = 'all')
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$key = (Get-Content -Raw .harness\key).Trim()
if (-not (Test-Path .harness\url)) {
  $outText = forge webtrigger create --non-interactive -f impasse-dev-harness -s one-atlas-shxs.atlassian.net -p Jira -e development 2>&1 | Out-String
  $m = [regex]::Match($outText, 'https://\S+')
  if (-not $m.Success) { Write-Output 'Could not create the web trigger URL:'; Write-Output $outText; exit 1 }
  Set-Content -NoNewline -Encoding ascii .harness\url $m.Value
}
$url = (Get-Content -Raw .harness\url).Trim()
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri ($url + '?spike=' + $Spike) -Headers @{ 'x-impasse-harness' = $key } -TimeoutSec 120
Write-Output ('Harness responded ' + $r.StatusCode + '. Read results with: forge logs -e development')
