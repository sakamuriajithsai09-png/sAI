// Launcher for JARVIS-Setup.exe. Setup-JARVIS.ps1 compiles this file with csc.exe.
// The zip package is an embedded resource named JARVIS-Setup.zip.
// This program unpacks the zip to %LOCALAPPDATA%\Programs\JARVIS and starts Install-JARVIS.cmd.
// Test hooks (optional): JARVIS_SETUP_PARENT sets the parent folder (default %LOCALAPPDATA%\Programs),
// JARVIS_SETUP_EXTRACT_ONLY=1 stops after unpacking.
// JARVIS_SETUP_INSTALL_ARGS runs Install-JARVIS.ps1 directly with these options (for example -SkipKey -NoStart).
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;

static class JarvisSetup
{
    static int Main()
    {
        bool extractOnly = Environment.GetEnvironmentVariable("JARVIS_SETUP_EXTRACT_ONLY") == "1";
        try
        {
            Console.Title = "JARVIS Setup";
            string parent = Environment.GetEnvironmentVariable("JARVIS_SETUP_PARENT");
            if (string.IsNullOrEmpty(parent))
                parent = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
            string dest = Path.Combine(parent, "JARVIS");

            Console.WriteLine();
            Console.WriteLine("JARVIS setup");
            Console.WriteLine("------------");
            Console.WriteLine("Installing JARVIS to " + dest);
            Directory.CreateDirectory(parent);

            string tmpZip = Path.Combine(Path.GetTempPath(), "jarvis-setup-" + Guid.NewGuid().ToString("N") + ".zip");
            using (Stream res = Assembly.GetExecutingAssembly().GetManifestResourceStream("JARVIS-Setup.zip"))
            {
                if (res == null) throw new Exception("This setup file is damaged. Download it again.");
                using (FileStream fs = File.Create(tmpZip)) { res.CopyTo(fs); }
            }
            try
            {
                string root = Path.GetFullPath(parent);
                if (!root.EndsWith("\\")) root += "\\";
                using (ZipArchive zip = ZipFile.OpenRead(tmpZip))
                {
                    foreach (ZipArchiveEntry e in zip.Entries)
                    {
                        string full = Path.GetFullPath(Path.Combine(parent, e.FullName.Replace('/', '\\')));
                        if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue;
                        if (string.IsNullOrEmpty(e.Name)) { Directory.CreateDirectory(full); continue; }
                        Directory.CreateDirectory(Path.GetDirectoryName(full));
                        e.ExtractToFile(full, true);
                    }
                }
            }
            finally
            {
                try { File.Delete(tmpZip); } catch { }
            }

            string install = Path.Combine(dest, "Install-JARVIS.cmd");
            if (!File.Exists(install)) throw new Exception("The setup files are missing. Download the setup file again.");
            Console.WriteLine("Files are in " + dest);
            if (extractOnly) { Console.WriteLine("Extract only: done."); return 0; }

            Console.WriteLine("Starting the setup...");
            ProcessStartInfo psi;
            string extraArgs = Environment.GetEnvironmentVariable("JARVIS_SETUP_INSTALL_ARGS");
            if (!string.IsNullOrEmpty(extraArgs))
            {
                psi = new ProcessStartInfo(
                    Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                    "-NoProfile -ExecutionPolicy Bypass -File \"" + Path.Combine(dest, "Install-JARVIS.ps1") + "\" " + extraArgs);
            }
            else
            {
                psi = new ProcessStartInfo(
                    Path.Combine(Environment.SystemDirectory, "cmd.exe"),
                    "/c \"\"" + install + "\"\"");
            }
            psi.WorkingDirectory = dest;
            psi.UseShellExecute = false;
            using (Process p = Process.Start(psi)) { p.WaitForExit(); }
            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine("Setup failed: " + ex.Message);
            if (!extractOnly)
            {
                Console.Write("Press Enter to close");
                try { Console.ReadLine(); } catch { }
            }
            return 1;
        }
    }
}
