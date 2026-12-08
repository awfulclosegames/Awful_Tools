$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$code = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Drawing.Imaging;
using System.Threading;

public static class WinCap3 {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool repaint);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int max);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);

  public static List<IntPtr> WindowsForPid(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h) && GetWindowTextLength(h) > 0) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }

  public static string Title(IntPtr h) {
    var sb = new System.Text.StringBuilder(512);
    GetWindowText(h, sb, 512); return sb.ToString();
  }

  public static void Capture(IntPtr h, string path) {
    RECT r; GetWindowRect(h, out r);
    int w = r.R - r.L, ht = r.B - r.T;
    if (w <= 0 || ht <= 0) return;
    var bmp = new Bitmap(w, ht, PixelFormat.Format32bppArgb);
    using (var g = Graphics.FromImage(bmp)) {
      IntPtr hdc = g.GetHdc();
      PrintWindow(h, hdc, 2);
      g.ReleaseHdc(hdc);
    }
    bmp.Save(path, ImageFormat.Png);
    bmp.Dispose();
  }

  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    Thread.Sleep(80);
    mouse_event(0x0002, 0,0,0, IntPtr.Zero); // LEFTDOWN
    Thread.Sleep(60);
    mouse_event(0x0004, 0,0,0, IntPtr.Zero); // LEFTUP
  }

  public static void Key(byte vk) {
    keybd_event(vk, 0, 0, IntPtr.Zero);
    Thread.Sleep(25);
    keybd_event(vk, 0, 2, IntPtr.Zero);
    Thread.Sleep(25);
  }

  // Types a string; '\n' becomes Enter. ASCII chars use their byte value as VK code.
  public static void Type(string s) {
    foreach (char c in s) {
      if (c == '\n') { Key(0x0D); continue; }
      byte vk = (byte)c;
      keybd_event(vk, 0, 0, IntPtr.Zero);
      Thread.Sleep(12);
      keybd_event(vk, 0, 2, IntPtr.Zero);
      Thread.Sleep(12);
    }
  }

  public static void CtrlEnd() {
    keybd_event(0x11, 0, 0, IntPtr.Zero); // ctrl down
    Thread.Sleep(40);
    Key(0x23);                            // end
    Thread.Sleep(40);
    keybd_event(0x11, 0, 2, IntPtr.Zero); // ctrl up
  }

  public static void AltF4() {
    keybd_event(0x12, 0, 0, IntPtr.Zero); // alt down
    Thread.Sleep(60);
    Key(0x73);                            // f4
    Thread.Sleep(60);
    keybd_event(0x12, 0, 2, IntPtr.Zero); // alt up
  }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies "System.Drawing"

$exe = "D:\Agent_Work\SimpleApps\DoctorMarkdown\src-tauri\target\debug\DoctorMarkdown.exe"
Get-Process DoctorMarkdown -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 600

$env:DM_SELFTEST = "1"
$p = Start-Process -FilePath $exe -PassThru
Write-Output "PID: $($p.Id)"
Start-Sleep -Seconds 10
if ($p.HasExited) { Write-Output "FAILED: process exited code=$($p.ExitCode)"; exit 1 }
Write-Output "ALIVE"

$homeH = $null; $docH = $null
foreach ($h in [WinCap3]::WindowsForPid([uint32]$p.Id)) {
  $t = [WinCap3]::Title($h)
  if ($t -eq "DoctorMarkdown") { $homeH = $h } elseif ($t -like "*Sample*") { $docH = $h }
}
Write-Output ("home window found: " + [bool]$homeH + " | doc window found: " + [bool]$docH)
if (-not $docH) { Write-Output "FAILED: no doc window"; exit 1 }

$dir = Join-Path $env:TEMP "dm_shots3"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
function ImgSize($path) { $im = [System.Drawing.Image]::FromFile($path); $s = @($im.Width, $im.Height); $im.Dispose(); return $s }
function GetRect($h) { $r = New-Object WinCap3+RECT; [WinCap3]::GetWindowRect($h, [ref]$r) | Out-Null; return $r }

# ---- 1. Doc window: baseline split view ----
$dr = GetRect $docH
[WinCap3]::MoveWindow($docH, 80, 70, ($dr.R - $dr.L), ($dr.B - $dr.T), $true) | Out-Null
Start-Sleep -Milliseconds 500
$dr = GetRect $docH
[WinCap3]::Capture($docH, (Join-Path $dir "1_doc_split_before.png"))
$dsz = ImgSize (Join-Path $dir "1_doc_split_before.png")
Write-Output ("doc image: {0}x{1}" -f $dsz[0], $dsz[1])

# ---- 2. Type into the raw pane: click textarea, Ctrl+End, type a heading ----
[WinCap3]::SetForegroundWindow($docH) | Out-Null
Start-Sleep -Milliseconds 300
[WinCap3]::Click(($dr.L + 300), ($dr.T + 250))      # inside SOURCE textarea (left pane)
Start-Sleep -Milliseconds 400
[WinCap3]::CtrlEnd()
Start-Sleep -Milliseconds 300
[WinCap3]::Type("`n`n# TYPED BY SELFTEST")
Start-Sleep -Milliseconds 1200                       # debounce (120ms) + render
$dr = GetRect $docH
[WinCap3]::Capture($docH, (Join-Path $dir "2_doc_typed.png"))

# ---- 3. Click "Rendered" view mode -> preview should now FILL the window ----
[WinCap3]::Click(($dr.L + 851), ($dr.T + 55))
Start-Sleep -Milliseconds 900
[WinCap3]::Capture($docH, (Join-Path $dir "3_doc_rendered_full.png"))

# ---- 4. Click "Raw" view mode -> raw pane should fill the window ----
[WinCap3]::Click(($dr.L + 724), ($dr.T + 55))
Start-Sleep -Milliseconds 900
[WinCap3]::Capture($docH, (Join-Path $dir "4_doc_raw_full.png"))

# ---- 5. Alt+F4 with unsaved changes -> expect modal, window still open ----
$dr = GetRect $docH
[WinCap3]::SetForegroundWindow($docH) | Out-Null
Start-Sleep -Milliseconds 300
[WinCap3]::AltF4()
Start-Sleep -Milliseconds 1600
$alive = $false
foreach ($h in [WinCap3]::WindowsForPid([uint32]$p.Id)) { if ($h -eq $docH) { $alive = $true } }
Write-Output ("doc window still open after Alt+F4 (expect True): " + $alive)
[WinCap3]::Capture($docH, (Join-Path $dir "5_doc_close_modal.png"))

# ---- 6. Click "Don't Save" in the modal -> expect the doc window to close ----
$dr = GetRect $docH
[WinCap3]::Click(($dr.L + 716), ($dr.T + 478))      # estimated "Don't Save" button center
Start-Sleep -Milliseconds 1600
$closed = $true
foreach ($h in [WinCap3]::WindowsForPid([uint32]$p.Id)) { if ($h -eq $docH) { $closed = $false } }
Write-Output ("doc window closed after Don't Save (expect True): " + $closed)
if (-not $closed) { [WinCap3]::Capture($docH, (Join-Path $dir "6_doc_after_dontsave.png")) }

Write-Output "Shots saved to $dir"
Get-ChildItem $dir | Select-Object Name, Length | Format-Table -AutoSize | Out-String

# cleanup
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
Write-Output "app stopped"
