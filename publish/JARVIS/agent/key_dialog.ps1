# Small window for the JARVIS tray menu: paste a Gemini or NVIDIA Nemotron API key, check it, save it to .env.
# Usage: powershell -File key_dialog.ps1 [-Provider gemini|nemotron]
# Exit code 0 = a new key was saved. Exit code 1 = the user closed the window or did not save a key.
param(
    [ValidateSet('gemini', 'nemotron')]
    [string]$Provider = 'gemini'
)
$ErrorActionPreference = 'Stop'
$isNvidia = ($Provider -eq 'nemotron')
$title = if ($isNvidia) { 'JARVIS - NVIDIA Nemotron API key' } else { 'JARVIS - Gemini API key' }
$intro = if ($isNvidia) { "NVIDIA Nemotron is the main model. Paste your key, then click Check and save.`n1. Open https://build.nvidia.com and sign in.`n2. Open a Nemotron model and click Generate API Key. Copy the key." } else { "Gemini is optional. It is the fallback when Nemotron fails. Paste your key, then click Check and save.`n1. Open https://aistudio.google.com/apikey and sign in.`n2. Click Create API key. Copy the key." }
$linkText = if ($isNvidia) { 'Open https://build.nvidia.com' } else { 'Open https://aistudio.google.com/apikey' }
$linkUrl = if ($isNvidia) { 'https://build.nvidia.com' } else { 'https://aistudio.google.com/apikey' }
$checking = if ($isNvidia) { 'Checking the key with NVIDIA...' } else { 'Checking the key with Google...' }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$setKey = Join-Path $PSScriptRoot 'set-key.mjs'
$node = $env:JARVIS_NODE
if (-not $node) { $node = 'node' }

$form = New-Object System.Windows.Forms.Form
$form.Text = $title
$form.ClientSize = New-Object System.Drawing.Size(540, 316)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$form.Font = New-Object System.Drawing.Font('Segoe UI', 10)

$lbl = New-Object System.Windows.Forms.Label
$lbl.Text = $intro
$lbl.Location = New-Object System.Drawing.Point(16, 14)
$lbl.Size = New-Object System.Drawing.Size(508, 72)
$form.Controls.Add($lbl)

$lnk = New-Object System.Windows.Forms.LinkLabel
$lnk.Text = $linkText
$lnk.Location = New-Object System.Drawing.Point(16, 90)
$lnk.Size = New-Object System.Drawing.Size(508, 22)
$lnk.Add_LinkClicked({ try { Start-Process $linkUrl } catch {} })
$form.Controls.Add($lnk)

$box = New-Object System.Windows.Forms.TextBox
$box.Location = New-Object System.Drawing.Point(16, 118)
$box.Size = New-Object System.Drawing.Size(508, 28)
$box.UseSystemPasswordChar = $true
$form.Controls.Add($box)

$chk = New-Object System.Windows.Forms.CheckBox
$chk.Text = 'Show key'
$chk.Location = New-Object System.Drawing.Point(16, 152)
$chk.Size = New-Object System.Drawing.Size(140, 24)
$chk.Add_CheckedChanged({ $box.UseSystemPasswordChar = -not $chk.Checked })
$form.Controls.Add($chk)

$msg = New-Object System.Windows.Forms.Label
$msg.Location = New-Object System.Drawing.Point(16, 184)
$msg.Size = New-Object System.Drawing.Size(508, 70)
$msg.Text = ''
$form.Controls.Add($msg)

$save = New-Object System.Windows.Forms.Button
$save.Text = 'Check and save'
$save.Location = New-Object System.Drawing.Point(314, 270)
$save.Size = New-Object System.Drawing.Size(126, 32)
$form.Controls.Add($save)

$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = 'Cancel'
$cancel.Location = New-Object System.Drawing.Point(446, 270)
$cancel.Size = New-Object System.Drawing.Size(78, 32)
$cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
$form.Controls.Add($cancel)

$form.AcceptButton = $save
$script:saved = $false

$save.Add_Click({
    $key = $box.Text.Trim()
    if (-not $key) {
        $msg.ForeColor = [System.Drawing.Color]::DarkRed
        $msg.Text = 'Paste your key in the box first.'
        return
    }
    $save.Enabled = $false
    $cancel.Enabled = $false
    $msg.ForeColor = [System.Drawing.Color]::DimGray
    $msg.Text = $checking
    $form.Refresh()
    try {
        $output = $key | & $node $setKey '--stdin' '--provider' $Provider 2>&1 | Out-String
        $code = $LASTEXITCODE
    } catch {
        $output = $_.Exception.Message
        $code = 1
    }
    $key = $null
    if ($code -eq 0) {
        $box.Text = ''
        $script:saved = $true
        $form.DialogResult = [System.Windows.Forms.DialogResult]::OK
        $form.Close()
    } else {
        $lines = @($output -split "`r?`n" | Where-Object { $_.Trim() })
        $fail = @($lines | Where-Object { $_ -match '^\s*FAILED:' })
        $last = ''
        if ($fail.Count -gt 0) { $last = $fail[-1].Trim() }
        elseif ($lines.Count -gt 0) { $last = $lines[-1].Trim() }
        $last = $last -replace '^FAILED:\s*', ''
        if (-not $last) { $last = 'The key did not work. Copy the key again and paste it.' }
        if ($last.Length -gt 320) { $last = $last.Substring(0, 320) }
        $save.Enabled = $true
        $cancel.Enabled = $true
        $msg.ForeColor = [System.Drawing.Color]::DarkRed
        $msg.Text = $last
    }
})

$form.Add_Shown({ $form.Activate(); $box.Focus() })
[void]$form.ShowDialog()
if ($script:saved) { exit 0 } else { exit 1 }
