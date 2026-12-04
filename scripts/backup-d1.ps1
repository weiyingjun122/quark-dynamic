param(
  [string]$Database = "resources-db",
  [string]$OutDir = "backups"
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$out = Join-Path $OutDir "$Database-$ts.sql"

Write-Host "正在导出 D1 数据库 $Database ..."
npx wrangler d1 export $Database --remote --output $out
if ($LASTEXITCODE -ne 0) {
  throw "D1 导出失败，请检查 wrangler 登录状态。"
}

Write-Host "备份完成：$out"
