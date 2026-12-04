param(
  [string]$Database = "resources-db",
  [string]$OutDir = "backups"
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$out = Join-Path $OutDir "$Database-$ts.sql"

Write-Host "Exporting D1 database $Database ..."
npx wrangler d1 export $Database --remote --output $out
if ($LASTEXITCODE -ne 0) {
  throw "D1 export failed. Please check wrangler login status."
}

Write-Host "Backup saved: $out"
