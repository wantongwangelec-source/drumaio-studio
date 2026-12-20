param([Parameter(Mandatory=$true)][string]$Job, [switch]$NoLaunch)
$ErrorActionPreference = 'Stop'
$taskConfig = $null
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
function Test-DirWritable([string]$dir) {
  $probe = Join-Path $dir ('.drumaio-write-' + $taskConfig.nonce + '.tmp')
  try {
    [IO.File]::WriteAllText($probe, 'ok')
    Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
    return $true
  } catch {
    return $false
  }
}
try {
  $taskConfig = Get-Content -LiteralPath $Job -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($path in @($taskConfig.target,$taskConfig.installDir,$taskConfig.candidate,$taskConfig.status)) {
    if (-not [IO.Path]::IsPathRooted($path)) { throw 'Absolute paths required' }
  }
  Check-Candidate $taskConfig.candidate
  Record-State 'waiting'
  if ($taskConfig.parentPid -gt 0) {
    $deadline = (Get-Date).AddSeconds(120)
    while (Get-Process -Id $taskConfig.parentPid -ErrorAction SilentlyContinue) {
      if ((Get-Date) -gt $deadline) { throw 'Application did not exit' }
      Start-Sleep -Milliseconds 250
    }
  }
  if ($NoLaunch) { Record-State 'installed'; exit 0 }
  Record-State 'installing'
  $dirArg = '/D=' + $taskConfig.installDir
  $writable = Test-DirWritable $taskConfig.installDir
  $hasDesktopShortcut = $false
  foreach ($deskDir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'))) {
    if ($deskDir -and (Test-Path -LiteralPath $deskDir)) {
      if (Get-ChildItem -LiteralPath $deskDir -Filter 'Drumaio Studio*.lnk' -ErrorAction SilentlyContinue) {
        $hasDesktopShortcut = $true
        break
      }
    }
  }
  $installerArgs = @('/S', '--updated')
  if (-not $hasDesktopShortcut) {
    $installerArgs += '--no-desktop-shortcut'
  }
  $installerArgs += $dirArg
  if ($writable) {
    $inst = Start-Process -FilePath $taskConfig.candidate -ArgumentList $installerArgs -Wait -PassThru
  } else {
    $inst = Start-Process -FilePath $taskConfig.candidate -ArgumentList $installerArgs -Verb RunAs -Wait -PassThru
  }
  if ($inst.ExitCode -ne 0) { throw ('Installer exited with code ' + $inst.ExitCode) }
  if (-not (Test-Path -LiteralPath $taskConfig.target)) { throw 'Updated executable missing after install' }
  $env:DRUMAIO_UPDATE_HANDOFF = $taskConfig.status
  $env:DRUMAIO_UPDATE_NONCE = $taskConfig.nonce
  Record-State 'starting'
  $childProcess = Start-Process -FilePath $taskConfig.target -WorkingDirectory $taskConfig.installDir -PassThru
  $deadline = (Get-Date).AddSeconds(600)
  do {
    Start-Sleep -Milliseconds 500
    try { $state = Get-Content -LiteralPath $taskConfig.status -Raw -Encoding UTF8 | ConvertFrom-Json } catch { continue }
    if ($state.nonce -eq $taskConfig.nonce -and $state.status -eq 'ready' -and $state.version -eq $taskConfig.version) { Record-State 'installed'; exit 0 }
    if ($state.nonce -eq $taskConfig.nonce -and $state.status -eq 'failed') { throw 'Updated application failed startup' }
    if ($childProcess.HasExited) { throw 'Updated application exited before startup' }
  } while ((Get-Date) -lt $deadline)
  throw 'Updated application startup timed out'
} catch {
  $failure = $_.Exception.Message
  if ($taskConfig) { Record-State 'error' $failure }
  exit 1
}
