$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class NxRemoteInput
{
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", SetLastError = true)] public static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll", SetLastError = true)] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll", SetLastError = true)] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll", EntryPoint = "SendInput", SetLastError = true)] public static extern uint SendInputMouse(uint nInputs, INPUT_MOUSE[] pInputs, int cbSize);

    public const uint MOUSEEVENTF_MOVE = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;
    public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit, Size = 40)]
    public struct INPUT
    {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit, Size = 40)]
    public struct INPUT_MOUSE
    {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public MOUSEINPUT mi;
    }

    public static void Unicode(char value)
    {
        INPUT down = new INPUT();
        down.type = 1;
        down.ki.wVk = 0;
        down.ki.wScan = value;
        down.ki.dwFlags = KEYEVENTF_UNICODE;
        INPUT up = down;
        up.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
        SendInput(1, new INPUT[] { down }, Marshal.SizeOf(typeof(INPUT)));
        SendInput(1, new INPUT[] { up }, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void Key(byte vk, bool up)
    {
        keybd_event(vk, 0, up ? KEYEVENTF_KEYUP : 0, UIntPtr.Zero);
    }

    public static void Mouse(uint flags, int data)
    {
        mouse_event(flags, 0, 0, data, UIntPtr.Zero);
    }

    public static void Move(double nx, double ny)
    {
        double cx = Math.Max(0, Math.Min(1, nx));
        double cy = Math.Max(0, Math.Min(1, ny));
        INPUT_MOUSE input = new INPUT_MOUSE();
        input.type = 0;
        input.mi.dx = (int)Math.Round(cx * 65535.0);
        input.mi.dy = (int)Math.Round(cy * 65535.0);
        input.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE;
        SendInputMouse(1, new INPUT_MOUSE[] { input }, Marshal.SizeOf(typeof(INPUT_MOUSE)));
    }
}
'@

[NxRemoteInput]::SetProcessDPIAware() | Out-Null
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line -eq 'quit') { break }
  try {
    $parts = $line.Trim().Split(' ')
    if ($parts.Length -lt 2) { continue }
    switch ($parts[0]) {
      'm' { [NxRemoteInput]::Move([double]$parts[1], [double]$parts[2]) }
      'd' {
        switch ($parts[1]) {
          '0' { [NxRemoteInput]::Mouse([NxRemoteInput]::MOUSEEVENTF_LEFTDOWN, 0) }
          '1' { [NxRemoteInput]::Mouse([NxRemoteInput]::MOUSEEVENTF_MIDDLEDOWN, 0) }
          '2' { [NxRemoteInput]::Mouse([NxRemoteInput]::MOUSEEVENTF_RIGHTDOWN, 0) }
        }
      }
      'u' {
        switch ($parts[1]) {
          '0' { [NxRemoteInput]::Mouse([NxRemoteInput]::MOUSEEVENTF_LEFTUP, 0) }
          '1' { [NxRemoteInput]::Mouse([NxRemoteInput]::MOUSEEVENTF_MIDDLEUP, 0) }
          '2' { [NxRemoteInput]::Mouse([NxRemoteInput]::MOUSEEVENTF_RIGHTUP, 0) }
        }
      }
      'w' { [NxRemoteInput]::Mouse([NxRemoteInput]::MOUSEEVENTF_WHEEL, [int]$parts[1]) }
      'k' { [NxRemoteInput]::Key([byte][int]$parts[2], $parts[1] -eq 'u') }
      'c' { [NxRemoteInput]::Unicode([char][int]$parts[1]) }
    }
  } catch {
    # Ignore malformed input; the stream must stay alive.
  }
}
