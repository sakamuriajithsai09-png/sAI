# Bootstrap for JARVIS-Setup.cmd. Setup-JARVIS.ps1 encodes this script (UTF-16LE base64)
# and puts it in the -EncodedCommand line of the setup file.
# The setup file holds the JARVIS package zip as base64 text after the #JARVIS-B64# marker.
# This script reads that zip, unpacks it and starts Install-JARVIS.cmd in the unpacked folder.
# Test hooks (optional): JARVIS_SETUP_PARENT sets the parent folder (default %LOCALAPPDATA%\Programs),
# JARVIS_SETUP_EXTRACT_ONLY=1 stops after unpacking.
$ErrorActionPreference = 'Stop'
try {
  $text = [IO.File]::ReadAllText($env:JARVIS_SETUP_SELF)
  $marker = '#JARVIS-B64#'
  $i = $text.IndexOf($marker)
  if ($i -lt 0) { throw 'This setup file is damaged. Download it again.' }
  $lines = $text.Substring($i + $marker.Length) -split "`r?`n" | Where-Object { $_.Trim() -ne '' }
  $zipBytes = [Convert]::FromBase64String(($lines -join '').Trim())

  $parent = $env:JARVIS_SETUP_PARENT
  if (-not $parent) { $parent = Join-Path $env:LOCALAPPDATA 'Programs' }
  $dest = Join-Path $parent 'JARVIS'

  Write-Host ''
  Write-Host 'JARVIS setup' -ForegroundColor Cyan
  Write-Host '------------'
  Write-Host ("Installing JARVIS to " + $dest)
  New-Item -ItemType Directory -Path $parent -Force | Out-Null

  $tmpZip = Join-Path ([IO.Path]::GetTempPath()) ("jarvis-setup-" + [Guid]::NewGuid().ToString('N') + ".zip")
  [IO.File]::WriteAllBytes($tmpZip, $zipBytes)
  try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $root = [IO.Path]::GetFullPath($parent)
    $zip = [IO.Compression.ZipFile]::OpenRead($tmpZip)
    try {
      foreach ($e in $zip.Entries) {
        $full = [IO.Path]::GetFullPath((Join-Path $root $e.FullName.Replace('/', '\')))
        if (-not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { continue }
        if ($e.Name -eq '') { New-Item -ItemType Directory -Path $full -Force | Out-Null; continue }
        New-Item -ItemType Directory -Path (Split-Path -Parent $full) -Force | Out-Null
        [IO.Compression.ZipFileExtensions]::ExtractToFile($e, $full, $true)
      }
    } finally { $zip.Dispose() }
  } finally {
    Remove-Item -LiteralPath $tmpZip -Force -ErrorAction SilentlyContinue
  }

  $install = Join-Path $dest 'Install-JARVIS.cmd'
  if (-not (Test-Path -LiteralPath $install)) { throw 'The setup files are missing. Download the setup file again.' }
  Write-Host ("Files are in " + $dest)
  if ($env:JARVIS_SETUP_EXTRACT_ONLY -eq '1') { Write-Host 'Extract only: done.'; exit 0 }

  Write-Host 'Starting the setup...'
  Start-Process -FilePath $install -WorkingDirectory $dest
} catch {
  Write-Host ('Setup failed: ' + $_.Exception.Message) -ForegroundColor Yellow
  if ($env:JARVIS_SETUP_EXTRACT_ONLY -ne '1') { Read-Host 'Press Enter to close' | Out-Null }
  exit 1
}
