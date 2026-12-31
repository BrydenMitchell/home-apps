# The countdown that whoever uses Windows sees. It closes by itself when the switch is cancelled somewhere else.
$desk = "$env:ProgramData\PC switch\desk"
$file = Join-Path $desk 'countdown.txt'
if (-not (Test-Path $file)) { exit }
$end, $to = [IO.File]::ReadAllText($file) -split ' '
$until = New-Object DateTime ([long]$end), ([DateTimeKind]::Utc)
if ($to -eq 'off') { $what = 'Shutting down'; $button = 'Shut down now' } else { $what = 'Switching to AI mode'; $button = 'Switch now' }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
function Tell($word) { [IO.File]::WriteAllText((Join-Path $desk $word), '') }

$form = New-Object Windows.Forms.Form -Property @{
  Text = 'PC switch'; ClientSize = '440,190'; StartPosition = 'CenterScreen'; TopMost = $true
  FormBorderStyle = 'FixedDialog'; MaximizeBox = $false; MinimizeBox = $false; Font = 'Segoe UI,11'
  AutoScaleMode = 'Dpi'; BackColor = 'White'
}
$title = New-Object Windows.Forms.Label -Property @{ Location = '24,22'; Size = '392,34'; Font = 'Segoe UI Semibold,15' }
$text = New-Object Windows.Forms.Label -Property @{ Location = '24,62'; Size = '392,50'; Text = 'Save your work first. Everything that is open will be closed.' }
$now = New-Object Windows.Forms.Button -Property @{ Location = '156,130'; Size = '140,38'; Text = $button }
$cancel = New-Object Windows.Forms.Button -Property @{ Location = '306,130'; Size = '110,38'; Text = 'Cancel' }
$now.Add_Click({ Tell 'now'; $form.Tag = 'done'; $form.Close() })
$cancel.Add_Click({ $form.Close() })
# Closing the window in any other way also cancels
$form.Add_FormClosing({ if (-not $form.Tag) { Tell 'cancel' } })
$form.CancelButton = $cancel
$form.Controls.AddRange(@($title, $text, $now, $cancel))
$timer = New-Object Windows.Forms.Timer -Property @{ Interval = 250 }
$tick = {
  $left = [Math]::Max(0, [int][Math]::Ceiling(($until - [DateTime]::UtcNow).TotalSeconds))
  $title.Text = "$what in $left seconds"
  if (-not (Test-Path $file)) { $form.Tag = 'done'; $form.Close() }
}
$timer.Add_Tick($tick)
& $tick
$form.Add_Shown({ $form.Activate(); $cancel.Focus() })
$timer.Start()
[void]$form.ShowDialog()
