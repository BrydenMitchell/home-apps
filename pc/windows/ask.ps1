# What the icon "Restart into AI mode" runs: it asks the helper, which then shows the countdown
$file = "$env:ProgramData\PC switch\desk\start"
try { [IO.File]::WriteAllText($file, '') } catch {}
foreach ($i in 1..20) { Start-Sleep -Milliseconds 250; if (-not (Test-Path $file)) { exit } }
Remove-Item $file -Force -ErrorAction SilentlyContinue
Add-Type -AssemblyName System.Windows.Forms
[void][Windows.Forms.MessageBox]::Show("The PC switch isn't running. Restart Windows and try again.", 'PC switch')
