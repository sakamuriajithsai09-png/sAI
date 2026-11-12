JARVIS Windows Companion — v1

Windows 10/11 with Windows PowerShell and a desktop session required.

1. Extract this ZIP into a folder on your Windows PC.
2. On the JARVIS Automation page, select an app or enter an HTTPS website.
3. Review the action and choose Download PC request.
4. Right-click JARVIS-Companion.ps1 and choose Run with PowerShell.
5. Select the downloaded launch.jarvis.json file.
6. Review the exact app or website in the Windows dialog. Choose Yes to launch,
   or No to cancel. Close the file picker to exit the companion.

This is an unsigned, readable PowerShell script, not an installer. If Windows or
your organisation blocks scripts, do not bypass security policy. Ask your PC
administrator to review/approve the script. No administrator access is needed.

Supported apps: Notepad, Calculator, Paint in their standard Windows locations.
Websites open in your default browser. Only HTTPS domain URLs without embedded
credentials are supported. Review unfamiliar sites before confirming.

The companion has no network listener, pairing token, cloud connection,
scheduled jobs, file access automation or arbitrary command execution.
Only the selected request file is read. Nothing starts automatically. The web
page cannot tell whether a Windows launch succeeded. Local errors appear in
the Windows companion. Requests may reveal their website URL: delete them if
you do not want to keep them. Do not include private links or credentials.

This package was prepared on Linux; actual Windows app launches still require
verification on your PC. No AI requests or paid services are used.