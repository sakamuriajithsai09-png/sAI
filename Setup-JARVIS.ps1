# Builds a ready-to-share JARVIS package.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File Setup-JARVIS.ps1 [-OutDir <folder>] [-NoZip] [-NoSingle]
#
# Output:
#   <OutDir>\JARVIS\               the package folder
#   <OutDir>\JARVIS-Setup.zip      the same folder as one zip file
#   <OutDir>\JARVIS-Setup.cmd      one setup file: unpacks to %LOCALAPPDATA%\Programs\JARVIS and runs the installer
#   <OutDir>\JARVIS-Setup.exe      the same one-file setup as a Windows program (needs .NET Framework csc.exe)
#
# The package holds only what JARVIS needs at run time. It never holds logs, history,
# memory, the pairing token or any Gemini API key. Each user enters their own key in Install-JARVIS.
param(
    [string]$OutDir = "",
    [switch]$NoZip,
    [switch]$NoSingle
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if (-not $OutDir) { $OutDir = Join-Path $root 'publish' }
$stage = Join-Path $OutDir 'JARVIS'

$files = @(
    'JARVIS.cmd',
    'Start-JARVIS.ps1',
    'Install-JARVIS.ps1',
    'Install-JARVIS.cmd',
    'WINDOWS-AGENT.md',
    'agent\gemini.mjs',
    'agent\key_dialog.ps1',
    'agent\policy.mjs',
    'agent\server.mjs',
    'agent\set-key.mjs',
    'agent\store.mjs',
    'agent\tools.mjs',
    'agent\tray.py',
    'agent\ui_find.ps1',
    'agent\voice_bg.ps1',
    'agent\win_actions.py',
    'agent\ui\index.html',
    'quiz-ext\manifest.json',
    'quiz-ext\background.js',
    'quiz-ext\content.js',
    'quiz-ext\chatgpt.js',
    'quiz-ext\inject.js',
    'quiz-ext\popup.html',
    'quiz-ext\popup.js',
    'quiz-ext\README.txt'
)

$missing = @()
foreach ($f in $files) {
    if (-not (Test-Path -LiteralPath (Join-Path $root $f) -PathType Leaf)) { $missing += $f }
}
if ($missing.Count -gt 0) {
    Write-Host 'These files are missing:' -ForegroundColor Red
    $missing | ForEach-Object { Write-Host "  $_" }
    exit 1
}

$version = 'unknown'
$server = Get-Content -LiteralPath (Join-Path $root 'agent\server.mjs') -Raw
if ($server -match 'const VERSION = "([^"]+)"') { $version = $Matches[1] }

Write-Host "Building JARVIS $version package..."
if (-not (Test-Path -LiteralPath $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path (Join-Path $stage 'agent\ui') -Force | Out-Null

foreach ($f in $files) {
    $dest = Join-Path $stage $f
    $dir = Split-Path -Parent $dest
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Copy-Item -LiteralPath (Join-Path $root $f) -Destination $dest
}

# Tray icons: copy the ready-made .ico files so the icon works without Pillow.
$dataDir = Join-Path $stage 'agent\data'
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
$icons = Get-ChildItem -LiteralPath (Join-Path $root 'agent\data') -Filter 'jarvis*.ico' -File -ErrorAction SilentlyContinue
foreach ($ico in $icons) { Copy-Item -LiteralPath $ico.FullName -Destination (Join-Path $dataDir $ico.Name) }

# Short guide for the person who receives the package.
$readme = @(
    "JARVIS Windows Agent $version"
    ""
    "How to install:"
    "Option A: double-click JARVIS-Setup.cmd (one file). It unpacks these files to %LOCALAPPDATA%\Programs\JARVIS and starts the setup."
    "Option B: keep all files in this folder together and double-click Install-JARVIS.cmd."
    "1. Follow the prompts. The setup needs Node.js 20 or newer and Python 3."
    "2. Press Ctrl+Alt+J in any app to open the JARVIS console."
    "   Press Ctrl+Alt+V to turn voice command on or off."
    ""
    "Get the NVIDIA Nemotron API key (main model):"
    "1. Open https://build.nvidia.com in your browser."
    "2. Sign in, or create a free NVIDIA account."
    "3. Open a Nemotron model, for example nvidia/nemotron-3.5-lightning-30b-a3b."
    "4. Click Generate API Key and copy the key."
    "5. Paste it in the JARVIS setup when the setup asks for it."
    ""
    "Gemini is optional. It is only the fallback when Nemotron fails:"
    "1. Open https://aistudio.google.com/apikey in your browser."
    "2. Sign in with a Google account."
    "3. Click Create API key and copy the key."
    "4. Paste it when the setup asks for it, or type skip."
    ""
    "To add or change them later, right-click the JARVIS tray icon and click 'Change NVIDIA (Nemotron) API key' or 'Change Gemini API key'."
    "Without a key, simple local commands still work."
    ""
    "Quiz extension (Chrome): ask JARVIS 'install the quiz extension', or open quiz-ext in this folder."
    "  1. Open chrome://extensions in Google Chrome."
    "  2. Turn on Developer mode."
    "  3. Click Load unpacked and pick the quiz-ext folder (in JARVIS Workspace after asking JARVIS)."
    "  4. Open the quiz page, refresh it with F5, click the extension icon and click Start."
    ""
    "See WINDOWS-AGENT.md for all features and settings."
)
Set-Content -LiteralPath (Join-Path $stage 'README.txt') -Value $readme -Encoding ASCII

$count = (Get-ChildItem -LiteralPath $stage -Recurse -File).Count
Write-Host "Package folder: $stage ($count files)"

if (-not $NoZip) {
    $zip = Join-Path $OutDir 'JARVIS-Setup.zip'
    if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    # Build the zip entry by entry so paths use forward slashes (works in every unzip tool).
    $base = Split-Path -Parent $stage
    $zipStream = [System.IO.File]::Open($zip, [System.IO.FileMode]::Create)
    $archive = New-Object System.IO.Compression.ZipArchive($zipStream, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($f in Get-ChildItem -LiteralPath $stage -Recurse -File) {
            $rel = $f.FullName.Substring($base.Length + 1).Replace('\', '/')
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $f.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally {
        $archive.Dispose()
        $zipStream.Dispose()
    }
    $size = [math]::Round((Get-Item -LiteralPath $zip).Length / 1KB, 1)
    Write-Host "Zip file: $zip ($size KB)"
}

# One-file setup: a .cmd file that holds the zip as base64 text and unpacks it with PowerShell.
# It is a script, not an .exe, so Windows Smart App Control does not block it.
if (-not $NoSingle -and -not $NoZip) {
    $template = Join-Path $root 'installer\JarvisSetup.cmd.template'
    $bootstrap = Join-Path $root 'installer\JarvisSetup.ps1'
    if (-not (Test-Path -LiteralPath $template) -or -not (Test-Path -LiteralPath $bootstrap)) {
        Write-Host 'Skipped JARVIS-Setup.cmd: installer\JarvisSetup.cmd.template or installer\JarvisSetup.ps1 not found.' -ForegroundColor Yellow
    } else {
        $encoded = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes([System.IO.File]::ReadAllText($bootstrap)))
        $b64 = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($zip))
        $chunks = for ($i = 0; $i -lt $b64.Length; $i += 120) { $b64.Substring($i, [Math]::Min(120, $b64.Length - $i)) }
        $body = (Get-Content -LiteralPath $template -Raw).Replace("`r`n", "`n").TrimEnd("`n").Replace('__JARVIS_ENCODED_PS__', $encoded)
        $text = $body + "`n" + ($chunks -join "`n") + "`n"
        $single = Join-Path $OutDir 'JARVIS-Setup.cmd'
        [System.IO.File]::WriteAllText($single, $text.Replace("`n", "`r`n"), [System.Text.Encoding]::ASCII)
        $singleSize = [math]::Round((Get-Item -LiteralPath $single).Length / 1KB, 1)
        Write-Host "One-file setup: $single ($singleSize KB)"
    }
}

# One-file setup as an .exe: a small C# launcher with the zip inside, built by Windows csc.exe.
if (-not $NoZip) {
    $cs = Join-Path $root 'installer\JarvisSetupExe.cs'
    $csc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (-not (Test-Path -LiteralPath $csc)) { $csc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
    if (-not (Test-Path -LiteralPath $cs) -or -not (Test-Path -LiteralPath $csc)) {
        Write-Host 'Skipped JARVIS-Setup.exe: installer\JarvisSetupExe.cs or csc.exe not found.' -ForegroundColor Yellow
    } else {
        $exe = Join-Path $OutDir 'JARVIS-Setup.exe'
        if (Test-Path -LiteralPath $exe) { Remove-Item -LiteralPath $exe -Force }
        $cscArgs = @('/nologo', '/target:exe', '/optimize+', '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll', ('/out:' + $exe), ('/resource:' + $zip + ',JARVIS-Setup.zip'))
        $ico = Join-Path $root 'agent\data\jarvis.ico'
        if (Test-Path -LiteralPath $ico) { $cscArgs += ('/win32icon:' + $ico) }
        $cscArgs += $cs
        & $csc @cscArgs
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $exe)) {
            Write-Host 'JARVIS-Setup.exe was not built.' -ForegroundColor Yellow
        } else {
            $exeSize = [math]::Round((Get-Item -LiteralPath $exe).Length / 1KB, 1)
            Write-Host "Setup exe: $exe ($exeSize KB)"
        }
    }
}

# Standalone uninstaller as an .exe: stops JARVIS, removes autostart and shortcut, deletes the installed folder.
if (-not $NoZip) {
    $ucs = Join-Path $root 'installer\JarvisUninstallExe.cs'
    $csc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (-not (Test-Path -LiteralPath $csc)) { $csc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
    if (-not (Test-Path -LiteralPath $ucs) -or -not (Test-Path -LiteralPath $csc)) {
        Write-Host 'Skipped Uninstall.exe: installer\JarvisUninstallExe.cs or csc.exe not found.' -ForegroundColor Yellow
    } else {
        $unexe = Join-Path $OutDir 'Uninstall.exe'
        if (Test-Path -LiteralPath $unexe) { Remove-Item -LiteralPath $unexe -Force }
        $uargs = @('/nologo', '/target:exe', '/optimize+', '/r:System.Management.dll', ('/out:' + $unexe))
        $ico = Join-Path $root 'agent\data\jarvis.ico'
        if (Test-Path -LiteralPath $ico) { $uargs += ('/win32icon:' + $ico) }
        $uargs += $ucs
        & $csc @uargs
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $unexe)) {
            Write-Host 'Uninstall.exe was not built.' -ForegroundColor Yellow
        } else {
            $usize = [math]::Round((Get-Item -LiteralPath $unexe).Length / 1KB, 1)
            Write-Host "Uninstall exe: $unexe ($usize KB)"
        }
    }
}

Write-Host ''
if (Test-Path -LiteralPath (Join-Path $OutDir 'JARVIS-Setup.cmd')) {
    Write-Host 'Done. Share JARVIS-Setup.exe or JARVIS-Setup.cmd (one file). The receiver double-clicks it and follows the prompts.' -ForegroundColor Cyan
} else {
    Write-Host 'Done. Share JARVIS-Setup.zip. The receiver unzips it and runs Install-JARVIS.cmd.' -ForegroundColor Cyan
}
