# JARVIS Windows Agent

The browser app cannot control Windows by itself. This folder adds a local agent that runs on your Windows PC and does the work for JARVIS.

## What it does

- Runs a small local server on `http://127.0.0.1:8765`. It never listens on the network.
- Acts on Windows through Python 3. All Windows actions run in `agent/win_actions.py` with the Python 3 standard library only. No extra Python packages are needed.
- Opens a JARVIS console in an app window. The console has a chat box, voice command, read-aloud replies and a memory drawer.
- Uses Google Gemini function calling to choose tools. Gemini understands and replies in English, Hindi, Telugu, Tamil, Kannada, Malayalam, Marathi, Bengali, Gujarati, Punjabi, Urdu, and mixed-language messages.
- Main model: NVIDIA Nemotron (`NVIDIA_API_KEY` in `.env`, endpoint `https://integrate.api.nvidia.com/v1/chat/completions`, default model `nvidia/nemotron-3.5-lightning-30b-a3b`). Set another model name with `JARVIS_NEMOTRON_MODEL`. JARVIS turns Nemotron thinking off by default, so replies are fast. Set `JARVIS_NEMOTRON_THINKING=on` to turn thinking on. The free NVIDIA key allows up to 40 requests per minute. JARVIS keeps a one-minute window and waits in line for a free slot, so it can use all 40 requests without HTTP 429 errors. Set `JARVIS_NEMOTRON_RPM` to another number if NVIDIA changes the limit.
- Fallback: Google Gemini (`GEMINI_API_KEY` in `.env`). When Nemotron fails (bad key, quota, service error), JARVIS sends the same request and tools to Gemini. If only `GEMINI_API_KEY` is saved, Gemini is used alone.
- Without either key, a small local command parser still handles simple commands in English, Hindi, Telugu and Tamil (for example `नोटपैड खोलो`, `నోట్‌ప్యాడ్ తెరవండి`, `நோட்பேட் திற`).
- Runs these tools on this PC. All permissions are granted, so every tool runs at once with no approval prompt:

| Tool | Permissions |
| --- | --- |
| System status, date and time | Automatic |
| Open an allowlisted app (Notepad, Calculator, Paint, Explorer, Settings, Task Manager, Snipping Tool, Terminal, Edge, Chrome, VS Code, Word, Excel, PowerPoint, Spotify) | Automatic |
| Open a public HTTPS website | Automatic |
| Open, list, search and read text files in Home, Desktop, Documents, Downloads, Pictures, Music, Videos | Automatic |
| Change volume, control media playback | Automatic |
| Save a memory | Automatic |
| Run one Python 3 script | Automatic; destructive code is blocked |
| Write a text file in `JARVIS Workspace` (in your user folder, e.g. `C:\Users\you\JARVIS Workspace`) or in Documents, Desktop, Downloads or Home | Automatic |
| Take a screenshot | Automatic |
| Look at the screen (screenshot plus active window and open window list) | Automatic |
| Find controls by name (buttons, text fields, links, tabs) with Windows UI Automation | Automatic |
| Virtual cursor: move, click, double click, right click, drag, scroll, type, press keys | Automatic |
| Lock the PC | Automatic |

The Python 3 tool still blocks destructive commands such as `format`, `diskpart`, deleting system folders and shutdown. A blocked command returns an error and does not run. The agent looks for Python 3 in this order: the `JARVIS_PYTHON` setting, `py -3`, `python`, `python3`. It then calls `python.exe` directly, without the `py -3` launcher step, so each Windows action starts faster.

## Virtual cursor

JARVIS can use the real mouse and keyboard like a person at the PC. Two tools do this:

- `look_at_screen` takes a screenshot and reads the active window and the list of open windows. JARVIS also gets the screenshot as an image, so it can see what is on the desktop.
- `virtual_cursor` runs a list of steps in one Python call. Steps run in order: `move`, `click`, `double_click`, `right_click`, `drag`, `scroll`, `type`, `key`, `wait`, `screenshot`. Text uses Unicode input, so Hindi, Telugu, Tamil and other languages work in any app. Keys and hotkeys use the Windows key names, for example `enter`, `ctrl+s`, `ctrl+a`, `alt+tab`.
- Mouse moves are smooth (fast start, slow stop) and land on the exact pixel. When JARVIS brings an app window to the front, it draws a thin cyan frame around that window and keeps it there while it works in that app. The frame does not take focus and lets clicks pass through.

