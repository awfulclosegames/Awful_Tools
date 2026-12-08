$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$code = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Drawing.Imaging;

public static class WinCap {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int max);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);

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
      PrintWindow(h, hdc, 2); // PW_RENDERFULLCONTENT
      g.ReleaseHdc(hdc);
    }
    bmp.Save(path, ImageFormat.Png);
    bmp.Dispose();
  }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies "System.Drawing"

$exe = "D:\Agent_Work\SimpleApps\DoctorMarkdown\src-tauri\target\debug\DoctorMarkdown.exe"
Get-Process DoctorMarkdown -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 500

$env:DM_SELFTEST = "1"
$p = Start-Process -FilePath $exe -PassThru
Write-Output "PID: $($p.Id)"
Start-Sleep -Seconds 10

if ($p.HasExited) { Write-Output "FAILED: process exited, code=$($p.ExitCode)"; exit 1 }
Write-Output "ALIVE after 10s"

$wins = [WinCap]::WindowsForPid([uint32]$p.Id)
Write-Output ("Top-level windows: " + $wins.Count)
foreach ($h in $wins) { Write-Output ("  - " + [WinCap]::Title($h)) }

$dir = Join-Path $env:TEMP "dm_shots"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$i = 0
foreach ($h in $wins) {
  $safe = ([WinCap]::Title($h) -replace '[^A-Za-z0-9]+','_')
  [WinCap]::Capture($h, (Join-Path $dir ("win_$i_" + $safe + ".png")))
  $i++
}
Write-Output "Shots saved to $dir"
Get-ChildItem $dir | Select-Object Name, Length | Format-Table -AutoSize | Out-String
