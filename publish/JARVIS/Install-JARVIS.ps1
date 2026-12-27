# JARVIS setup for a new PC.
# Double-click Install-JARVIS.cmd in the JARVIS folder, or run:
#   powershell -NoProfile -ExecutionPolicy Bypass -File Install-JARVIS.ps1
# The setup asks each user to paste their own Gemini API key and checks it with Google.
# Options:
#   -GeminiKey <key>   save this Gemini API key without a prompt (for scripted installs)
#   -SkipKey           do not ask for a Gemini API key (local command mode only)
#   -NoAutostart       do not ask to start JARVIS with Windows
#   -NoShortcut        do not create a Desktop shortcut
#   -NoStart           set up only, do not start JARVIS
#   -NoPause           do not wait for Enter at the end
param(
    [string]$GeminiKey = "",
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

# 3. Gemini API key.
if (-not $fail) {
    $hasKey = $false
    if (Test-Path -LiteralPath $envFile) {
        foreach ($line in Get-Content -LiteralPath $envFile) {
            if ($line -match '^\s*GEMINI_API_KEY\s*=\s*\S+') { $hasKey = $true }
        }
    }
    $askKey = $false
    if ($GeminiKey) {
        & node $setKey $GeminiKey
        if ($LASTEXITCODE -ne 0) {
            Write-Host 'The key was not saved. Simple local commands still work without a key.' -ForegroundColor Yellow
        }
    } elseif ($hasKey) {
        Write-Host 'Checking the Gemini API key saved in .env...'
        $check = & node $setKey --check 2>&1
        if ($LASTEXITCODE -eq 0) {
            Write-Host 'The saved key works.'
        } else {
            Write-Host 'The saved key does not work. Enter a new key.' -ForegroundColor Yellow
            $check | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
            $askKey = $true
        }
    } elseif ($SkipKey) {
        Write-Host 'Skipped the Gemini API key. Local command mode only.'
    } else {
        $askKey = $true
    }
    if ($askKey) {
        Write-Host ''
        Write-Host 'JARVIS needs your own free Google Gemini API key for full conversation.'
        Write-Host 'Get a key at https://aistudio.google.com/apikey (copy it from there).'
        $saved = $false
        while (-not $saved) {
            Write-Host ''
            $sec = Read-Host 'Paste your Gemini API key here and press Enter (or type skip)' -AsSecureString
            $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
            try {
                $ans = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
            } finally {
                [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
            }
            if ($ans -match '^skip$|^s$') {
                Write-Host 'Skipped. Without a key, JARVIS runs in local command mode only.' -ForegroundColor Yellow
                Write-Host 'Add your key later from the JARVIS tray menu: Change Gemini API key'
                break
            }
            if (-not $ans) {
                Write-Host 'No key entered. Please paste your key, or type skip.' -ForegroundColor Yellow
                continue
            }
            & node $setKey $ans
            $keyOk = ($LASTEXITCODE -eq 0)
            $ans = $null
            if ($keyOk) {
                $saved = $true
            } else {
                Write-Host 'That key did not work. Copy the key again from https://aistudio.google.com/apikey and paste it.' -ForegroundColor Yellow
            }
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
