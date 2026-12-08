$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$code = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Drawing.Imaging;
using System.Threading;

public static class WinCap4 {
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
  // PostMessageW — used to send WM_CLOSE (0x0010), the exact message a caption-X click generates.
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);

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

  public static void Close(IntPtr h) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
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
foreach ($h in [WinCap4]::WindowsForPid([uint32]$p.Id)) {
  $t = [WinCap4]::Title($h)
  if ($t -eq "DoctorMarkdown") { $homeH = $h } elseif ($t -like "*Sample*") { $docH = $h }
}
Write-Output ("home window found: " + [bool]$homeH + " | doc window found: " + [bool]$docH)
if (-not $docH) { Write-Output "FAILED: no doc window"; exit 1 }

# Diagnose native title: sample doc is dirty on load (unsaved), so expect "● Sample.md"
Write-Output ("native doc title on load: [" + [WinCap4]::Title($docH) + "]")

$dir = Join-Path $env:TEMP "dm_shots4"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
function ImgSize($path) { $im = [System.Drawing.Image]::FromFile($path); $s = @($im.Width, $im.Height); $im.Dispose(); return $s }
function GetRect($h) { $r = New-Object WinCap4+RECT; [WinCap4]::GetWindowRect($h, [ref]$r) | Out-Null; return $r }

# ---- 1. Baseline: doc window split view ----
$dr = GetRect $docH
[WinCap4]::MoveWindow($docH, 80, 70, ($dr.R - $dr.L), ($dr.B - $dr.T), $true) | Out-Null
Start-Sleep -Milliseconds 500
$dr = GetRect $docH
[WinCap4]::Capture($docH, (Join-Path $dir "1_doc_loaded.png"))
$dsz = ImgSize (Join-Path $dir "1_doc_loaded.png")
Write-Output ("doc image: {0}x{1}" -f $dsz[0], $dsz[1])

# ---- 2. PostMessage WM_CLOSE (== caption-X click) with unsaved changes -> expect modal, window still open ----
[WinCap4]::Close($docH)
Start-Sleep -Milliseconds 1800
$alive = $false
foreach ($h in [WinCap4]::WindowsForPid([uint32]$p.Id)) { if ($h -eq $docH) { $alive = $true } }
Write-Output ("doc window still open after WM_CLOSE (expect True): " + $alive)
[WinCap4]::Capture($docH, (Join-Path $dir "2_doc_close_modal.png"))

# ---- 3. Click "Don't Save" in the modal -> expect the doc window to actually close ----
$dr = GetRect $docH
[WinCap4]::SetForegroundWindow($docH) | Out-Null
Start-Sleep -Milliseconds 300
[WinCap4]::Click(($dr.L + 704), ($dr.T + 478))   # "Don't Save" button center (modal is centered, buttons right-aligned)
Start-Sleep -Milliseconds 1800
$closed = $true
foreach ($h in [WinCap4]::WindowsForPid([uint32]$p.Id)) { if ($h -eq $docH) { $closed = $false } }
Write-Output ("doc window closed after Don't Save (expect True): " + $closed)
if (-not $closed) { [WinCap4]::Capture($docH, (Join-Path $dir "3_doc_after_dontsave.png")) }

# ---- 4. App itself must still be alive (home window open) ----
$homeAlive = $false
foreach ($h in [WinCap4]::WindowsForPid([uint32]$p.Id)) { if ($h -eq $homeH) { $homeAlive = $true } }
Write-Output ("home window still alive (expect True): " + $homeAlive)

Write-Output "Shots saved to $dir"
Get-ChildItem $dir | Select-Object Name, Length | Format-Table -AutoSize | Out-String

# cleanup
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
Write-Output "app stopped"
