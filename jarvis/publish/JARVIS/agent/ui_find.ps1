# Find and act on controls through Windows UI Automation.
# Single mode: reads one JSON object from stdin and prints one JSON object.
# Serve mode (-Serve): answers newline-delimited JSON requests on 127.0.0.1:$Port until the parent process exits.
#
# Request fields:
#   query, controlType, window, index   search for controls (see below)
#   ref                                 use a control found by an earlier search (valid while the helper runs)
#   action                              invoke | set_value | get_value | scroll_into_view | focus | locate |
#                                       activate_window | restore_window
#   value                               text for set_value
# Search response: { ok, scope, query, controlType, count, matches: [{ name, type, x, y, width, height, enabled,
#                    offscreen, automationId, className, exact, window, ref }] }
# Action response: { ok, action, performed, unsupported?, target: {...}, value? }
#                  or { ok: false, notFound: true, error } / { ok: false, denied: true, error }
param([switch]$Serve, [int]$Port = 8766, [int]$ParentPid = 0)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
try {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class JarvisNative {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr h, uint access, out IntPtr tok);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr tok, int cls, out uint info, int len, out int ret);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  public static bool SelfElevated() {
    try {
      IntPtr p = OpenProcess(0x1000, false, (uint)System.Diagnostics.Process.GetCurrentProcess().Id);
      if (p == IntPtr.Zero) return false;
      try {
        IntPtr tok;
        if (!OpenProcessToken(p, 0x0008, out tok)) return false;
        try {
          uint elev = 0; int ret;
          if (!GetTokenInformation(tok, 20, out elev, 4, out ret)) return false;
          return elev != 0;
        } finally { CloseHandle(tok); }
      } finally { CloseHandle(p); }
    } catch { return false; }
  }
  public static bool WindowElevated(IntPtr hwnd) {
    // True when the window belongs to another account level we cannot open (usually an administrator window).
    try {
      if (hwnd == IntPtr.Zero) return false;
      uint pid; GetWindowThreadProcessId(hwnd, out pid);
      if (pid == 0) return false;
      IntPtr p = OpenProcess(0x1000, false, pid);
      if (p == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5;
      try {
        if (SelfElevated()) return false;
        IntPtr tok;
        if (!OpenProcessToken(p, 0x0008, out tok)) return Marshal.GetLastWin32Error() == 5;
        try {
          uint elev = 0; int ret;
          if (!GetTokenInformation(tok, 20, out elev, 4, out ret)) return false;
          return elev != 0;
        } finally { CloseHandle(tok); }
      } finally { CloseHandle(p); }
    } catch { return false; }
  }
  public static void ForceForeground(IntPtr hwnd) {
    try {
      if (hwnd == IntPtr.Zero) return;
      if (IsIconic(hwnd)) { ShowWindowAsync(hwnd, 9); }
      ShowWindowAsync(hwnd, 5);
      SetForegroundWindow(hwnd);
    } catch {}
  }
}
"@
} catch {}

$script:ElCache = @{}
$script:ElSeq = 0
$ADMIN_ERROR = "This window runs as administrator. Restart JARVIS as administrator (tray menu: Restart as administrator) to control it."

function ConvertTo-JsonCompact($obj) {
  return ($obj | ConvertTo-Json -Depth 7 -Compress)
}

function Get-UiTypes {
  $AE = [System.Windows.Automation.AutomationElement]
  $TS = [System.Windows.Automation.TreeScope]
  $CT = [System.Windows.Automation.ControlType]
  $PC = [System.Windows.Automation.PropertyCondition]
  return @{ AE = $AE; TS = $TS; CT = $CT; PC = $PC }
}

$ui = Get-UiTypes
$AE = $ui.AE
$TS = $ui.TS
$CT = $ui.CT
$PC = $ui.PC

