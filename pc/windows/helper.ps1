# The PC switch's helper in Windows. Runs as SYSTEM from the start of Windows. It answers only the switch (the firewall sees to that),
# and restarts the PC into Ubuntu once, or shuts it down. If somebody is signed in, they first see a 60-second countdown (window.ps1).
param(
  [string]$Data = "$env:ProgramData\PC switch",
  [string]$Listen = 'http://+:9293/',
  [string]$Commands = ''   # for tests: a script that replaces the functions below
)
$ErrorActionPreference = 'Stop'
$Wait = 60
$KeyFile = Join-Path $Data 'key.txt'
$Desk = Join-Path $Data 'desk'      # everyone may write here: start, now, cancel. The countdown's end is in countdown.txt
$Countdown = Join-Path $Desk 'countdown.txt'

function Get-BootId { (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().Ticks.ToString() }
function Test-SomeoneIsIn { [bool](Get-Process explorer -ErrorAction SilentlyContinue) }
function Show-Window { Start-ScheduledTask -TaskPath '\PC switch\' -TaskName 'Countdown' }
function Get-StartEntries { (bcdedit /enum firmware) -join "`n" }
function Set-NextStart($id) { bcdedit /set '{fwbootmgr}' bootsequence $id | Out-Null; if ($LASTEXITCODE) { throw "bcdedit gave $LASTEXITCODE" } }
function Restart-Now { shutdown /r /f /t 0 }
function Stop-Now { shutdown /s /f /t 0 }
if ($Commands) { . $Commands }

$script:Until = $null
$script:To = ''
$script:Result = ''
$Boot = Get-BootId

function Find-Ubuntu {
  foreach ($part in ((Get-StartEntries) -replace "`r", '') -split "`n\s*`n") {
    if ($part -match '(?im)^\S.*\s+ubuntu\s*$' -and $part -match '\{[0-9a-fA-F-]{36}\}') { return $Matches[0] }
  }
}

function Start-Switch($to) {
  if ($script:Until) { return }
  $script:Result = ''
  if ($to -ne 'off' -and -not (Find-Ubuntu)) { $script:Result = "Ubuntu isn't in the PC's start list."; return }
  $script:To = $to
  $seconds = 0
  if (Test-SomeoneIsIn) { $seconds = $Wait }
  $script:Until = [DateTime]::UtcNow.AddSeconds($seconds)
  if ($seconds) {
    [IO.File]::WriteAllText($Countdown, "$($script:Until.Ticks) $to")
    try { Show-Window } catch { Write-Output "window: $_" }
  }
}

function Stop-Switch($why) {
  $script:Until = $null
  $script:Result = $why
  Remove-Item $Countdown -Force -ErrorAction SilentlyContinue
}

function Invoke-Tick {
  foreach ($word in 'start', 'now', 'cancel') {
    $file = Join-Path $Desk $word
    if (-not (Test-Path $file)) { continue }
    Remove-Item $file -Force -ErrorAction SilentlyContinue
    if ($word -eq 'start') { Start-Switch 'ubuntu' }
    elseif ($script:Until -and $word -eq 'now') { $script:Until = [DateTime]::UtcNow }
    elseif ($script:Until) { Stop-Switch 'cancelled' }
  }
  if ($script:Until -and [DateTime]::UtcNow -ge $script:Until) {
    try {
      if ($script:To -eq 'off') {
        Stop-Switch ''
        Stop-Now
      } else {
        Set-NextStart (Find-Ubuntu)
        Stop-Switch ''
        Restart-Now
      }
    } catch {
      if ($script:To -eq 'off') { Stop-Switch "The PC couldn't shut down." } else { Stop-Switch "The PC couldn't restart into AI mode." }
      Write-Output "restart: $_"
    }
  }
}

function Test-Key($request) {
  if (-not (Test-Path $KeyFile)) { return $false }
  $given = [string]$request.Headers['X-Key']
  $given -and $given -ceq [IO.File]::ReadAllText($KeyFile).Trim()
}

function Send-Answer($context, $code, $values) {
  $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -Compress $values))
  $context.Response.StatusCode = $code
  $context.Response.ContentType = 'application/json'
  $context.Response.ContentLength64 = $bytes.Length
  $context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  $context.Response.Close()
}

function Invoke-Request($context) {
  $request = $context.Request
  $what = "$($request.HttpMethod) $($request.Url.AbsolutePath)"
  $data = $null
  if ($request.HttpMethod -eq 'POST') {
    if ($request.ContentLength64 -lt 0 -or $request.ContentLength64 -gt 4096) { return Send-Answer $context 400 @{} }
    $reader = New-Object IO.StreamReader($request.InputStream, [Text.Encoding]::UTF8)
    try { $data = $reader.ReadToEnd() | ConvertFrom-Json } catch { return Send-Answer $context 400 @{} }
  }
  if (-not (Test-Path $KeyFile)) {
    if ($what -eq 'POST /pair' -and [string]$data.key -cmatch '^[A-Za-z0-9]{40,}$') {
      [IO.File]::WriteAllText($KeyFile, [string]$data.key)
      return Send-Answer $context 200 @{}
    }
    return Send-Answer $context 200 @{ paired = $false }
  }
  if (-not (Test-Key $request)) { return Send-Answer $context 401 @{} }
  if ($what -eq 'GET /state') {
    $left = 0
    if ($script:Until) { $left = [Math]::Max(0, [int][Math]::Ceiling(($script:Until - [DateTime]::UtcNow).TotalSeconds)) }
    Send-Answer $context 200 @{ os = 'windows'; boot = $Boot; busy = $false; result = $script:Result; seconds = $left }
  } elseif ($what -eq 'POST /switch' -and @('ubuntu', 'off') -contains $data.to) {
    Start-Switch $data.to
    Send-Answer $context 202 @{}
  } elseif ($what -eq 'POST /cancel') {
    if ($script:Until) { Stop-Switch 'cancelled'; Send-Answer $context 200 @{} } else { Send-Answer $context 409 @{} }
  } else { Send-Answer $context 400 @{} }
}

Remove-Item (Join-Path $Desk '*') -Force -ErrorAction SilentlyContinue
$listener = New-Object Net.HttpListener
$listener.Prefixes.Add($Listen)
$listener.Start()
$next = $listener.GetContextAsync()
while ($true) {
  if ($next.Wait(500)) {
    $context = $next.Result
    $next = $listener.GetContextAsync()
    try { Invoke-Request $context } catch { Write-Output "request: $_"; try { $context.Response.Abort() } catch {} }
  }
  try { Invoke-Tick } catch { Write-Output "tick: $_" }
}
