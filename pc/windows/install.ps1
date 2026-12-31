# Installs the PC switch's helper in Windows. Run it in PowerShell as administrator. Safe to run again.
#   .\install.ps1 -Switch 10.1.x.x     the address of the PC switch, the only machine that may talk to the helper
#   .\install.ps1 -Remove              takes everything away again
param([string]$Switch, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$Mac = '24-4B-FE-57-DE-6E'
$Program = "$env:ProgramFiles\PC switch"
$Data = "$env:ProgramData\PC switch"
$Links = @("$env:PUBLIC\Desktop\Restart into AI mode.lnk", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Restart into AI mode.lnk")
$Fast = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power'

$me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this in PowerShell as administrator.' }

Get-ScheduledTask -TaskPath '\PC switch\' -ErrorAction SilentlyContinue | ForEach-Object {
  $_ | Stop-ScheduledTask
  $_ | Unregister-ScheduledTask -Confirm:$false
}
Get-NetFirewallRule -Name 'pc-switch' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
if ($Remove) {
  Remove-Item ($Links + $Program + $Data) -Recurse -Force -ErrorAction SilentlyContinue
  Write-Output 'Removed. Fast Startup is still off, and waking over the network is still on.'
  exit
}
[void][Net.IPAddress]::Parse($Switch)
if (-not ((bcdedit /enum firmware) -match '\subuntu\s*$')) { throw "Ubuntu isn't in this PC's start list. Nothing was installed." }

New-Item $Program, $Data, "$Data\desk" -ItemType Directory -Force | Out-Null
Copy-Item "$PSScriptRoot\helper.ps1", "$PSScriptRoot\window.ps1", "$PSScriptRoot\ask.ps1" $Program -Force
# Only Windows itself and administrators may see the key. Everyone signed in may leave a word in "desk"
icacls $Data /inheritance:r /grant '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(RX)' | Out-Null
if ($LASTEXITCODE) { throw 'Setting the permissions failed.' }
icacls "$Data\desk" /grant '*S-1-5-32-545:(OI)(CI)M' | Out-Null
if ($LASTEXITCODE) { throw 'Setting the permissions failed.' }

New-NetFirewallRule -Name 'pc-switch' -DisplayName 'PC switch' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 9293 -RemoteAddress $Switch | Out-Null

$shell = "-NoProfile -ExecutionPolicy Bypass -File"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskPath '\PC switch\' -TaskName 'Helper' -Settings $settings -Trigger (New-ScheduledTaskTrigger -AtStartup) `
  -Action (New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "$shell `"$Program\helper.ps1`"") `
  -Principal (New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest) | Out-Null
Register-ScheduledTask -TaskPath '\PC switch\' -TaskName 'Countdown' -Settings $settings `
  -Action (New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe $shell `"$Program\window.ps1`"") `
  -Principal (New-ScheduledTaskPrincipal -GroupId 'S-1-5-32-545') | Out-Null

$maker = New-Object -ComObject WScript.Shell
foreach ($path in $Links) {
  $link = $maker.CreateShortcut($path)
  $link.TargetPath = "$env:SystemRoot\System32\conhost.exe"
  $link.Arguments = "--headless powershell.exe $shell `"$Program\ask.ps1`""
  $link.IconLocation = "$env:SystemRoot\System32\shell32.dll,238"
  $link.Description = 'Restarts this PC into Ubuntu, for the AI models'
  $link.Save()
}

# Waking over the network. With Fast Startup, Windows doesn't shut down fully, and the network card may not listen
Set-ItemProperty $Fast -Name HiberbootEnabled -Value 0 -Type DWord
$card = Get-NetAdapter -Physical | Where-Object MacAddress -eq $Mac
if ($card) {
  try { $card | Set-NetAdapterPowerManagement -WakeOnMagicPacket Enabled -NoRestart } catch { Write-Warning "Waking: $_" }
} else { Write-Warning "The network card $Mac wasn't found, so waking isn't set up." }

Start-ScheduledTask -TaskPath '\PC switch\' -TaskName 'Helper'
Start-Sleep 5
$state = (Get-ScheduledTask -TaskPath '\PC switch\' -TaskName 'Helper').State
if ($state -ne 'Running') { throw "The helper stopped: $state" }
Write-Output "Installed. The helper is running and answers only $Switch."
