JARVIS Windows Agent 2.0.0

How to install:
Option A: double-click JARVIS-Setup.cmd (one file). It unpacks these files to %LOCALAPPDATA%\Programs\JARVIS and starts the setup.
Option B: keep all files in this folder together and double-click Install-JARVIS.cmd.
2. Follow the prompts. The setup needs Node.js 20 or newer and Python 3.
   When asked, paste your own free Gemini API key (https://aistudio.google.com/apikey).
3. Press Ctrl+Alt+J in any app to open the JARVIS console.
   Press Ctrl+Alt+V to turn voice command on or off.
   To change the Gemini API key later, right-click the JARVIS tray icon and click 'Change Gemini API key'.

Main model: a free NVIDIA Nemotron key (https://build.nvidia.com). JARVIS tries it first.
Fallback: a free Gemini key (https://aistudio.google.com/apikey) is used when Nemotron fails.
To add or change it, right-click the JARVIS tray icon and click 'Change NVIDIA (Nemotron) API key'.
Without a key, simple local commands still work.

See WINDOWS-AGENT.md for all features and settings.
