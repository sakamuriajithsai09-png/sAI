# JARVIS setup for a new PC.
# Double-click Install-JARVIS.cmd in the JARVIS folder, or run:
#   powershell -NoProfile -ExecutionPolicy Bypass -File Install-JARVIS.ps1
# The setup asks each user to paste their own NVIDIA Nemotron API key (main model) and checks it with NVIDIA.
# Then it offers a Gemini API key as the fallback.
# Options:
#   -NvidiaKey <key>   save this NVIDIA Nemotron main API key without a prompt (for scripted installs)
#   -GeminiKey <key>   save this Gemini fallback API key without a prompt
#   -SkipKey           do not ask for any API key (local command mode only)
#   -NoAutostart       do not ask to start JARVIS with Windows
#   -NoShortcut        do not create a Desktop shortcut
#   -NoStart           set up only, do not start JARVIS
#   -NoPause           do not wait for Enter at the end
param(
    [string]$GeminiKey = "",
    [string]$NvidiaKey = "",
    [switch]$SkipKey,
    [switch]$NoAutostart,
    [switch]$NoShortcut,
    [switch]$NoStart,
    [switch]$NoPause
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$tray = Join-Path $PSScriptRoot 'agent\tray.py'
$setKey = Join-Path $PSScriptRoot 'agent\set-key.mjs'
$envFile = Join-Path $PSScriptRoot '.env'
$fail = $false

Write-Host ''
Write-Host 'JARVIS setup' -ForegroundColor Cyan
Write-Host '------------'

# 1. Node.js 20 or newer.
$node = Get-Command node -ErrorAction SilentlyContinue
$nodeOk = $false
if ($node) {
    $ver = (& node -p "process.versions.node" 2>$null)
    if ($LASTEXITCODE -eq 0 -and $ver) {
        $major = [int]($ver.Trim().Split('.')[0])
        if ($major -ge 20) {
            $nodeOk = $true
            Write-Host "Node.js $($ver.Trim()) found."
        } else {
            Write-Host "Node.js $($ver.Trim()) is too old. Install Node.js 20 or newer." -ForegroundColor Yellow
        }
    }
} else {
    Write-Host 'Node.js is not installed. Install Node.js 20 or newer from https://nodejs.org' -ForegroundColor Yellow
}
if (-not $nodeOk) {
    Write-Host 'Then run Install-JARVIS.cmd again.' -ForegroundColor Yellow
    $fail = $true
}

# 2. Python 3.
$py = $null
$pyw = $null
if (-not $fail) {
    foreach ($c in @('python', 'py')) {
        $cmd = Get-Command $c -ErrorAction SilentlyContinue
        if (-not $cmd) { continue }
        $exe = if ($c -eq 'py') { & py -3 -c "import sys; print(sys.executable)" 2>$null } else { & python -c "import sys; print(sys.executable)" 2>$null }
        if ($LASTEXITCODE -eq 0 -and $exe -and (Test-Path -LiteralPath $exe.Trim())) {
            $py = $exe.Trim()
            break
        }
    }
    if ($py) {
        $pyw = $py -replace 'python\.exe$', 'pythonw.exe'
        if (-not (Test-Path -LiteralPath $pyw)) { $pyw = $py }
        Write-Host "Python 3 found: $py"
    } else {
        Write-Host 'Python 3 is not installed. Install it from https://www.python.org/downloads/' -ForegroundColor Yellow
        Write-Host 'Tick "Add python.exe to PATH" in the installer. Then run Install-JARVIS.cmd again.' -ForegroundColor Yellow
        $fail = $true
    }
}

# Reads a secret from the console, with the typed text hidden.
function Read-Hidden([string]$Prompt) {
    $sec = Read-Host $Prompt -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

# Asks for a key for one provider until it works or the user types skip. Returns $true when a key was saved.
function Set-ProviderKey([string]$Provider, [string]$Label, [string]$Url, [string[]]$Before) {
    Write-Host ''
    if ($Before) { $Before | ForEach-Object { Write-Host $_ } }
    else { Write-Host "Get a key at $Url (copy it from there)." }
    Write-Host ''
    while ($true) {
        Write-Host ''
        $ans = Read-Hidden "Paste your $Label API key here and press Enter (or type skip)"
        if ($ans -match '^skip$|^s$') {
            Write-Host 'Skipped. JARVIS can run in local command mode, or use the other key.' -ForegroundColor Yellow
            Write-Host 'Add a key later from the JARVIS tray menu: Change Gemini API key / Change NVIDIA (Nemotron) API key'
            return $false
        }
        if (-not $ans) {
            Write-Host 'No key entered. Please paste your key, or type skip.' -ForegroundColor Yellow
            continue
        }
        & node $setKey '--provider' $Provider $ans
        $ok = ($LASTEXITCODE -eq 0)
        $ans = $null
        if ($ok) { return $true }
        Write-Host "That key did not work. Copy the key again from $Url and paste it." -ForegroundColor Yellow
    }
}

function Test-EnvKey([string]$Name) {
    if (-not (Test-Path -LiteralPath $envFile)) { return $false }
    foreach ($line in Get-Content -LiteralPath $envFile) {
        if ($line -match "^\s*$Name\s*=\s*\S+") { return $true }
    }
    return $false
}

# The new files do not take effect while an old JARVIS tray and agent are still running.
# Stop them, so JARVIS starts again with the new files.
function Stop-OldJarvis {
    if ($env:JARVIS_SETUP_KEEP_RUNNING -eq '1') { return }
    $root = ([IO.Path]::GetFullPath($PSScriptRoot)).TrimEnd('\').ToLowerInvariant()
    $agentPath = "$root\agent\server.mjs"
    $trays = @()
    $agents = @()
    try {
        $all = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.CommandLine -and $_.Name -match '^(pythonw?|pyw?|node)\.exe$' })
        # Only the tray that runs tray.py from this JARVIS folder.
        $trays = @($all | Where-Object { $_.Name -match '^(pythonw?|pyw?)\.exe$' -and $_.CommandLine -match 'tray\.py' -and $_.CommandLine.ToLowerInvariant().Contains($root) })
        if ($trays.Count -gt 0) {
            $trayIds = @($trays | ForEach-Object { [int]$_.ProcessId })
            # Only the agent of this tray: a node child of the tray, or a node that runs server.mjs from this folder.
            $agents = @($all | Where-Object {
                $_.Name -match '^node(\.exe)?$' -and $_.CommandLine -match 'server\.mjs' -and (
                    $trayIds -contains [int]$_.ParentProcessId -or
                    $_.CommandLine.ToLowerInvariant().Contains($agentPath)
                )
            })
        }
    } catch {}
    # No tray from this folder: do not touch any other JARVIS or node process.
    if ($trays.Count -eq 0) { return }
    foreach ($p in $agents) {
        try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {}
    }
    foreach ($p in $trays) {
        try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {}
    }
    $free = $false
    for ($i = 0; $i -lt 20; $i++) {
        $busy = $false
        try {
            $client = New-Object Net.Sockets.TcpClient
            $client.Connect('127.0.0.1', 8765)
            $client.Close()
            $busy = $true
        } catch {}
        if (-not $busy) { $free = $true; break }
        Start-Sleep -Milliseconds 250
    }
    Write-Host 'Stopped the old JARVIS from this folder. The new files are used from now on.'
    if (-not $free) {
        Write-Host 'Port 8765 is still in use. Close the other program that uses it, then start JARVIS again.' -ForegroundColor Yellow
    }
}

# Stop an old JARVIS that is still running from this folder, so the new files take effect.
if (-not $fail) { Stop-OldJarvis }

# 3. NVIDIA Nemotron key. This is the main model.
$nemotronHelp = @(
    'JARVIS uses a free NVIDIA Nemotron key as the main model.',
    'How to get the key:',
    '  1. Open https://build.nvidia.com in your browser.',
    '  2. Sign in, or create a free NVIDIA account.',
    '  3. Open a Nemotron model, for example nvidia/nemotron-3.5-lightning-30b-a3b.',
    '  4. Click Generate API Key and copy the key.',
    'If you do not want a key now, type skip. You can add it later from the JARVIS tray menu.'
)
$geminiHelp = @(
    'Gemini is optional. JARVIS uses it only as the fallback when Nemotron fails.',
    'How to get the key:',
    '  1. Open https://aistudio.google.com/apikey in your browser.',
    '  2. Sign in with a Google account.',
    '  3. Click Create API key and copy the key.'
)
$nemotronOk = $false
if (-not $fail) {
    if ($NvidiaKey) {
        & node $setKey '--provider' 'nemotron' $NvidiaKey
        if ($LASTEXITCODE -eq 0) { $nemotronOk = $true }
        else { Write-Host 'The NVIDIA key was not saved. Simple local commands still work without a key.' -ForegroundColor Yellow }
    } elseif (Test-EnvKey 'NVIDIA_API_KEY') {
        Write-Host 'Checking the NVIDIA Nemotron API key saved in .env...'
        $checkNv = & node $setKey '--provider' 'nemotron' --check 2>&1
        if ($LASTEXITCODE -eq 0) {
            Write-Host 'The saved NVIDIA key works. Nemotron is the main model.'
            $nemotronOk = $true
        } else {
            Write-Host 'The saved NVIDIA key does not work. Enter a new one.' -ForegroundColor Yellow
            $checkNv | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
            $nemotronOk = Set-ProviderKey 'nemotron' 'NVIDIA Nemotron' 'https://build.nvidia.com' $nemotronHelp
        }
    } elseif ($SkipKey) {
        Write-Host 'Skipped the NVIDIA Nemotron API key. Local command mode only.'
    } else {
        $nemotronOk = Set-ProviderKey 'nemotron' 'NVIDIA Nemotron' 'https://build.nvidia.com' $nemotronHelp
    }
}

# 3b. Gemini key. This is the fallback when Nemotron fails.
if (-not $fail) {
    if ($GeminiKey) {
        & node $setKey $GeminiKey
        if ($LASTEXITCODE -ne 0) { Write-Host 'The Gemini key was not saved. JARVIS uses Nemotron alone.' -ForegroundColor Yellow }
    } elseif (Test-EnvKey 'GEMINI_API_KEY') {
        Write-Host 'Checking the Gemini API key saved in .env...'
        $check = & node $setKey --check 2>&1
        if ($LASTEXITCODE -eq 0) {
            Write-Host 'The saved Gemini key works. It is the fallback when Nemotron fails.'
        } else {
            Write-Host 'The saved Gemini key does not work. Enter a new one.' -ForegroundColor Yellow
            $check | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
            [void](Set-ProviderKey 'gemini' 'Gemini' 'https://aistudio.google.com/apikey' $geminiHelp)
        }
    } elseif ($SkipKey) {
        Write-Host 'Skipped the Gemini API key.'
    } else {
        $addGemini = $false
        if (-not $nemotronOk) {
            Write-Host ''
            Write-Host 'The Nemotron key is not saved. A Gemini key is then the only model, and it is optional.' -ForegroundColor Yellow
            Write-Host 'You can also type skip. JARVIS then runs in local command mode only.'
            $addGemini = $true
        } else {
            $ans = Read-Host 'Add an optional Gemini API key as the fallback when Nemotron fails? (y/N)'
            if ($ans -match '^[yY]') { $addGemini = $true }
        }
        if ($addGemini) {
            [void](Set-ProviderKey 'gemini' 'Gemini' 'https://aistudio.google.com/apikey' $geminiHelp)
        }
    }
}

# 4. Start with Windows.
if (-not $fail -and -not $NoAutostart) {
    $ans = Read-Host 'Start JARVIS automatically when you sign in to Windows? (y/N)'
    if ($ans -match '^[yY]') {
        $out = & $py $tray --enable-autostart
        Write-Host ($out -join ' ')
    } else {
        Write-Host 'Autostart is off. You can turn it on later from the tray menu.'
    }
}

# 5. Desktop shortcut.
if (-not $fail -and -not $NoShortcut) {
    $ans = Read-Host 'Create a JARVIS shortcut on the Desktop? (Y/n)'
    if ($ans -eq '' -or $ans -match '^[yY]') {
        try {
            $desktop = [Environment]::GetFolderPath('Desktop')
            $lnk = Join-Path $desktop 'JARVIS.lnk'
            $shell = New-Object -ComObject WScript.Shell
            $sc = $shell.CreateShortcut($lnk)
            $sc.TargetPath = Join-Path $PSScriptRoot 'JARVIS.cmd'
            $sc.WorkingDirectory = $PSScriptRoot
            $sc.Description = 'Start JARVIS'
            $icon = Join-Path $PSScriptRoot 'agent\data\jarvis.ico'
            if (Test-Path -LiteralPath $icon) { $sc.IconLocation = $icon }
            $sc.Save()
            Write-Host "Shortcut created: $lnk"
        } catch {
            Write-Host "Could not create the shortcut: $($_.Exception.Message)" -ForegroundColor Yellow
        }
    }
}

# 6. Start JARVIS.
if (-not $fail -and -not $NoStart) {
    Start-Process -FilePath $pyw -ArgumentList @("`"$tray`"") -WindowStyle Hidden
    Write-Host ''
    Write-Host 'JARVIS is running in the system tray.' -ForegroundColor Cyan
    Write-Host 'Press Ctrl+Alt+J in any app to open it.'
    Write-Host 'Press Ctrl+Alt+V to turn voice command on or off.'
}

if ($fail) {
    if (-not $NoPause) { Read-Host 'Press Enter to close' | Out-Null }
    exit 1
}
if (-not $NoPause -and -not $NoStart) { Read-Host 'Press Enter to close' | Out-Null }
