// Embedded PowerShell scripts for the local Windows PC control module.
// pc-control.js wraps each script with runPs, except RUN_COMMAND_PS and
// suspendPowerScript, which are sent directly to powershell.exe.

export const CLOSE_WINDOW_PS = String.raw`
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class JWinCloseMsg {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@
$hwnd = [IntPtr][int64]$env:JARVIS_ARG_HWND
if (-not [JWinCloseMsg]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Could not send close request to the window.' }
$result = @{ ok = $true }
`;

export const SHOW_WINDOW_PS = String.raw`
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class JWinShow {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
}
"@
$hwnd = [IntPtr][int64]$env:JARVIS_ARG_HWND
$cmd = [int]$env:JARVIS_ARG_SHOW_CMD
if (-not [JWinShow]::IsWindow($hwnd)) { throw 'The window no longer exists.' }
[void][JWinShow]::ShowWindowAsync($hwnd, $cmd)
$result = @{ ok = $true }
`;

export const FOCUS_WINDOW_PS = String.raw`
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class JWinFocus {
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool altTab);
  public static bool Force(IntPtr h) {
    if (!IsWindow(h)) return false;
    if (GetForegroundWindow() == h && !IsIconic(h)) return true;
    if (IsIconic(h)) { ShowWindowAsync(h, 9); System.Threading.Thread.Sleep(120); }
    uint pid;
    uint fore = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    uint target = GetWindowThreadProcessId(h, out pid);
    uint cur = GetCurrentThreadId();
    bool a1 = false, a2 = false;
    try {
      if (fore != 0 && fore != cur) a1 = AttachThreadInput(cur, fore, true);
      if (target != 0 && target != cur) a2 = AttachThreadInput(cur, target, true);
      ShowWindow(h, 5);
      BringWindowToTop(h);
      SetForegroundWindow(h);
      if (GetForegroundWindow() != h) SwitchToThisWindow(h, false);
    } finally {
      if (a1) AttachThreadInput(cur, fore, false);
      if (a2) AttachThreadInput(cur, target, false);
    }
    System.Threading.Thread.Sleep(80);
    return GetForegroundWindow() == h;
  }
}
"@
$hwnd = [IntPtr][int64]$env:JARVIS_ARG_HWND
if (-not [JWinFocus]::IsWindow($hwnd)) { throw 'The window no longer exists.' }
$ok = [JWinFocus]::Force($hwnd)
$result = @{ ok = $true; focused = [bool]$ok }
`;

export const WAIT_WINDOW_GONE_PS = String.raw`
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class JWinAlive {
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
}
"@
$hwnd = [IntPtr][int64]$env:JARVIS_ARG_HWND
$deadline = [DateTime]::UtcNow.AddMilliseconds([int]$env:JARVIS_ARG_WAIT_MS)
while ([JWinAlive]::IsWindow($hwnd) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 80 }
$result = @{ ok = $true; closed = (-not [JWinAlive]::IsWindow($hwnd)) }
`;

export const WINDOW_META_PS = String.raw`
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class JWinMeta {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct WINDOWPLACEMENT { public int length; public int flags; public int showCmd; public POINT ptMinPosition; public POINT ptMaxPosition; public RECT rcNormalPosition; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr h, ref WINDOWPLACEMENT p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);
  public class Info { public string Hwnd; public int Pid; public string Title; public bool Minimized; public bool Maximized; public int X; public int Y; public int Width; public int Height; }
  public static List<Info> Get() {
    var list = new List<Info>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      bool min = IsIconic(h); bool max = IsZoomed(h);
      int cloaked = 0;
      // Minimized apps (for example Calculator) are cloaked by Windows; keep them so restore can find them by hwnd.
      if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0 && !min) return true;
      var sb = new StringBuilder(512);
      GetWindowText(h, sb, 512);
      if (sb.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      RECT r = new RECT();
      if (min) {
        WINDOWPLACEMENT wp = new WINDOWPLACEMENT();
        wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
        if (GetWindowPlacement(h, ref wp)) r = wp.rcNormalPosition; else GetWindowRect(h, out r);
      } else { GetWindowRect(h, out r); }
      list.Add(new Info { Hwnd = h.ToInt64().ToString(), Pid = (int)pid, Title = sb.ToString(), Minimized = min, Maximized = max, X = r.Left, Y = r.Top, Width = r.Right - r.Left, Height = r.Bottom - r.Top });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
$procs = @{}
Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $procs[[int]$_.Id] = [string]$_.ProcessName }
$out = @([JWinMeta]::Get() | ForEach-Object {
  [pscustomobject]@{
    hwnd = $_.Hwnd; pid = $_.Pid; process = [string]$procs[[int]$_.Pid]; title = $_.Title
    minimized = [bool]$_.Minimized; maximized = [bool]$_.Maximized
    x = [int]$_.X; y = [int]$_.Y; width = [int]$_.Width; height = [int]$_.Height
  }
})
$result = @{ ok = $true; windows = $out }
`;