Large tasks are fast because one call carries up to 160 steps. For example: open Notepad, wait, type a long text, press `ctrl+s`, press `enter`, then take a screenshot. JARVIS sends the screenshot back to Gemini in the same turn, checks the result and fixes it when needed. When a step fails, the error names the bad step and reports how many steps already ran.

### Find controls by name

`find_ui` uses Windows UI Automation through `agent/ui_find.ps1` (PowerShell). It finds controls by name in the active window, in a window title you name, or on the whole desktop. It returns each match with its type, center point x/y, size, enabled state, automation id, window title and a `ref` id. Best match comes first: exact name, on screen, enabled.

JARVIS starts `ui_find.ps1` in serve mode when the agent starts. This one PowerShell helper answers all later searches, so a search takes about 1 second instead of starting PowerShell again (about 4 to 10 seconds on a slow start). The helper stops when the agent stops. If the helper is not ready, the agent uses the old one-shot mode.

`virtual_cursor` steps use this search directly:

- `click_text {text: "Save", controlType: "button"}` finds the control and uses its own Windows action (`InvokePattern`) when it has one. This does not move the mouse. If the control has no Invoke action (for example a list item or a text area), JARVIS clicks its center with the mouse. A `controlType` such as `link`, `tab`, `menuitem` or `checkbox` narrows the search. `index` picks a later match.
- `double_click_text {text, controlType}` finds the control and double-clicks its center.
- `type_in {text: "File name", value: "notes.txt"}` finds a text field by name and sets its value with UI Automation (`ValuePattern`). JARVIS then reads the value back to check it. If the value does not match, or `replace: false`, JARVIS focuses the field and types with the keyboard, then checks again. Leave `text` empty to use the first edit field.

### Fast and safe actions

- **Direct actions:** `click_text` uses the control's own action before the mouse. `type_in` uses `SetValue` before the keyboard.
- **Long text:** text longer than 80 characters is pasted with `ctrl+v` through the clipboard. JARVIS puts the old clipboard text back after the paste. Short text uses Unicode keys.
- **Window first:** before a click or typing, JARVIS brings the target window to the front. Use `restore_window {window}` to bring back a minimized window, or `focus_window` / `activate_window` (same action). Leave `window` empty for the active window.
- **Wait:** `wait_for {text?, controlType?, window?, gone?: false, timeout?: ms}` waits until a control or window appears. Set `gone: true` to wait until it closes. Default timeout is 8000 ms (max 30000 ms). Simple command: `wait for button Save`, `wait for window Notepad`.
- **Offscreen controls:** if a matching control is off screen, JARVIS scrolls it into view (`ScrollItemPattern`) before the click. If it still fails, the error says the control is off screen.
- **Refs:** every `find_ui` match has a `ref` id such as `e12`. Use it in `click_ref {ref}`, `invoke_ref {ref}`, `double_click_ref {ref}` and `type_in_ref {ref, value, replace?}` to act on the same control without a new search. Refs stay valid while the helper runs (last 400 matches).
- **Check and retry:** a search with no match runs again up to three times, for about 1.9 s in total, while the page or window finishes loading. After each click or key press JARVIS waits 0.12 s before the next step runs. `type_in` reads the field value back and retries once if the text did not stick.
- **Administrator windows:** Windows does not let a normal process control an administrator window. JARVIS detects this and returns a clear error: restart JARVIS as administrator. The tray menu has **Restart as administrator** (hidden as gray text when JARVIS already runs as administrator).

If no match exists, the step fails and says which control was not found. JARVIS then checks the screen or tries another name. Simple commands also skip the network: `find button Save`, `click Save`, `click the Save button`.

Simple English commands use the local parser and skip the network: `look at my screen`, `move mouse to 800 400`, `click at 800 400`, `double click at 800 400`, `right click at 800 400`, `drag from 100 100 to 500 500`, `scroll down 3`, `press ctrl+s`, `type hello`. A chain with `then` or `and` joins into one ordered cursor batch.

A screenshot for JARVIS to look at is saved in `JARVIS Workspace/screenshots` as a smaller JPEG. When Pillow is not installed, JARVIS saves a half-size PNG instead. `take_screenshot` still saves a full PNG.

## Web pages and quizzes

- JARVIS uses only the browser window for websites: clicks by control name (`click_text`) and typing (`type_in`). Do not send direct HTTP requests to a site's servers.
- For each question, JARVIS clicks the answer option, takes a screenshot to check it is selected, then clicks `NEXT` or `SUBMIT`. If the page does not change after a click, it looks at the screen and clicks again.
- When a control is not found yet, JARVIS searches again for about 2 seconds. A short pause after each click gives the page time to update before the next step.

