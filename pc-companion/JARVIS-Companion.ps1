# JARVIS Windows companion. Runs locally, never listens for remote commands.
Add-Type -AssemblyName System.Windows.Forms
$ErrorActionPreference = 'Stop'
$apps = @{ notepad = "$env:WINDIR\System32\notepad.exe"; calculator = "$env:WINDIR\System32\calc.exe"; paint = "$env:WINDIR\System32\mspaint.exe" }
$names = @{ notepad = 'Notepad'; calculator = 'Calculator'; paint = 'Paint' }
while ($true) {
    $picker = New-Object System.Windows.Forms.OpenFileDialog
    $picker.Title = 'JARVIS - Select a launch request'
    $picker.Filter = 'JARVIS requests (*.jarvis.json)|*.jarvis.json'
    if ($picker.ShowDialog() -ne 'OK') { $picker.Dispose(); break }
    $file = $picker.FileName
    $picker.Dispose()
    try {
        if ((Get-Item -LiteralPath $file).Length -gt 16384) { throw 'Request is too large.' }
        $task = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
        $keys = @($task.PSObject.Properties.Name)
        if ($keys.Count -ne 3 -or $keys -notcontains 'version' -or $keys -notcontains 'kind' -or $keys -notcontains 'target' -or $task.version -ne 1 -or $task.target -isnot [string]) { throw 'Invalid launch request.' }
        if ($task.kind -ceq 'app') {
            if (@('notepad', 'calculator', 'paint') -cnotcontains $task.target) { throw 'App is not allowlisted.' }
            $target = $apps[$task.target]
            if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw 'This app is not installed in its expected Windows location.' }
            $label = $names[$task.target]
        } elseif ($task.kind -ceq 'website') {
            $uri = $null
            if (-not [Uri]::TryCreate($task.target, [UriKind]::Absolute, [ref]$uri)) { throw 'Invalid website address.' }
            if ($uri.Scheme -ne 'https' -or $uri.UserInfo -or -not $uri.IsDefaultPort -or $uri.HostNameType -ne [UriHostNameType]::Dns -or $uri.DnsSafeHost -notmatch '\.' -or $uri.DnsSafeHost -match '(^|\.)(localhost|local|internal|test|invalid)$') { throw 'Only public HTTPS websites are allowed.' }
            $target = $uri.AbsoluteUri
            $label = $target
        } else { throw 'Only app and website launches are supported.' }
        $approved = [System.Windows.Forms.MessageBox]::Show("Open this on your PC?`n`n$label`n`nNo files, commands or account data will be sent to JARVIS.", 'JARVIS - Approve launch', 'YesNo', 'Question', 'Button2')
        if ($approved -eq 'Yes') {
            Start-Process -FilePath $target
            [System.Windows.Forms.MessageBox]::Show('Launch request sent to Windows.', 'JARVIS') | Out-Null
        }
    } catch {
        [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'JARVIS - Unable to launch', 'OK', 'Error') | Out-Null
    }
}