export const CLIPBOARD_GET_PS = String.raw`
$text = ''
$hasNonText = $false
$hasBinary = $false
try {
  Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
  $obj = [System.Windows.Forms.Clipboard]::GetDataObject()
  if ($null -ne $obj) {
    $plainFormats = @('UnicodeText','Text','Locale','OEMText','System.String')
    $textFormats = @('UnicodeText','Text','Locale','OEMText','System.String','HTML Format','Rich Text Format')
    $metaFormats = @('EnterpriseDataProtectionId','CanIncludeInClipboardHistory','CanUploadToCloudClipboard','Clipboard Viewer Ignore','ExcludeClipboardContentFromMonitorProcessing','OLE Private Data','Object Descriptor')
    foreach ($f in @($obj.GetFormats($false))) {
      $name = [string]$f
      if ($metaFormats -contains $name) { continue }
      if ($plainFormats -notcontains $name) { $hasNonText = $true }
      if ($textFormats -notcontains $name) { $hasBinary = $true }
    }
  }
} catch {}
try {
  $value = Get-Clipboard -Raw -ErrorAction Stop
  if ($null -ne $value) { $text = [string]$value }
} catch { $text = '' }
$result = @{ ok = $true; text = $text; hasNonText = [bool]$hasNonText; hasBinary = [bool]$hasBinary }
`;

export const CLIPBOARD_SET_PS = String.raw`
$text = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:JARVIS_ARG_TEXT_B64))
if ([string]::IsNullOrEmpty($text)) { Set-Clipboard -Value @() -ErrorAction Stop } else { Set-Clipboard -Value $text -ErrorAction Stop }
$result = @{ ok = $true }
`;

export const APPS_PS = String.raw`
$list = @()
try {
  foreach ($a in (Get-StartApps -ErrorAction Stop)) {
    if ($a.Name -and $a.AppID) { $list += [pscustomobject]@{ name = [string]$a.Name; appId = [string]$a.AppID } }
  }
} catch {}
if ($list.Count -eq 0) {
  $dirs = @([Environment]::GetFolderPath('CommonPrograms'), [Environment]::GetFolderPath('Programs'))
  foreach ($dir in $dirs) {
    if ($dir -and (Test-Path -LiteralPath $dir)) {
      foreach ($f in (Get-ChildItem -LiteralPath $dir -Filter *.lnk -Recurse -ErrorAction SilentlyContinue)) {
        $list += [pscustomobject]@{ name = [string]$f.BaseName; appId = [string]$f.FullName }
      }
    }
  }
}
$seen = @{}
$out = @()
foreach ($a in ($list | Sort-Object name)) {
  $key = $a.name.ToLowerInvariant()
  if (-not $seen.ContainsKey($key)) { $seen[$key] = $true; $out += $a }
}
$result = @{ ok = $true; apps = @($out | Select-Object -First 300) }
`;

