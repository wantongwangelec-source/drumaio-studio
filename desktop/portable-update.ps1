param([Parameter(Mandatory=$true)][string]$Job, [switch]$NoLaunch)
$ErrorActionPreference = 'Stop'
$taskConfig = $null
$replaced = $false
$childProcess = $null
function Record-State([string]$state, [string]$message='') {
  @{status=$state;message=$message;version=$taskConfig.version;nonce=$taskConfig.nonce;helperPid=$PID} | ConvertTo-Json -Compress | Set-Content -LiteralPath $taskConfig.status -Encoding UTF8
}
function Check-Candidate([string]$path) {
  $stream = [IO.File]::OpenRead($path)
  $algorithm = [Security.Cryptography.SHA256]::Create()
  try {
    if ($stream.Length -ne $taskConfig.size -or $stream.ReadByte() -ne 77 -or $stream.ReadByte() -ne 90) { throw 'Invalid executable or length' }
    $stream.Position = 0
    $digest = [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','').ToLowerInvariant()
    if ($digest -ne $taskConfig.sha256) { throw 'Update verification failed' }
  } finally { $stream.Dispose(); $algorithm.Dispose() }
}
try {
  $taskConfig = Get-Content -LiteralPath $Job -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($path in @($taskConfig.target,$taskConfig.candidate,$taskConfig.backup,$taskConfig.status)) { if (-not [IO.Path]::IsPathRooted($path)) { throw 'Absolute paths required' } }
  if ([IO.Path]::GetDirectoryName($taskConfig.target) -ne [IO.Path]::GetDirectoryName($taskConfig.backup) -or (Test-Path -LiteralPath $taskConfig.backup)) { throw 'Unsafe backup destination' }
  Check-Candidate $taskConfig.candidate
  Record-State 'waiting'
  if ($taskConfig.parentPid -gt 0) {
    $deadline = (Get-Date).AddSeconds(120)
    while (Get-Process -Id $taskConfig.parentPid -ErrorAction SilentlyContinue) { if ((Get-Date) -gt $deadline) { throw 'Application did not exit' }; Start-Sleep -Milliseconds 250 }
  }
  # Copy to the destination volume, then replace atomically. Wait for the NSIS outer launcher to unlock it.
  $staged = $taskConfig.target + '.' + $taskConfig.nonce + '.pending'
  Copy-Item -LiteralPath $taskConfig.candidate -Destination $staged -ErrorAction Stop
  Check-Candidate $staged
  $deadline = (Get-Date).AddSeconds(90)
  while (-not $replaced) {
    try { [IO.File]::Replace($staged,$taskConfig.target,$taskConfig.backup,$true); $replaced = $true }
    catch { if ((Get-Date) -gt $deadline) { throw }; Start-Sleep -Milliseconds 500 }
  }
  if ($NoLaunch) { Record-State 'installed'; exit 0 }
  $env:DRUMAIO_UPDATE_HANDOFF = $taskConfig.status
  $env:DRUMAIO_UPDATE_NONCE = $taskConfig.nonce
  Record-State 'starting'
  $childProcess = Start-Process -FilePath $taskConfig.target -WorkingDirectory ([IO.Path]::GetDirectoryName($taskConfig.target)) -WindowStyle Hidden -PassThru
  $deadline = (Get-Date).AddSeconds(600)
  do {
    Start-Sleep -Milliseconds 500
    try { $state = Get-Content -LiteralPath $taskConfig.status -Raw -Encoding UTF8 | ConvertFrom-Json } catch { continue }
    if ($state.nonce -eq $taskConfig.nonce -and $state.status -eq 'ready' -and $state.version -eq $taskConfig.version) { Record-State 'installed'; exit 0 }
    if ($state.nonce -eq $taskConfig.nonce -and $state.status -eq 'failed') { throw 'Updated application failed startup' }
    if ($childProcess.HasExited) { throw 'Updated portable launcher exited before startup' }
  } while ((Get-Date) -lt $deadline)
  throw 'Updated application startup timed out'
} catch {
  $failure = $_.Exception.Message
  if ($replaced -and (Test-Path -LiteralPath $taskConfig.backup)) {
    if ($childProcess -and -not $childProcess.HasExited) { & "$env:SystemRoot\System32\taskkill.exe" /PID $childProcess.Id /T /F | Out-Null; Start-Sleep -Seconds 1 }
    try {
      [IO.File]::Replace($taskConfig.backup,$taskConfig.target,($taskConfig.target + '.' + $taskConfig.nonce + '.failed'),$true)
      if (-not $NoLaunch) { Remove-Item Env:DRUMAIO_UPDATE_HANDOFF -ErrorAction SilentlyContinue; Remove-Item Env:DRUMAIO_UPDATE_NONCE -ErrorAction SilentlyContinue; Start-Process -FilePath $taskConfig.target -WindowStyle Hidden }
    } catch { $failure += '; rollback requires manual restore from ' + $taskConfig.backup }
  }
  if ($taskConfig) { Record-State 'error' $failure }
  exit 1
} finally {
  if ($staged -and (Test-Path -LiteralPath $staged)) { Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue }
}
