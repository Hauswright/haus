# Tries Haus's installer on Windows over an earlier Haus with a real room: upgrade, reinstall, uninstall, a newer Haus
# already there, and the uninstaller on its own. After each, the room's files must be byte for byte what they were.
#   pwsh tools/installer-check.ps1 -New <setup.exe> -Old <v0.4.2 setup.exe> -Shots <folder>
# It installs and removes Haus for this Windows user and writes to %APPDATA%\Haus: only for a throwaway machine.
param([Parameter(Mandatory)][string]$New, [Parameter(Mandatory)][string]$Old, [Parameter(Mandatory)][string]$Shots, [switch]$ThrowawayMachine)
$ErrorActionPreference = 'Stop'
if (-not $ThrowawayMachine -and -not $env:GITHUB_ACTIONS) { throw 'Add -ThrowawayMachine if this PC holds no Haus you want to keep.' }
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class W {
  public delegate bool Cb(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Cb c, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, Cb c, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  public struct R { public int L, T, Rt, B; }
  public static string Text(IntPtr h) { var s = new StringBuilder(4096); SendMessage(h, 0x0D, (IntPtr)4096, s); return s.ToString(); }
  public static string Class(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  public static List<IntPtr> Tops() { var l = new List<IntPtr>(); EnumWindows((h, x) => { if (IsWindowVisible(h) && Class(h) == "#32770") l.Add(h); return true; }, IntPtr.Zero); return l; }
  public static List<IntPtr> Kids(IntPtr p) { var l = new List<IntPtr>(); EnumChildWindows(p, (h, x) => { if (IsWindowVisible(h)) l.Add(h); return true; }, IntPtr.Zero); return l; }
}
'@
New-Item -ItemType Directory -Force $Shots | Out-Null
$data = "$env:APPDATA\Haus"; $prog = "$env:LOCALAPPDATA\Haus"; $web = "$env:LOCALAPPDATA\app.haus.window"
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Haus'
$menu = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Haus.lnk"
$script:n = 0
function Ok($what, $cond) { if (-not $cond) { Shot 'failed'; throw "FAIL $what" }; Write-Host "ok   $what" }
function Find($words, $secs = 90) {   # the visible dialog that holds these words
  for ($i = 0; $i -lt $secs * 4; $i++) {
    foreach ($h in [W]::Tops()) { $t = (@([W]::Text($h)) + @([W]::Kids($h) | ForEach-Object { [W]::Text($_) })) -join "`n"; if ($t.Contains($words)) { Start-Sleep -Milliseconds 400; return $h } }
    Start-Sleep -Milliseconds 250
  }
  Shot 'not-found'
  $seen = [W]::Tops() | ForEach-Object { (@([W]::Text($_)) + @([W]::Kids($_) | ForEach-Object { [W]::Text($_) })) -join ' | ' }
  throw "FAIL no window says: $words`nWindows: $($seen -join "`n")"
}
function All($h) { (@([W]::Kids($h) | ForEach-Object { [W]::Text($_) })) -join "`n" }
function Btn($h, $text) { foreach ($k in [W]::Kids($h)) { if ([W]::Class($k) -eq 'Button' -and [W]::Text($k).Replace('&', '').StartsWith($text)) { return $k } }; throw "FAIL no button '$text' in: $(All $h)" }
function Click($h, $text) { $b = Btn $h $text; for ($i = 0; $i -lt 240 -and -not [W]::IsWindowEnabled($b); $i++) { Start-Sleep -Milliseconds 250 }; [W]::SetForegroundWindow($h) | Out-Null; [W]::PostMessage($b, 0xF5, 0, 0) | Out-Null; Start-Sleep -Milliseconds 700 }
function Shot($name, $h = 0) {
  $script:n++; $r = New-Object W+R
  if ($h -ne 0) { [W]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 400; [W]::GetWindowRect($h, [ref]$r) | Out-Null } else { $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; $r.Rt = $b.Width; $r.B = $b.Height }
  $bmp = New-Object System.Drawing.Bitmap ($r.Rt - $r.L), ($r.B - $r.T); $g = [System.Drawing.Graphics]::FromImage($bmp)
  try { $g.CopyFromScreen($r.L, $r.T, 0, 0, $bmp.Size); $bmp.Save("$Shots\$('{0:d2}' -f $script:n)-$name.png") } catch { Write-Host "no picture ($name): $($_.Exception.Message)" }
}
function Prints { (Get-ChildItem $data -Recurse -File -Force | Sort-Object FullName | ForEach-Object { "$($_.Name) $((Get-FileHash $_.FullName).Hash)" }) -join "`n" }
function Same($when) { Ok "$when`: every file in %APPDATA%\Haus is byte for byte the same" ((Prints) -eq $script:before) }
function Installed { if (Test-Path $key) { (Get-ItemProperty $key).DisplayVersion } else { 'none' } }
function Setup { $p = Start-Process $New -PassThru; $h = Find 'Welcome to Haus Setup'; Click $h 'Next'; $h = Find 'Haus is already installed'; return $p, $h }
function Finish($p) { $h = Find 'Completing Haus Setup' 180; $run = Btn $h 'Run Haus'; [W]::SendMessage($run, 0xF1, 0, 0) | Out-Null; Click $h 'Finish'; Ok 'the installer closes' ($p.WaitForExit(30000)) }
function Done($h) { Find 'Installation Complete' 180 | Out-Null; Click $h 'Next' }

# An earlier Haus, a real room, and the window's own browser data
Start-Process $Old '/S' -Wait
Ok 'v0.4.2 is installed' ((Installed) -eq '0.4.2' -and (Test-Path "$prog\service\Haus.exe"))
$room = node "$PSScriptRoot/installer-room.mjs" make | Select-Object -Last 1
New-Item -ItemType Directory -Force $web | Out-Null; 'x' | Set-Content "$web\marker.txt"
$svc = Start-Process "$prog\service\Haus.exe" '--no-open' -PassThru -WindowStyle Hidden
for ($i = 0; $i -lt 60; $i++) { try { Invoke-WebRequest 'http://127.0.0.1:4317/' -TimeoutSec 2 -SkipHttpErrorCheck | Out-Null; break } catch { Start-Sleep 1 } }
Ok 'v0.4.2 runs on that room' (-not $svc.HasExited); Start-Sleep 3
$script:before = Prints

Write-Host '== Upgrade, with Haus still running'
$p, $h = Setup; $t = All $h; Shot 'upgrade' $h; Write-Host $t
Ok 'both versions are named' ($t.Contains('On this PC: Haus v0.4.2. In this installer: Haus v'))
Ok 'upgrade is picked, and the button says so' ([W]::SendMessage((Btn $h 'Upgrade to'), 0xF0, 0, 0) -eq 1 -and (Btn $h 'Upgrade'))
foreach ($c in 'Uninstall', 'Reinstall') { Click $h $c; Ok "picking $c changes the button" (@([W]::Kids($h) | Where-Object { [W]::Text($_) -eq $c }).Count -eq 2); Shot "picked-$c" $h }
Click $h 'Upgrade to'
$go = [W]::Kids($h) | Where-Object { [W]::Text($_) -eq 'Upgrade' }; [W]::PostMessage($go, 0xF5, 0, 0) | Out-Null
$m = Find 'Haus is running'; Shot 'running' $m; Click $m 'Cancel'
$h = Find 'Haus is already installed'; Ok 'Cancel changes nothing' ((Installed) -eq '0.4.2' -and -not $svc.HasExited); Same 'after Cancel'
[W]::PostMessage(([W]::Kids($h) | Where-Object { [W]::Text($_) -in 'Upgrade', 'Next >', '&Next >' }), 0xF5, 0, 0) | Out-Null
$m = Find 'Haus is running'; Click $m 'OK'
Done $h; Shot 'finish' (Find 'Completing Haus Setup'); Finish $p
$ver = Installed; Ok "upgraded to $ver" ($ver -ne '0.4.2' -and $svc.HasExited -and (& "$prog\service\haus-mcp.exe" --version) -match [regex]::Escape($ver)); Same 'after the upgrade'

Write-Host '== Reinstall the same version'
'broken' | Set-Content "$prog\service\haus-mcp.exe"
$p, $h = Setup; Shot 'same-version' $h; $t = All $h
Ok 'the same version offers reinstall and uninstall only' ($t.Contains("Reinstall v$ver") -and -not $t.Contains('Upgrade') -and $t.Contains('Uninstall'))
[W]::PostMessage(([W]::Kids($h) | Where-Object { [W]::Text($_) -eq 'Reinstall' }), 0xF5, 0, 0) | Out-Null
Done $h; Finish $p
Ok 'the program is whole again' ((Installed) -eq $ver -and (Get-Item "$prog\service\haus-mcp.exe").Length -gt 1MB -and (Test-Path $menu)); Same 'after the reinstall'

Write-Host '== A newer Haus is already there'
Set-ItemProperty $key DisplayVersion '9.9.9'
$p, $h = Setup; $t = All $h; Shot 'newer' $h; Ok 'keep is offered first' ($t.Contains('Keep v9.9.9, which is newer (recommended)') -and $t.Contains("Go back to v$ver"))
Click $h 'Close'; Ok 'Close leaves it' ($p.WaitForExit(20000) -and (Installed) -eq '9.9.9'); Same 'after Close'
Set-ItemProperty $key DisplayVersion $ver

Write-Host '== Uninstall from the installer'
$p, $h = Setup; Click $h 'Uninstall'
[W]::PostMessage(@([W]::Kids($h) | Where-Object { [W]::Text($_) -eq 'Uninstall' })[-1], 0xF5, 0, 0) | Out-Null
$m = Find 'Haus is uninstalled'; Shot 'uninstalled' $m; Click $m 'OK'
Ok 'the program is gone and the installer closed' ($p.WaitForExit(20000) -and (Installed) -eq 'none' -and -not (Test-Path $prog) -and -not (Test-Path $menu)); Same 'after the uninstall'

Write-Host '== Reinstall over v0.4.2 (remove it first)'
Start-Process $Old '/S' -Wait
$p, $h = Setup; Click $h 'Reinstall'
[W]::PostMessage(@([W]::Kids($h) | Where-Object { [W]::Text($_) -eq 'Reinstall' })[-1], 0xF5, 0, 0) | Out-Null
Done $h; Finish $p; Ok 'removed and installed' ((Installed) -eq $ver); Same 'after removing v0.4.2 first'

Write-Host "== The uninstaller on its own, with its box ticked"
Start-Process "$prog\uninstall.exe"; $h = Find 'It does not delete your room'; Shot 'uninstaller' $h
Click $h 'Also clear'; Shot 'uninstaller-ticked' $h; Click $h 'Uninstall'; Find 'Uninstallation Complete' | Out-Null; Shot 'uninstaller-done' $h; Click $h 'Close'
Start-Sleep 2; Ok 'program and browser data are gone' ((Installed) -eq 'none' -and -not (Test-Path "$prog\service\Haus.exe") -and -not (Test-Path $web)); Same 'after the uninstaller'

Write-Host '== Install again: a first install, onto the old room'
$p = Start-Process $New -PassThru; $h = Find 'Welcome to Haus Setup'; Click $h 'Next'; $h = Find 'Destination Folder'; Shot 'first-install' $h; Click $h 'Install'; Done $h; Finish $p
Ok 'installed' ((Installed) -eq $ver); Same 'after installing again'
$now = node "$PSScriptRoot/installer-room.mjs" read | Select-Object -Last 1
Ok 'the room holds the same messages and tasks' ($now -eq $room)
Write-Host 'PASS'