export const APP_LAUNCH_PS = String.raw`
$name = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:JARVIS_ARG_NAME_B64))
$argsText = ''
if ($env:JARVIS_ARG_ARGS_B64) { $argsText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:JARVIS_ARG_ARGS_B64)) }
if ([string]::IsNullOrWhiteSpace($name)) { throw 'App name is required.' }
$pf = [Environment]::GetFolderPath('ProgramFiles')
$pf86 = [Environment]::GetFolderPath('ProgramFilesX86')
$local = [Environment]::GetFolderPath('LocalApplicationData')
$roaming = [Environment]::GetFolderPath('ApplicationData')
$key = ($name.Trim().ToLowerInvariant() -replace '\.exe$','')
$map = @{
  'brave' = @((Join-Path $pf 'BraveSoftware\Brave-Browser\Application\brave.exe'), (Join-Path $pf86 'BraveSoftware\Brave-Browser\Application\brave.exe'), (Join-Path $local 'BraveSoftware\Brave-Browser\Application\brave.exe'))
  'chrome' = @((Join-Path $pf 'Google\Chrome\Application\chrome.exe'), (Join-Path $pf86 'Google\Chrome\Application\chrome.exe'), (Join-Path $local 'Google\Chrome\Application\chrome.exe'))
  'google chrome' = @((Join-Path $pf 'Google\Chrome\Application\chrome.exe'), (Join-Path $pf86 'Google\Chrome\Application\chrome.exe'))
  'edge' = @((Join-Path $pf86 'Microsoft\Edge\Application\msedge.exe'), (Join-Path $pf 'Microsoft\Edge\Application\msedge.exe'))
  'microsoft edge' = @((Join-Path $pf86 'Microsoft\Edge\Application\msedge.exe'), (Join-Path $pf 'Microsoft\Edge\Application\msedge.exe'))
  'firefox' = @((Join-Path $pf 'Mozilla Firefox\firefox.exe'), (Join-Path $pf86 'Mozilla Firefox\firefox.exe'))
  'vscode' = @((Join-Path $local 'Programs\Microsoft VS Code\Code.exe'), (Join-Path $pf 'Microsoft VS Code\Code.exe'))
  'code' = @((Join-Path $local 'Programs\Microsoft VS Code\Code.exe'), (Join-Path $pf 'Microsoft VS Code\Code.exe'))
  'terminal' = @('wt.exe')
  'windows terminal' = @('wt.exe')
  'explorer' = @('explorer.exe')
  'files' = @('explorer.exe')
  'file explorer' = @('explorer.exe')
  'calc' = @('calc.exe')
  'calculator' = @('calc.exe')
  'notepad' = @('notepad.exe')
  'paint' = @('mspaint.exe')
  'settings' = @('ms-settings:')
  'cmd' = @('cmd.exe')
  'command prompt' = @('cmd.exe')
  'powershell' = @('powershell.exe')
  'pwsh' = @('pwsh.exe')
  'spotify' = @((Join-Path $roaming 'Spotify\Spotify.exe'), (Join-Path $local 'Microsoft\WindowsApps\Spotify.exe'))
  'task manager' = @('taskmgr.exe')
  'taskmgr' = @('taskmgr.exe')
  'control' = @('control.exe')
  'control panel' = @('control.exe')
}
$candidates = @()
if ($map.ContainsKey($key)) { $candidates = @($map[$key]) }
$found = ''
$kind = ''
foreach ($c in $candidates) {
  if (-not $c) { continue }
  if ($c -match '^ms-[a-z]+:') { $found = $c; $kind = 'uri'; break }
  if (Test-Path -LiteralPath $c) { $found = $c; $kind = 'file'; break }
  $cmd = Get-Command $c -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd) { $found = [string]$cmd.Source; $kind = 'file'; break }
}
if (-not $found) {
  if (($name -match '^[a-zA-Z]:\\|^\\\\') -and (Test-Path -LiteralPath $name)) { $found = $name; $kind = 'file' }
}
if (-not $found) {
  $cmd = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd) { $found = [string]$cmd.Source; $kind = 'file' }
}
if (-not $found) {
  $dirs = @([Environment]::GetFolderPath('CommonPrograms'), [Environment]::GetFolderPath('Programs'))
  foreach ($dir in $dirs) {
    if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }
    $all = @(Get-ChildItem -LiteralPath $dir -Filter *.lnk -Recurse -ErrorAction SilentlyContinue)
    $exact = $all | Where-Object { $_.BaseName.ToLowerInvariant() -eq $key } | Select-Object -First 1
    if ($exact) { $found = $exact.FullName; $kind = 'shortcut'; break }
    $partial = $all | Where-Object { $_.BaseName.ToLowerInvariant().Contains($key) } | Select-Object -First 1
    if ($partial -and -not $found) { $found = $partial.FullName; $kind = 'shortcut' }
  }
}
if (-not $found) {
  $starts = @()
  try { $starts = @(Get-StartApps -ErrorAction Stop) } catch {}
  $pick = $null
  foreach ($s in $starts) { if ($s.Name -and $s.Name.ToLowerInvariant() -eq $key) { $pick = $s; break } }
  if (-not $pick) { foreach ($s in $starts) { if ($s.Name -and $s.Name.ToLowerInvariant().Contains($key)) { $pick = $s; break } } }
  if ($pick) { $found = 'shell:AppsFolder\' + [string]$pick.AppID; $kind = 'apps' }
}
if (-not $found) { throw ('App not found: ' + $name) }
if ($kind -eq 'apps') {
  if ($argsText) { throw 'Arguments are not supported for Start menu apps.' }
  Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $found + '"')
} elseif ($kind -eq 'uri') {
  Start-Process -FilePath $found
} else {
  if ($argsText) { Start-Process -FilePath $found -ArgumentList $argsText } else { Start-Process -FilePath $found }
}
$result = @{ ok = $true; detail = ('Opened ' + $name); app = $name }
`;