$typeMap = @{
  "button" = $CT::Button; "edit" = $CT::Edit; "textfield" = $CT::Edit; "textbox" = $CT::Edit; "input" = $CT::Edit;
  "checkbox" = $CT::CheckBox; "radiobutton" = $CT::RadioButton; "link" = $CT::Hyperlink; "hyperlink" = $CT::Hyperlink;
  "tab" = $CT::TabItem; "menuitem" = $CT::MenuItem; "menu" = $CT::MenuItem; "combobox" = $CT::ComboBox;
  "listitem" = $CT::ListItem; "treeitem" = $CT::TreeItem; "text" = $CT::Text; "splitbutton" = $CT::SplitButton;
  "document" = $CT::Document; "editor" = $CT::Document; "textarea" = $CT::Document;
}

function Resolve-WindowInfo([string]$window) {
  # Returns @{ el; name; hwnd } for a named window or the active window. $null when not found.
  $w = ([string]$window).Trim()
  $low = $w.ToLower()
  if (-not $w -or $low -eq "active" -or $low -eq "current") {
    try {
      $hwnd = [JarvisNative]::GetForegroundWindow()
      if ($hwnd -ne [IntPtr]::Zero) {
        $el = $AE::FromHandle($hwnd)
        if ($null -ne $el) {
          $n = ""
          try { $n = [string]$el.Current.Name } catch {}
          return @{ el = $el; name = $n; hwnd = $hwnd }
        }
      }
    } catch {}
    return $null
  }
  if ($low -eq "all" -or $low -eq "desktop") { return $null }
  try {
    foreach ($el in $AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
      try {
        $n = [string]$el.Current.Name
        if ($n -and $n.IndexOf($w, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
          return @{ el = $el; name = $n; hwnd = [IntPtr]$el.Current.NativeWindowHandle }
        }
      } catch {}
    }
  } catch {}
  return $null
}

function Get-TopHwnd($element) {
  # Walk up to the window that owns the control, so the window can be restored even when its title changes.
  try {
    $walk = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $cur = $element
    for ($i = 0; $i -lt 12; $i++) {
      if ($null -eq $cur) { break }
      try {
        $h = [IntPtr]$cur.Current.NativeWindowHandle
        if ($h -ne [IntPtr]::Zero) { return $h }
      } catch {}
      try { $cur = $walk.GetParent($cur) } catch { break }
    }
  } catch {}
  return [IntPtr]::Zero
}

function Get-RefFor($element, [string]$windowName) {
  $script:ElSeq++
  if ($script:ElCache.Count -gt 400) { $script:ElCache = @{} }
  $ref = "e" + $script:ElSeq
  $script:ElCache[$ref] = @{ el = $element; window = $windowName; hwnd = (Get-TopHwnd $element) }
  return $ref
}

function Get-ElementByRef([string]$ref) {
  if ($ref -and $script:ElCache.ContainsKey($ref)) { return $script:ElCache[$ref] }
  return $null
}

function Get-ElementInfo($e, [string]$windowName) {
  try {
    $name = [string]$e.Current.Name
    $r = $e.Current.BoundingRectangle
    $isOff = [bool]$e.Current.IsOffscreen
    if ($r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0) { $isOff = $true }
    $x = 0; $y = 0; $w = 0; $h = 0
    if (-not $r.IsEmpty) {
      $x = [int][Math]::Round($r.Left + $r.Width / 2)
      $y = [int][Math]::Round($r.Top + $r.Height / 2)
      $w = [int][Math]::Round($r.Width)
      $h = [int][Math]::Round($r.Height)
    }
    return [ordered]@{
      name = $name
      type = (([string]$e.Current.ControlType.ProgrammaticName) -replace '^ControlType\.', '')
      x = $x; y = $y; width = $w; height = $h
      enabled = [bool]$e.Current.IsEnabled
      offscreen = $isOff
      automationId = [string]$e.Current.AutomationId
      className = [string]$e.Current.ClassName
      window = $windowName
      ref = (Get-RefFor $e $windowName)
    }
  } catch {
    return $null
  }
}

function Find-Controls($req) {
  # Returns @{ ok; denied; error; scopeName; items = list of @{ el; info; exact } }
  $query = [string]$req.query
  $ctype = ([string]$req.controlType).Trim().ToLower()
  $window = ([string]$req.window).Trim()
  $isFieldSearch = ($ctype -eq "field" -or $ctype -eq "text field")
  $wantType = $null
  if ($ctype -and $ctype -ne "any" -and $ctype -ne "all" -and -not $isFieldSearch) {
    if (-not $typeMap.ContainsKey($ctype)) {
      return @{ ok = $false; denied = $false; error = "Unknown control type: $ctype. Use button, edit, field, document, checkbox, link, tab, menuitem, combobox, listitem, treeitem, text or any."; items = @() }
    }
    $wantType = $typeMap[$ctype]
  }

  $lowWin = $window.ToLower()
  $scopeEl = $null
  $scopeName = "desktop"
  if (-not $window -or $lowWin -eq "active" -or $lowWin -eq "current") {
    # Active window first. If it has no title (for example the lock screen), search the whole desktop.
    $active = Resolve-WindowInfo ""
    if ($null -ne $active -and $active.name) { $scopeEl = $active.el; $scopeName = $active.name }
  } elseif ($lowWin -ne "all" -and $lowWin -ne "desktop") {
    $found = Resolve-WindowInfo $window
    if ($null -eq $found) {
      return @{ ok = $false; denied = $false; error = "No open window has a title that contains '$window'."; items = @() }
    }
    $scopeEl = $found.el
    $scopeName = $found.name
  }
  if ($null -eq $scopeEl) {
    $scopeEl = $AE::RootElement
    $scopeName = "desktop"
  } else {
    # An administrator window cannot be read from a normal process. Say so clearly.
    try {
      $h = [IntPtr]$scopeEl.Current.NativeWindowHandle
      if ($h -ne [IntPtr]::Zero -and [JarvisNative]::WindowElevated($h)) {
        return @{ ok = $false; denied = $true; error = $ADMIN_ERROR; items = @() }
      }
    } catch {}
  }

  $condition = [System.Windows.Automation.Condition]::TrueCondition
  if ($isFieldSearch) {
    $editCond = New-Object $PC($AE::ControlTypeProperty, $CT::Edit)
    $docCond = New-Object $PC($AE::ControlTypeProperty, $CT::Document)
    $condition = New-Object System.Windows.Automation.OrCondition -ArgumentList (, @($editCond, $docCond))
  } elseif ($null -ne $wantType) {
    $condition = New-Object $PC($AE::ControlTypeProperty, $wantType)
  }

  try {
    $all = $scopeEl.FindAll($TS::Descendants, $condition)
  } catch {
    $msg = [string]$_.Exception.Message
    if ($msg -match "0x80070005|denied|elevat|not have permission") {
      return @{ ok = $false; denied = $true; error = $ADMIN_ERROR; items = @() }
    }
    return @{ ok = $false; denied = $false; error = ("UI Automation search failed: " + $msg); items = @() }
  }

  $needle = $query.Trim()
  $items = New-Object System.Collections.ArrayList
  foreach ($e in $all) {
    try {
      $name = [string]$e.Current.Name
      if ($needle) {
        if (-not $name -or $name.IndexOf($needle, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
      } elseif (-not $name) { continue }
      $r = $e.Current.BoundingRectangle
      if ($r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0) { continue }
      $isExact = [bool]($needle -and $name.Trim().ToLower() -eq $needle.ToLower())
      [void]$items.Add(@{ el = $e; name = $name; exact = $isExact; offscreen = [bool]$e.Current.IsOffscreen; enabled = [bool]$e.Current.IsEnabled; y = $r.Top; x = $r.Left })
    } catch {}
    if ($items.Count -ge 80) { break }
  }
  return @{ ok = $true; denied = $false; error = ""; scopeName = $scopeName; items = $items }
}

function Sort-Items($items) {
  return @($items | Sort-Object `
    @{ Expression = { if ($_.exact) { 0 } else { 1 } } }, `
    @{ Expression = { if ($_.offscreen) { 1 } else { 0 } } }, `
    @{ Expression = { if ($_.enabled) { 0 } else { 1 } } }, `
    @{ Expression = { $_.y } }, `
    @{ Expression = { $_.x } })
}

function Build-Match($item, [string]$scopeName) {
  $info = Get-ElementInfo $item.el $scopeName
  if ($null -eq $info) { return $null }
  $info["exact"] = [bool]$item.exact
  return $info
}

function Invoke-Search($req) {
  try {
    $found = Find-Controls $req
    if (-not $found.ok) {
      return @{ ok = $false; denied = [bool]$found.denied; error = $found.error; matches = @() }
    }
    $sorted = Sort-Items $found.items
    $matches = New-Object System.Collections.ArrayList
    foreach ($it in $sorted) {
      if ($matches.Count -ge 30) { break }
      $m = Build-Match $it $found.scopeName
      if ($null -ne $m) { [void]$matches.Add($m) }
    }
    return @{ ok = $true; scope = $found.scopeName; query = [string]$req.query; controlType = ([string]$req.controlType).Trim().ToLower(); count = $matches.Count; matches = $matches }
  } catch {
    return @{ ok = $false; error = ("UI Automation search failed: " + $_.Exception.Message); matches = @() }
  }
}

function Show-WindowEntry($win) {
  try {
    $p = $null
    if ($win.el.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$p)) {
      if ($p.Current.WindowVisualState -eq [System.Windows.Automation.WindowVisualState]::Minimized) {
        $p.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Normal)
      }
    }
  } catch {}
  try { if ($win.hwnd -ne [IntPtr]::Zero) { [void][JarvisNative]::ShowWindowAsync([IntPtr]$win.hwnd, 9) } } catch {}
  try { [JarvisNative]::ForceForeground([IntPtr]$win.hwnd) } catch {}
  try { $win.el.SetFocus() } catch {}
  Start-Sleep -Milliseconds 180
  try { return (Get-ElementInfo $win.el $win.name) } catch { return $null }
}

function Invoke-ElementAction($entry, [string]$action, [string]$value) {
  $el = $entry.el
  $info = Get-ElementInfo $el $entry.window
  if ($null -eq $info) {
    return @{ ok = $false; notFound = $true; error = "The control is no longer on screen. Find it again."; matches = @() }
  }
  $unsupported = @{ ok = $true; action = $action; performed = $false; unsupported = $true; target = $info }
  switch ($action) {
    "locate" { return @{ ok = $true; action = $action; performed = $true; target = $info } }
    "prepare" {
      # Bring the control's window to the front, restore it when minimized, and scroll the control into view.
      try {
        $h = $entry.hwnd
        if ($null -eq $h -or $h -eq [IntPtr]::Zero) { $h = Get-TopHwnd $el }
        if ($h -ne [IntPtr]::Zero) {
          try { [void][JarvisNative]::ShowWindowAsync([IntPtr]$h, 9) } catch {}
          try { [JarvisNative]::ForceForeground([IntPtr]$h) } catch {}
          Start-Sleep -Milliseconds 120
        }
      } catch {}
      try {
        $offNow = $false
        try { $offNow = [bool]$el.Current.IsOffscreen } catch {}
        $rNow = $el.Current.BoundingRectangle
        if ($rNow.IsEmpty) { $offNow = $true }
        if ($offNow) {
          $sp = $null
          if ($el.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern, [ref]$sp)) {
            $sp.ScrollIntoView()
            Start-Sleep -Milliseconds 180
          }
        }
      } catch {}
      $fresh = Get-ElementInfo $el $entry.window
      if ($null -eq $fresh) { return @{ ok = $false; notFound = $true; error = "The control is no longer on screen. Find it again."; matches = @() } }
      return @{ ok = $true; action = $action; performed = $true; target = $fresh }
    }
    "invoke" {
      try {
        $p = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) {
          $p.Invoke()
          return @{ ok = $true; action = $action; performed = $true; target = $info }
        }
      } catch {}
      return $unsupported
    }
    "set_value" {
      try {
        $p = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
          if ($p.Current.IsReadOnly) { return $unsupported }
          $p.SetValue([string]$value)
          return @{ ok = $true; action = $action; performed = $true; target = $info }
        }
      } catch {}
      return $unsupported
    }
    "get_value" {
      try {
        $p = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
          return @{ ok = $true; action = $action; performed = $true; value = [string]$p.Current.Value; target = $info }
        }
      } catch {}
      return $unsupported
    }
    "scroll_into_view" {
      try {
        $p = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern, [ref]$p)) {
          $p.ScrollIntoView()
          Start-Sleep -Milliseconds 180
          $fresh = Get-ElementInfo $el $entry.window
          return @{ ok = $true; action = $action; performed = $true; target = $fresh }
        }
      } catch {}
      return $unsupported
    }
    "focus" {
      try {
        $el.SetFocus()
        return @{ ok = $true; action = $action; performed = $true; target = $info }
      } catch {}
      return $unsupported
    }
    default {
      return @{ ok = $false; error = "Unknown UI Automation action: $action"; matches = @() }
    }
  }
}

function Invoke-UiRequest([string]$raw) {
  try {
    if ([string]::IsNullOrWhiteSpace($raw)) { $raw = "{}" }
    $req = $raw | ConvertFrom-Json
    $action = ([string]$req.action).Trim().ToLower()
    $ref = ([string]$req.ref).Trim()
    $value = [string]$req.value

    if (-not $action) { return (ConvertTo-JsonCompact (Invoke-Search $req)) }

    if ($action -eq "activate_window" -or $action -eq "restore_window") {
      $win = Resolve-WindowInfo ([string]$req.window)
      if ($null -eq $win) {
        return (ConvertTo-JsonCompact @{ ok = $false; notFound = $true; error = ("No open window has a title that contains '" + [string]$req.window + "'."); matches = @() })
      }
      try {
        if ($win.hwnd -ne [IntPtr]::Zero -and [JarvisNative]::WindowElevated([IntPtr]$win.hwnd)) {
          return (ConvertTo-JsonCompact @{ ok = $false; denied = $true; error = $ADMIN_ERROR; matches = @() })
        }
      } catch {}
      $info = Show-WindowEntry $win
      return (ConvertTo-JsonCompact @{ ok = $true; action = $action; performed = $true; target = $info })
    }

    if ($ref) {
      $entry = Get-ElementByRef $ref
      if ($null -eq $entry) {
        return (ConvertTo-JsonCompact @{ ok = $false; notFound = $true; error = "The control reference is no longer valid. Find the control again."; matches = @() })
      }
      return (ConvertTo-JsonCompact (Invoke-ElementAction $entry $action $value))
    }

    $found = Find-Controls $req
    if (-not $found.ok) {
      return (ConvertTo-JsonCompact @{ ok = $false; denied = [bool]$found.denied; error = $found.error; matches = @() })
    }
    $sorted = Sort-Items $found.items
    if ($sorted.Count -eq 0) {
      return (ConvertTo-JsonCompact @{ ok = $false; notFound = $true; error = "No matching control was found."; matches = @() })
    }
    $idx = 0
    try { $idx = [int]$req.index } catch { $idx = 0 }
    if ($idx -lt 0) { $idx = 0 }
    if ($idx -ge $sorted.Count) { $idx = $sorted.Count - 1 }
    $entry = @{ el = $sorted[$idx].el; window = $found.scopeName; hwnd = (Get-TopHwnd $sorted[$idx].el) }
    return (ConvertTo-JsonCompact (Invoke-ElementAction $entry $action $value))
  } catch {
    return (ConvertTo-JsonCompact @{ ok = $false; error = ("UI Automation search failed: " + $_.Exception.Message); matches = @() })
  }
}

if ($Serve) {
  $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
  $listener.Start()
  while ($true) {
    # Stop when the agent process is gone, so no helper is left behind.
    if ($ParentPid -gt 0) {
      $alive = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
      if ($null -eq $alive) { break }
    }
    if (-not $listener.Pending()) { Start-Sleep -Milliseconds 120; continue }
    $client = $null
    try {
      $client = $listener.AcceptTcpClient()
      $client.ReceiveTimeout = 15000
      $stream = $client.GetStream()
      $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
      $line = $reader.ReadLine()
      if ($null -ne $line) {
        $resp = Invoke-UiRequest $line
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($resp + "`n")
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush()
      }
    } catch {
    } finally {
      if ($client) { try { $client.Close() } catch {} }
    }
  }
  exit 0
}

$raw = [Console]::In.ReadToEnd()
[Console]::Out.WriteLine((Invoke-UiRequest $raw))