## Speed

- Clear PC commands skip the network. Open app, open folder, open website, time, system status, volume, media, screenshot, lock, remember, search files, list folder, write file and run Python are handled by the local command parser in about 0.2-0.5 s. AI models are used for anything else and for normal conversation.
- Nemotron runs with thinking off (`chat_template_kwargs.enable_thinking: false`), so direct replies and tool calls start at once. If a model rejects the setting, JARVIS drops it and retries at once.
- Nemotron requests share a one-minute window of 40 requests (the free NVIDIA key limit). JARVIS queues requests that arrive while the window is full, and waits for the time NVIDIA asks for when HTTP 429 occurs. Change the window size with `JARVIS_NEMOTRON_RPM` and turn thinking on with `JARVIS_NEMOTRON_THINKING=on`.
- Gemini runs with low thinking (`thinkingLevel: "low"`), a small reply limit, and short recent history, so replies start faster. Change it with `"thinkingLevel": "minimal"` or `"off"` in `agent/data/agent.config.json`, or set `JARVIS_THINKING_LEVEL`. If a model rejects the setting, JARVIS drops it and retries at once.
- Chat history stays in memory after the first read, and JARVIS writes it as compact JSON. Each message does not parse the history file again.
- Each request logs its time in `agent/data/agent.log`, for example `[message] 320ms tools=get_current_time text=what time is it`.
- Voice helpers check for new phrases and replies every 40 ms or less. The speaker stops within about 30 ms of a stop request.
- Background voice and the local agent both accept several instructions at the same time. Two messages sent together run in parallel.

## Start it