export const CLOSE_PS = String.raw`
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class JWinCloseApp {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);
  public class WinRef { public long Hwnd; public int Pid; public string Title; }
  public static List<WinRef> Windows() {
    var list = new List<WinRef>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      int cloaked = 0;
      if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      var sb = new StringBuilder(512);
      GetWindowText(h, sb, 512);
      if (sb.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      list.Add(new WinRef { Hwnd = h.ToInt64(), Pid = (int)pid, Title = sb.ToString() });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
$name = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:JARVIS_ARG_NAME_B64))
$force = $env:JARVIS_ARG_FORCE -eq '1'
$clean = ($name.Trim() -replace '\.exe$','')
if ([string]::IsNullOrWhiteSpace($clean)) { throw 'App name is required.' }
$sharedHosts = @('ApplicationFrameHost', 'ShellExperienceHost', 'StartMenuExperienceHost', 'SearchHost', 'TextInputHost', 'explorer')
$procs = @{}
Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $procs[[int]$_.Id] = [string]$_.ProcessName }
$pattern = '*' + [WildcardPattern]::Escape($name.Trim()) + '*'
$targets = @()
foreach ($w in [JWinCloseApp]::Windows()) {
  $title = [string]$w.Title
  if ([string]::IsNullOrWhiteSpace($title)) { continue }
  $procName = [string]$procs[[int]$w.Pid]
  $byName = ($procName -ieq $clean -or $procName -ieq $name.Trim())
  $byTitle = ($title -like $pattern)
  if (-not ($byName -or $byTitle)) { continue }
  $targets += [pscustomobject]@{ Hwnd = [IntPtr]$w.Hwnd; Pid = [int]$w.Pid; Proc = $procName }
}
if ($targets.Count -eq 0) { throw ('No matching app or window found: ' + $name) }
foreach ($t in $targets) {
  try { [void][JWinCloseApp]::PostMessage($t.Hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) } catch {}
}
$deadline = [DateTime]::UtcNow.AddMilliseconds(1800)
while ([DateTime]::UtcNow -lt $deadline) {
  $alive = $false
  foreach ($t in $targets) { if ([JWinCloseApp]::IsWindow($t.Hwnd)) { $alive = $true; break } }
  if (-not $alive) { break }
  Start-Sleep -Milliseconds 100
}
if ($force) {
  $kill = @{}
  foreach ($t in $targets) {
    if ([JWinCloseApp]::IsWindow($t.Hwnd) -and ($sharedHosts -notcontains $t.Proc)) { $kill[$t.Pid] = $true }
  }
  foreach ($pidValue in @($kill.Keys)) {
    try {
      $p = Get-Process -Id ([int]$pidValue) -ErrorAction SilentlyContinue
      if ($p -and ($sharedHosts -notcontains $p.ProcessName)) { $p.Kill(); [void]$p.WaitForExit(1500) }
    } catch {}
  }
  $forceDeadline = [DateTime]::UtcNow.AddMilliseconds(1200)
  while ([DateTime]::UtcNow -lt $forceDeadline) {
    $alive = $false
    foreach ($t in $targets) { if ([JWinCloseApp]::IsWindow($t.Hwnd)) { $alive = $true; break } }
    if (-not $alive) { break }
    Start-Sleep -Milliseconds 100
  }
}
$closed = 0
$stillOpen = 0
foreach ($t in $targets) {
  if ([JWinCloseApp]::IsWindow($t.Hwnd)) { $stillOpen++ } else { $closed++ }
}
if ($stillOpen -gt 0) {
  if ($force) { throw ('Could not close all matching windows for: ' + $name) }
  throw 'The app did not close. It may have unsaved changes or a confirmation dialog. Use force: true to close it.'
}
$result = @{ ok = $true; detail = ('Closed ' + $name); closed = $closed }
`;

export const RUN_COMMAND_PS = String.raw`
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ProgressPreference = 'SilentlyContinue'
$cmd = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:JARVIS_ARG_COMMAND_B64))
Invoke-Expression $cmd
$ok = $?
$code = $LASTEXITCODE
if ($code -is [int] -and $code -ne 0) { exit $code }
if (-not $ok) { exit 1 }
exit 0
`;

export const suspendPowerScript = (mode) =>
  `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::${mode}, $false, $false)`;
