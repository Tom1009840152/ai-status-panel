// Windows x64 helper for the vendor collection of a Waveshare -079-HD.
// Packet format: https://files.waveshare.com/wiki/common/HID_brightness.py
// Keep the Windows HID and touchscreen drivers attached.
using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

internal static class WaveshareBrightness
{
    const int Invalid = 2, Missing = 3, Ambiguous = 4, Incompatible = 5, Failed = 6;
    const uint HidSuccess = 0x00110000;
    const byte ReportId = 9;
    const string Interface = @"\\?\hid#vid_0712&pid_000a&col02#";
    const string Model = "Waveshare -079-HD";

    [DllImport("hid.dll")]
    static extern void HidD_GetHidGuid(out Guid guid);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern uint CM_Get_Device_Interface_List_Size(out uint size, ref Guid guid, string id, uint flags);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern uint CM_Get_Device_Interface_List(ref Guid guid, string id, [Out] char[] list, uint size, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security,
        uint disposition, uint flags, IntPtr template);
    [DllImport("hid.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern byte HidD_GetProductString(SafeFileHandle device, StringBuilder buffer, uint length);
    [DllImport("hid.dll")]
    static extern byte HidD_GetPreparsedData(SafeFileHandle device, out IntPtr data);
    [DllImport("hid.dll")]
    static extern byte HidD_FreePreparsedData(IntPtr data);
    [DllImport("hid.dll")]
    static extern uint HidP_GetCaps(IntPtr data, [Out] ushort[] caps);
    [DllImport("hid.dll")]
    static extern uint HidP_InitializeReportForID(int type, byte id, IntPtr data, [Out] byte[] report, uint length);
    [DllImport("kernel32.dll")]
    static extern bool WriteFile(SafeFileHandle handle, byte[] buffer, uint size, out uint written, IntPtr overlapped);

    static bool Matches(SafeFileHandle handle)
    {
        var name = new StringBuilder(127);
        if (HidD_GetProductString(handle, name, 254) == 0 || name.ToString().Trim() != Model) return false;
        IntPtr data;
        if (HidD_GetPreparsedData(handle, out data) == 0) return false;
        try
        {
            var caps = new ushort[32];
            var report = new byte[5];
            // HIDP_CAPS starts with usage, usage page and the three report lengths.
            return HidP_GetCaps(data, caps) == HidSuccess && caps[0] == 1 && caps[1] == 0xff00
                && caps[2] == 64 && caps[3] == 5 && caps[4] == 0
                && HidP_InitializeReportForID(1, ReportId, data, report, 5) == HidSuccess
                && report[0] == ReportId;
        }
        finally { HidD_FreePreparsedData(data); }
    }

    static byte[][] Reports(int percent)
    {
        // The controller expects a reset report followed by the target twice.
        byte level = (byte)(percent * 255 / 100);
        var reset = new byte[] { ReportId, 8, 247, 0, 255 };
        var target = new byte[] { ReportId, 8, 247, level, (byte)(255 - level) };
        return new byte[][] { reset, target, target };
    }

    static int Run(string[] args)
    {
        bool probe = args.Length == 1 && args[0] == "--probe";
        int percent = 0;
        if (!probe)
        {
            if (args.Length != 2 || (args[0] != "--preview" && args[0] != "--set")) return Invalid;
            if (!int.TryParse(args[1], NumberStyles.None, CultureInfo.InvariantCulture, out percent) ||
                percent < 10 || percent > 100 || percent % 10 != 0) return Invalid;
            if (args[0] == "--preview")
            {
                foreach (var report in Reports(percent)) Console.WriteLine(BitConverter.ToString(report));
                return 0;
            }
        }

        Guid guid;
        HidD_GetHidGuid(out guid);
        uint size;
        if (CM_Get_Device_Interface_List_Size(out size, ref guid, null, 0) != 0) return Failed;
        var list = new char[size];
        if (CM_Get_Device_Interface_List(ref guid, null, list, size, 0) != 0) return Failed;
        string path = null;
        foreach (var candidate in new string(list).Split('\0'))
        {
            if (!candidate.StartsWith(Interface, StringComparison.OrdinalIgnoreCase)) continue;
            if (path != null) return Ambiguous;
            path = candidate;
        }
        if (path == null) return Missing;
        // Open only the vendor collection. Probe checks access and initializes a
        // local report buffer without sending anything to the display.
        using (var handle = CreateFile(path, 0x40000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero))
        {
            if (handle.IsInvalid) return Failed;
            if (!Matches(handle)) return Incompatible;
            if (probe)
            {
                Console.WriteLine(Model + " / 0712:000A / FF00:01 / output 09 (5 bytes)");
                return 0;
            }
            bool sent = true;
            foreach (var report in Reports(percent))
            {
                uint written;
                // Even on a short write, attempt both nonzero target reports.
                if (!WriteFile(handle, report, (uint)report.Length, out written, IntPtr.Zero)
                    || written != report.Length) sent = false;
            }
            return sent ? 0 : Failed;
        }
    }

    static int Main(string[] args)
    {
        try { return Run(args); }
        catch (Exception) { return Failed; }
    }
}
