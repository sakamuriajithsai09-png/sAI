# JARVIS background voice helper (Windows PowerShell, System.Speech + SAPI).
# No browser is needed. Files are used for the link with Python 3 (works from pythonw.exe).
# Modes:
#   check  - verify a speech recognizer, microphone input and voices work.
#   listen - continuous dictation on the default microphone.
#            Writes a ReadyFile when the microphone is active.
#            Writes each heard phrase to its own file in HeardDir (no lost phrases).
#            Pauses while PauseFile exists.
#   speak  - watches SpeakFile. When it has text, speaks it, clears the file,
#            then removes PauseFile so listening starts again.
#            A StopFile stops the speech at once (barge-in).
param(
  [Parameter(Position=0)][string]$Mode = "check",
  [string]$PauseFile = "",
  [string]$ReadyFile = "",
  [string]$HeardDir = "",
  [string]$SpeakFile = "",
  [string]$StopFile = "",
  [string]$Language = "",
  [int]$ParentPid = 0
)
$ErrorActionPreference = "Stop"
$utf8 = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Speech

function Test-TrayAlive {
  if ($ParentPid -le 0) { return $true }
  try {
    $p = Get-Process -Id $ParentPid -ErrorAction Stop
    return (-not $p.HasExited)
  } catch {
    return $false
  }
}

function Clear-PauseFile {
  if ($PauseFile) {
    try { if ([System.IO.File]::Exists($PauseFile)) { [System.IO.File]::Delete($PauseFile) } } catch {}
  }
}

function Get-JarvisRecognizers {
  $recs = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
  if (-not $recs -or $recs.Count -eq 0) { throw "No Windows speech recognizer is installed." }
  return @($recs)
}

function Get-JarvisRecognizer {
  $recs = Get-JarvisRecognizers
  if ($Language) {
    $want = $Language.Trim().ToLower()
    $hit = $recs | Where-Object {
      $name = $_.Culture.Name.ToLower()
      ($name -eq $want) -or $name.StartsWith($want + "-") -or ($_.Culture.TwoLetterISOLanguageName.ToLower() -eq $want)
    } | Select-Object -First 1
    if (-not $hit) {
      $names = ($recs | ForEach-Object { $_.Culture.Name }) -join ", "
      throw ("No speech recognizer for language " + $Language + ". Installed recognizers: " + $names)
    }
    return $hit
  }
  $en = $recs | Where-Object { $_.Culture.Name -like "en-*" } | Select-Object -First 1
  if ($en) { return $en }
  return $recs[0]
}

if ($Mode -eq "check") {
  try {
    $recs = Get-JarvisRecognizers
    Write-Output ("installed recognizers: " + (($recs | ForEach-Object { $_.Culture.Name + " (" + $_.Name + ")" }) -join ", "))
    $rec = Get-JarvisRecognizer
    $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($rec)
    $engine.SetInputToDefaultAudioDevice()
    $engine.Dispose()
    $sapi = New-Object -ComObject SAPI.SpVoice
    $voices = ($sapi.GetVoices() | ForEach-Object { $_.GetDescription() }) -join ", "
    Write-Output ("recognizer: " + $rec.Culture.Name + " (" + $rec.Name + ")")
    Write-Output "input: ok"
    Write-Output ("voices: " + $voices)
  } catch {
    Write-Output ("check failed: " + $_.Exception.Message)
    exit 1
  }
  exit 0
}

if ($Mode -eq "speak") {
  $sapi = New-Object -ComObject SAPI.SpVoice
  try { $sapi.Rate = 1 } catch {}
  if ($SpeakFile) { try { [System.IO.File]::WriteAllText($SpeakFile, "", $utf8) } catch {} }
  $checks = 0
  while ($true) {
    $checks++
    if ($checks -ge 20) {
      $checks = 0
      if (-not (Test-TrayAlive)) { Clear-PauseFile; exit 0 }
    }
    $text = ""
    try {
      if ($SpeakFile -and [System.IO.File]::Exists($SpeakFile)) {
        $text = ([System.IO.File]::ReadAllText($SpeakFile, $utf8)).Trim()
        if ($text) { [System.IO.File]::WriteAllText($SpeakFile, "", $utf8) }
      }
    } catch { $text = "" }
    if ($text) {
      try {
        # Speak asynchronously so a StopFile can stop it at once.
        $sapi.Speak($text, 1) | Out-Null
        $spoke = 0
        while (-not $sapi.WaitUntilDone(25)) {
          if ($StopFile -and [System.IO.File]::Exists($StopFile)) {
            try { $sapi.Speak("", 2) | Out-Null } catch {}
            break
          }
          $spoke++
          if ($spoke -ge 40) {
            $spoke = 0
            if (-not (Test-TrayAlive)) {
              try { $sapi.Speak("", 2) | Out-Null } catch {}
              Clear-PauseFile
              exit 0
            }
          }
        }
      } catch {}
      if ($StopFile) {
        try { if ([System.IO.File]::Exists($StopFile)) { [System.IO.File]::Delete($StopFile) } } catch {}
      }
      Clear-PauseFile
    } else {
      Start-Sleep -Milliseconds 35
    }
  }
  exit 0
}

if ($Mode -eq "listen") {
  try {
    $rec = Get-JarvisRecognizer
    $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($rec)
    $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    $engine.SetInputToDefaultAudioDevice()
  } catch {
    exit 1
  }
  if ($ReadyFile) { try { [System.IO.File]::WriteAllText($ReadyFile, "1", $utf8) } catch {} }
  while ($true) {
    if (-not (Test-TrayAlive)) {
      Clear-PauseFile
      if ($ReadyFile) { try { if ([System.IO.File]::Exists($ReadyFile)) { [System.IO.File]::Delete($ReadyFile) } } catch {} }
      exit 0
    }
    if ($PauseFile -and [System.IO.File]::Exists($PauseFile)) {
      Start-Sleep -Milliseconds 40
      continue
    }
    try {
      $r = $engine.Recognize([TimeSpan]::FromMilliseconds(350))
    } catch {
      Start-Sleep -Milliseconds 100
      continue
    }
    if ($r -and $r.Text -and $HeardDir) {
      try {
        # One file per phrase. The tray reads and deletes it, so no phrase is lost.
        $id = [DateTime]::UtcNow.Ticks.ToString() + "-" + [System.Guid]::NewGuid().ToString("N").Substring(0, 8)
        $tmp = Join-Path $HeardDir ("voice.heard." + $id + ".tmp")
        $fin = Join-Path $HeardDir ("voice.heard." + $id + ".txt")
        [System.IO.File]::WriteAllText($tmp, $r.Text, $utf8)
        [System.IO.File]::Move($tmp, $fin)
      } catch {}
    }
  }
}
