# Starts JARVIS in the system tray (no console window).
# The tray app starts the local agent on 127.0.0.1:8765 and registers the global hotkeys (default Ctrl+Alt+J, Ctrl+Alt+V).
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Write-Host 'Node.js 20 or newer is required. Install it from https://nodejs.org' -ForegroundColor Yellow; Read-Host 'Press Enter to close'; exit 1 }
$py = $null
foreach ($c in @('python', 'py')) {
    $cmd = Get-Command $c -ErrorAction SilentlyContinue
    if (-not $cmd) { continue }
    $exe = if ($c -eq 'py') { & py -3 -c "import sys; print(sys.executable)" 2>$null } else { & python -c "import sys; print(sys.executable)" 2>$null }
    if ($LASTEXITCODE -eq 0 -and $exe -and (Test-Path $exe.Trim())) { $py = $exe.Trim(); break }
}
if (-not $py) { Write-Host 'Python 3 is required for Windows actions. Install it from https://www.python.org' -ForegroundColor Yellow; Read-Host 'Press Enter to close'; exit 1 }
$pyw = $py -replace 'python\.exe$', 'pythonw.exe'
if (-not (Test-Path $pyw)) { $pyw = $py }
Start-Process -FilePath $pyw -ArgumentList @("`"$PSScriptRoot\agent\tray.py`"") -WindowStyle Hidden
Write-Host 'JARVIS is running in the system tray. Press Ctrl+Alt+J in any app to open it, or Ctrl+Alt+V to turn voice command on or off.' -ForegroundColor Cyan
