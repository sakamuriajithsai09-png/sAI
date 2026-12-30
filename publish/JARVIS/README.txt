JARVIS Windows Agent 2.0.0

How to install:
Option A: double-click JARVIS-Setup.cmd (one file). It unpacks these files to %LOCALAPPDATA%\Programs\JARVIS and starts the setup.
Option B: keep all files in this folder together and double-click Install-JARVIS.cmd.
1. Follow the prompts. The setup needs Node.js 20 or newer and Python 3.
2. Press Ctrl+Alt+J in any app to open the JARVIS console.
   Press Ctrl+Alt+V to turn voice command on or off.

Get the NVIDIA Nemotron API key (main model):
1. Open https://build.nvidia.com in your browser.
2. Sign in, or create a free NVIDIA account.
3. Open a Nemotron model, for example nvidia/nemotron-3.5-lightning-30b-a3b.
4. Click Generate API Key and copy the key.
5. Paste it in the JARVIS setup when the setup asks for it.

Gemini is optional. It is only the fallback when Nemotron fails:
1. Open https://aistudio.google.com/apikey in your browser.
2. Sign in with a Google account.
3. Click Create API key and copy the key.
4. Paste it when the setup asks for it, or type skip.

To add or change them later, right-click the JARVIS tray icon and click 'Change NVIDIA (Nemotron) API key' or 'Change Gemini API key'.
Without a key, simple local commands still work.

Quiz extension (Chrome): ask JARVIS 'install the quiz extension', or open quiz-ext in this folder.
  1. Open chrome://extensions in Google Chrome.
  2. Turn on Developer mode.
  3. Click Load unpacked and pick the quiz-ext folder (in JARVIS Workspace after asking JARVIS).
  4. Open the quiz page, refresh it with F5, click the extension icon and click Start.

See WINDOWS-AGENT.md for all features and settings.