1. Install Node.js 20 or newer and Python 3 (from https://www.python.org/downloads/).
2. Get a free NVIDIA Nemotron API key (main model):
   1. Open https://build.nvidia.com in your browser.
   2. Sign in, or create a free NVIDIA account.
   3. Open a Nemotron model, for example `nvidia/nemotron-3.5-lightning-30b-a3b`.
   4. Click **Generate API Key** and copy the key.
3. Optional fallback: get a free Gemini API key at https://aistudio.google.com/apikey (sign in, click **Create API key**, copy the key). JARVIS uses Gemini only when Nemotron fails. Without a Gemini key, JARVIS uses Nemotron alone.
4. In the `jarvis` folder run `node agent/set-key.mjs --provider nemotron`. Paste the key at the hidden prompt. The script checks it with NVIDIA and saves it as `NVIDIA_API_KEY` in `jarvis/.env`. For the optional Gemini key run `node agent/set-key.mjs`; it checks the key with Google and saves it as `GEMINI_API_KEY`. You can also edit `jarvis/.env` by hand.
5. Double-click `JARVIS.cmd` in the `jarvis` folder, or run `Start-JARVIS.ps1` in PowerShell. JARVIS starts in the system tray and no console window opens.
6. Press `Ctrl+Alt+J` in any app to open the console at `http://127.0.0.1:8765/`. It shows `AI: nvidia/nemotron-3.5-lightning-30b-a3b` and `Runtime: Python 3.x`.

Data stays local in `jarvis/agent/data/` (history, memory, and a random pairing token in `agent.config.json`).

## System tray and global hotkey

The tray app is `agent/tray.py` (Python 3, standard library only; Pillow is optional for the icon). It starts the local agent hidden when the agent is not already running.

- **Left-click** the tray icon, or press **`Ctrl+Alt+J`** in any app, to open or focus the JARVIS console. If no console window exists, it opens a new Edge app window.
- Press **`Ctrl+Alt+V`** in any app to turn voice command on or off. JARVIS starts **background voice command** with Windows speech recognition (`agent/voice_bg.ps1`, called by Python 3), with the console open or closed. It works offline and needs no browser voice service. No browser window opens. You can give the next task without opening JARVIS. Voice command stays on for later instructions until you press `Ctrl+Alt+V` again. JARVIS pauses listening while it answers, so it does not hear its own voice. If the console browser voice is on (from the mic button), the hotkey turns it off.
- Press **`Ctrl+Alt+P`** in any app to pause the running task. JARVIS stops after the current step, also inside a long `virtual_cursor` batch, and answers `Stopped. Say continue to go on.` The stop is saved in history, so `continue` resumes the same task from the steps already done.
- Background voice command needs a microphone, an installed Windows speech recognizer (English is on most PCs), and microphone access for desktop apps in Windows Settings. If it cannot start, JARVIS opens the console and uses browser voice command instead.
- **Right-click** the tray icon for the menu:
  - `Open JARVIS` — same as the open hotkey.
  - `Voice command on/off` — same as the voice hotkey.
  - `Stop current task` — same as the pause hotkey. Stops the running task between steps.
  - Agent status line — online or offline, model, `+ fallback <model>` when a Gemini key is saved, and Python version.
  - `Change NVIDIA (Nemotron) API key...` — opens a small window to paste, check and save the main NVIDIA Nemotron key.
  - `Change Gemini API key...` — the same window for the optional Gemini fallback key.
  - `Start with Windows` — starts JARVIS at sign-in. This writes the value `JARVIS` to `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`.
  - `Restart agent` — stops and starts the local agent.
  - `Quit JARVIS` — removes the tray icon and stops the agent that the tray started.
- Starting `JARVIS.cmd` or the tray again only opens the console of the running tray app.
- To change a hotkey, edit `hotkey`, `voiceHotkey` or `stopHotkey` in `agent/data/tray.config.json` (for example `ctrl+shift+j`), or set `JARVIS_HOTKEY`, `JARVIS_VOICE_HOTKEY` or `JARVIS_STOP_HOTKEY`, then restart JARVIS from the tray.
- Logs: `agent/data/tray.log` and `agent/data/agent.log`.
- Autostart from the command line:
  ```sh
  pythonw agent/tray.py --enable-autostart
  pythonw agent/tray.py --disable-autostart
  pythonw agent/tray.py --autostart-status
  ```
- If another app already uses the hotkey, JARVIS logs the conflict in `tray.log`; the tray icon and menu still work.

## Several tasks at once

- Ask for two or more tasks in one message. Gemini calls all needed tools in the same turn and JARVIS runs them at the same time. Example: `open notepad and check system status` or `take a screenshot then open my downloads folder`.
- In local command mode (no API key) and on the fast path, join commands with `and`, `then`, `and then`, `after that`, `;` or a new line. Example: `what time is it then check system status` or `open notepad and check system status`. All parts run at the same time.

## Background voice command

- Background voice command uses Windows speech recognition through PowerShell `System.Speech` (`agent/voice_bg.ps1`) and Python 3 in `agent/tray.py`. It needs no browser and no extra Python packages.
- Turn it on with `Ctrl+Alt+V` in any app, with the console open or closed. If the console is not open, it opens no window. Start with the wake word (for example "Jarvis, what time is it?"). JARVIS runs the task at once, speaks the reply, and listens again automatically. Voice command stays on until you press `Ctrl+Alt+V` again.
- Queue: JARVIS keeps the microphone live while it works. Speak the next instruction at any time (start with the wake word). It waits in a queue of up to 5 commands and runs after the current task. The log shows `Background voice queued: ... (waiting: N)`.
- Interrupt: while JARVIS speaks a reply, start a new instruction with the wake word. The reply stops at once and the new instruction runs. The log shows `Background voice: new instruction interrupted the reply`.
- The Windows recognizer on most PCs is English (`en-US`). For Hindi, Telugu, Tamil and other voice input languages, open the console and use the mic button with the language list.
- Test the speech setup from a terminal: `powershell -NoProfile -ExecutionPolicy Bypass -File agent/voice_bg.ps1 check`. It prints the recognizer, checks the default microphone, and lists the speech voices.
- Wake word: by default background voice acts only when you start the phrase with "Jarvis" or "Jervis" (for example "Jarvis, what time is it?"). "Hey Jarvis" also works. A short beep plays when the wake word is heard. Other room speech is ignored and logged as `Background voice ignored (no wake word)`. If you say only "Jarvis", JARVIS waits 8 seconds for your next phrase and accepts it without the wake word. Change the words with `"wakeWords": ["jarvis", "jervis"]` in `agent/data/tray.config.json`, or set `"wakeWords": ""` to turn the wake word off. Set `"wakeSound": false` to turn off the beep. The setting applies to background voice only; console voice command does not need it.
- Language: `"voiceLanguage"` in `agent/data/tray.config.json` picks the Windows speech recognizer for background voice, for example `"en-US"` or `"hi-IN"`. Leave it empty for the first English recognizer. Run `powershell -NoProfile -ExecutionPolicy Bypass -File agent/voice_bg.ps1 check -Language hi-IN` to see if that language is installed. Windows installs English by default; other languages need a Windows speech language pack.
- Fast start: the tray starts the speech helpers when it starts and keeps the listener paused until you press `Ctrl+Alt+V`. The log shows `Background voice helper prewarmed in ...s`, and `Background voice ready in ...s` when you turn voice on. Set `"prewarm": false` in `agent/data/tray.config.json` to turn this off. A failed start is tried one more time before JARVIS opens the console.
- Spoken confirmation: for a destructive action (run a Python 3 script, write a file, lock the PC), background voice asks first: "This action needs your spoken confirmation: ... Say yes to run it, or no to cancel." JARVIS runs the action only after you say yes. The question expires after 2 minutes. Console messages do not ask.
- Stop speaking: while JARVIS speaks a reply, press `Ctrl+Alt+V` once to stop the speech only. Voice command stays on and listens again. Press `Ctrl+Alt+V` again to turn voice command off.
- Slow tasks: the microphone is paused only while the speaker plays a reply. If a task runs longer than 150 seconds, JARVIS keeps listening, extends the limit, and speaks the reply when the task ends.
- Crash safety: the tray puts the listener and speaker PowerShell processes in a Windows Job Object. Windows stops both processes when the tray exits or crashes. Each helper also checks the tray process ID and exits if the tray is gone. The tray stops background voice if either helper exits. The microphone pause has a time limit: if the speaker does not finish, the tray clears the pause and stops background voice. The tray also deletes old voice files at start.
- The tray icon changes color and tooltip with the voice state: idle, starting, listening (cyan), working (purple), speaking. Voice state shows in the tray tooltip.
- The tray restarts the agent by itself when the agent stays offline. The log shows `Agent offline; restarting automatically`.
- Logs: `agent/data/tray.log` shows `Background voice command ON`, heard phrases, replies, and `Background voice command OFF`.
- Tests: run `py -3 jarvis/agent/test/test_tray.py` for the tray voice logic, and `node --test agent/test/policy.test.mjs agent/test/server.test.mjs` in the `jarvis` folder for the agent.

## Voice command

- Press `Ctrl+Alt+V` in any app to turn on background voice command. JARVIS listens in the tray, runs your task, speaks the reply, then listens again for the next instruction. No console window must stay open. The task history is saved, so you can open the console later with `Ctrl+Alt+J` to read it.
- Press `Ctrl+Alt+V` again to stop background voice command. The tray tooltip shows `Voice on` while it is active.
- In the console, click the mic button to turn on browser voice command. It stays on: after each reply, JARVIS listens again for the next command. The mic button glows cyan while voice command is on.
- Click the mic button again to stop browser voice command.
- Pick the voice input language in the header list (English, हिन्दी, తెలుగు, தமிழ், and more) before you start voice command.
- If the browser blocks the microphone, allow the microphone for the console page, then click the mic again.

## Languages

- Type or speak in any language. The console has a voice input language list (English, हिन्दी, తెలుగు, தமிழ், ಕನ್ನಡ, മലയാളം, मराठी, বাংলা, ગુજરાતી, اردو). Replies are spoken in the same script when a matching Windows voice is installed.
- In Gemini mode, JARVIS replies in the language and script of your message. You can mix languages in one sentence.
- In local command mode (no API key), common commands work in English, Hindi, Telugu, Tamil, Kannada, Malayalam, Marathi, Bengali, Gujarati, Punjabi and Urdu, for example open app, open folder, time, system status, lock, volume, mute, media, screenshot and remember. The reply uses the script of your message.

## Connect from the web app

The Automation page checks `http://127.0.0.1:8765/api/health` and links to the console. If your web app runs on another origin, add it to `allowedOrigins` in `jarvis/agent/agent.config.json`. Cross-origin calls also need the token from that file in the `x-jarvis-token` header.

## Quiz extension (Chrome)

JARVIS includes the Chrome extension **Concept Check Auto Solver** in `quiz-ext/`. It reads RateEd concept check questions, asks ChatGPT for the answers in a tab, selects the answers, submits, clicks `RETRY` on a low score and goes to the next topic.

1. In the JARVIS console, type `install the quiz extension` (or call the `install_quiz_extension` tool). JARVIS copies `quiz-ext/` to `JARVIS Workspace\quiz-ext` and opens that folder in File Explorer. You can also use the `quiz-ext` folder inside the JARVIS package.
2. Open `chrome://extensions` in Google Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `quiz-ext` folder.
5. Open the quiz page and press F5. Sign in to ChatGPT in Chrome first (chatgpt.com).
6. Click the extension icon and click **Start**. The status box shows `v9 start`.

Popup settings: `ChatGPT tab chupinchu (foreground)` shows the ChatGPT tab (turn it off for background mode). `Tirigi vachaka fullscreen cheyyi` sets the quiz tab to fullscreen again after it returns. For fullscreen the extension uses the `debugger` permission, so Chrome can show a short "started debugging" bar. To debug, click the extension icon, click **Copy report (debug)** and paste it in chat.

## Publish it (share with other PCs)

Run this in the `jarvis` folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File Setup-JARVIS.ps1
```

The script builds these things in `publish\`:

- `JARVIS-Setup.exe` — one setup program to download and double-click. It unpacks the files to `%LOCALAPPDATA%\Programs\JARVIS` and starts the installer. Old files are replaced; `.env` and `agent\data` stay.
- `JARVIS-Setup.cmd` — the same one-file setup as a script.
- `JARVIS-Setup.zip` — the same package as a zip file.
- `Uninstall.exe` — removes JARVIS from a PC. It stops JARVIS, removes the autostart setting and the Desktop shortcut, and deletes `%LOCALAPPDATA%\Programs\JARVIS` (program files, `.env` and agent data). Files in `JARVIS Workspace` stay.
- `JARVIS\` — the package folder.

The package holds only the files JARVIS needs at run time: no logs, history, memory, pairing token or Gemini API key. Add `-OutDir <folder>` to write the package to another folder. Add `-NoSingle` to skip `JARVIS-Setup.cmd`.

The `.exe` is not signed. On a PC with Smart App Control turned on, Windows may block it. Use `JARVIS-Setup.cmd` on that PC instead. `Setup-JARVIS.ps1` compiles the launcher `installer\JarvisSetupExe.cs` with the Windows `csc.exe` and puts `JARVIS-Setup.zip` inside it as a resource. `JARVIS-Setup.exe` and `JARVIS-Setup.cmd` do the same unpack and start the same installer.

`JARVIS-Setup.cmd` is a script, not an `.exe`, so Windows Smart App Control does not block it. It holds `JARVIS-Setup.zip` as base64 text and unpacks it with PowerShell. The template is `installer\JarvisSetup.cmd.template` and the unpacker script is `installer\JarvisSetup.ps1`. A `.cmd` file downloaded from the internet can show a Windows security warning; click **Run** to continue.

On the new PC:

1. Double-click `JARVIS-Setup.exe` (or `JARVIS-Setup.cmd` if Windows blocks the `.exe`). To use the zip instead, unzip it and double-click `Install-JARVIS.cmd`.
2. The installer checks Node.js 20 or newer and Python 3, then asks the user to paste their own NVIDIA Nemotron API key (main model). The installer checks the key with NVIDIA and saves it in `.env` on that PC. Then it offers a Gemini API key as the fallback and checks it with Google. A bad key is rejected and the installer asks again. Type `skip` to use local command mode only. If an old JARVIS is running from the same folder, the installer stops it, so the new files take effect. Then it asks for autostart, makes a Desktop shortcut and starts JARVIS in the tray.
3. The installer also runs without prompts: `powershell -NoProfile -ExecutionPolicy Bypass -File Install-JARVIS.ps1 -GeminiKey <key> -NvidiaKey <nvidia-key> -NoAutostart -NoShortcut -NoStart -NoPause`.

## Test it

```sh
cd jarvis
node --test agent/test/policy.test.mjs
node --test agent/test/server.test.mjs
node agent/test/live-windows.mjs   # with the agent running: opens Notepad and Documents, takes a screenshot, writes a file
```

## Limits

- The agent needs a normal Windows desktop session. It does not run as a service.
- The virtual cursor moves your real mouse and sends real keys to the window in focus. Do not touch the mouse or keyboard while JARVIS types a long text. The policy blocks known destructive Python commands, but it does not check what is typed into another app.
- The Python 3 tool runs with your user rights at once, with no approval prompt. Gemini chooses the script from your message, so a wrong request can change files in your user folders. The policy blocks known destructive commands, but it is not a full sandbox.
- Closing the console window does not stop JARVIS: press `Ctrl+Alt+J`, click the tray icon, or use `Open JARVIS` in the tray menu to open it again. Use `Quit JARVIS` in the tray menu to stop the agent and the tray.
- The open hotkey only opens the console. The console window remains the place to type or speak to JARVIS. The voice hotkey needs an open console window; it opens one when needed.
