# One-shot check: import, parse_check, tests, validate, lint, ip_check. Non-zero on any failure.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$godot = if ($env:GODOT_BIN) { $env:GODOT_BIN } else { 'godot' }
$cmd = Get-Command $godot -ErrorAction SilentlyContinue
if (-not $cmd) { Write-Host "check: Godot not found (set GODOT_BIN or put 'godot' on PATH)" -ForegroundColor Red; exit 1 }
$godot = $cmd.Source

function Step([string]$name, [scriptblock]$block) {
  Write-Host "== $name"
  & $block
  if ($LASTEXITCODE -ne 0) { Write-Host "check: FAILED at $name" -ForegroundColor Red; exit 1 }
}

Step 'import'   { & $godot --headless --path . --import --quiet }
Step 'parse_check' { & $godot --headless --path . -s tools/parse_check.gd }
Step 'test'     { & cmd /c addons\gdUnit4\runtest.cmd --godot_binary "$godot" --headless -a res://tests --ignoreHeadlessMode }
Step 'validate' { & $godot --headless --path . -s tools/validate.gd }
Step 'lint'     { & $godot --headless --path . -s tools/lint.gd }
Step 'ip_check' { & $godot --headless --path . -s tools/ip_check.gd }
Write-Host 'check: all passed'
