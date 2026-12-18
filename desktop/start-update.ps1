param([Parameter(Mandatory=$true)][string]$Helper,[Parameter(Mandatory=$true)][string]$Job)
$ErrorActionPreference = 'Stop'
try {
  foreach ($path in @($Helper,$Job)) { if (-not [IO.Path]::IsPathRooted($path) -or $path.Contains('"')) { throw 'Invalid updater path' } }
  $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $Helper + '" -Job "' + $Job + '"'
  # Start-Process provides a real independent Windows process. DETACHED_PROCESS
  # makes Windows PowerShell exit silently before executing its script.
  Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $arguments -WorkingDirectory ([IO.Path]::GetDirectoryName($Job)) -WindowStyle Hidden | Out-Null
  exit 0
} catch { Write-Error $_; exit 1 }
