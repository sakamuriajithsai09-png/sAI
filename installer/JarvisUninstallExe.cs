// Standalone uninstaller for JARVIS. Setup-JARVIS.ps1 compiles this file with csc.exe.
// Output: publish\Uninstall.exe
// It stops JARVIS, removes the autostart value and the Desktop shortcut, and deletes
// %LOCALAPPDATA%\Programs\JARVIS (program files, .env and agent data).
// Test hooks (optional): JARVIS_UNINSTALL_DIR sets the folder to delete (default %LOCALAPPDATA%\Programs\JARVIS),
// JARVIS_UNINSTALL_YES=1 skips the question, JARVIS_UNINSTALL_NO_SYSTEM=1 skips the registry and shortcut.
using System;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Threading;
using Microsoft.Win32;

static class JarvisUninstall
{
    static int Main()
    {
        try
        {
            Console.Title = "JARVIS Uninstall";
            bool yes = Environment.GetEnvironmentVariable("JARVIS_UNINSTALL_YES") == "1";
            bool noSystem = Environment.GetEnvironmentVariable("JARVIS_UNINSTALL_NO_SYSTEM") == "1";
            string parent = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
            string dest = Environment.GetEnvironmentVariable("JARVIS_UNINSTALL_DIR");
            if (string.IsNullOrEmpty(dest))
                dest = Path.Combine(parent, "JARVIS");
            dest = Path.GetFullPath(dest);

            Console.WriteLine();
            Console.WriteLine("JARVIS uninstall");
            Console.WriteLine("-----------------");
            Console.WriteLine("This removes JARVIS from this PC:");
            Console.WriteLine("  - stops JARVIS");
            Console.WriteLine("  - removes the Start with Windows setting");
            Console.WriteLine("  - removes the Desktop shortcut");
            Console.WriteLine("  - deletes " + dest);
            Console.WriteLine("Your files in JARVIS Workspace stay.");
            Console.WriteLine();
            if (!yes)
            {
                Console.Write("Remove JARVIS now? (y/N): ");
                string ans = Console.ReadLine();
                if (ans == null || (ans.Trim().ToLowerInvariant() != "y" && ans.Trim().ToLowerInvariant() != "yes"))
                {
                    Console.WriteLine("Nothing was removed.");
                    return 0;
                }
            }

            int stopped = StopProcesses(dest);
            if (stopped > 0)
            {
                Console.WriteLine("Stopped " + stopped + " JARVIS process(es).");
                Thread.Sleep(1200);
            }

            if (!noSystem)
            {
                RemoveAutostart(dest);
                RemoveShortcut();
            }

            string self = Path.GetFullPath(Process.GetCurrentProcess().MainModule.FileName);
            bool inside = self.StartsWith(dest + "\\", StringComparison.OrdinalIgnoreCase) || string.Equals(self, dest, StringComparison.OrdinalIgnoreCase);
            if (Directory.Exists(dest))
            {
                try
                {
                    if (!inside) Directory.Delete(dest, true);
                }
                catch (Exception ex)
                {
                    Console.WriteLine("Some files could not be removed now: " + ex.Message);
                }
            }
            if (Directory.Exists(dest) || inside)
            {
                ScheduleDelete(dest);
                Console.WriteLine("JARVIS files will be deleted in a moment.");
            }
            else
            {
                Console.WriteLine("Removed " + dest);
            }
            Console.WriteLine("Uninstall done.");
            if (!yes)
            {
                Console.Write("Press Enter to close");
                try { Console.ReadLine(); } catch { }
            }
            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine("Uninstall failed: " + ex.Message);
            Console.Write("Press Enter to close");
            try { Console.ReadLine(); } catch { }
            return 1;
        }
    }

    // Stop tray.py, agent server, voice helper and UI helper that run from the JARVIS folder.
    static int StopProcesses(string dest)
    {
        int count = 0;
        try
        {
            string[] watch = new string[] { "tray.py", "server.mjs", "win_actions.py", "voice_bg.ps1", "ui_find.ps1" };
            int selfPid = Process.GetCurrentProcess().Id;
            using (ManagementObjectSearcher searcher = new ManagementObjectSearcher(
                "SELECT ProcessId, CommandLine FROM Win32_Process"))
            {
                foreach (ManagementObject obj in searcher.Get())
                {
                    try
                    {
                        int pid = Convert.ToInt32(obj["ProcessId"]);
                        if (pid == selfPid) continue;
                        string cmd = obj["CommandLine"] as string;
                        if (string.IsNullOrEmpty(cmd)) continue;
                        if (cmd.IndexOf(dest, StringComparison.OrdinalIgnoreCase) < 0) continue;
                        bool match = false;
                        foreach (string w in watch)
                        {
                            if (cmd.IndexOf(w, StringComparison.OrdinalIgnoreCase) >= 0) { match = true; break; }
                        }
                        if (!match) continue;
                        Process.GetProcessById(pid).Kill();
                        count++;
                    }
                    catch { }
                }
            }
        }
        catch { }
        return count;
    }

    static void RemoveAutostart(string dest)
    {
        try
        {
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Run", true))
            {
                if (key == null) return;
                object val = key.GetValue("JARVIS");
                string data = val as string;
                if (string.IsNullOrEmpty(data)) return;
                if (data.IndexOf(dest, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    data.IndexOf("tray.py", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    key.DeleteValue("JARVIS", false);
                    Console.WriteLine("Removed the Start with Windows setting.");
                }
            }
        }
        catch { }
    }

    static void RemoveShortcut()
    {
        try
        {
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            foreach (string name in new string[] { "JARVIS.lnk", "Uninstall JARVIS.lnk" })
            {
                string lnk = Path.Combine(desktop, name);
                if (File.Exists(lnk))
                {
                    File.Delete(lnk);
                    Console.WriteLine("Removed the Desktop shortcut " + name + ".");
                }
            }
        }
        catch { }
    }

    // Delete the folder after this program exits. Works when Uninstall.exe runs from inside the folder.
    static void ScheduleDelete(string dest)
    {
        try
        {
            string bat = Path.Combine(Path.GetTempPath(), "jarvis-uninstall-" + Guid.NewGuid().ToString("N") + ".cmd");
            string text = "@echo off\r\n" +
                "timeout /t 2 /nobreak >nul\r\n" +
                "rmdir /s /q \"" + dest.Replace("\"", "") + "\"\r\n" +
                "del /f /q \"%~f0\"\r\n";
            File.WriteAllText(bat, text);
            ProcessStartInfo psi = new ProcessStartInfo(
                Path.Combine(Environment.SystemDirectory, "cmd.exe"),
                "/c \"\"" + bat + "\"\"");
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            psi.CreateNoWindow = true;
            psi.UseShellExecute = false;
            Process.Start(psi);
        }
        catch { }
    }
}
