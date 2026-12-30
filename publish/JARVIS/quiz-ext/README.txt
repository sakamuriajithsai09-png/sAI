Concept Check Auto Solver v3.0 (content script v9)

This Chrome extension is part of JARVIS. It reads RateEd concept check
questions, asks ChatGPT for the answers in a tab, selects the answers,
submits, retries on a low score and goes to the next topic.

INSTALL (in JARVIS)
1. Open the JARVIS console (Ctrl+Alt+J) and type: install the quiz extension
   JARVIS copies this folder to JARVIS Workspace\quiz-ext and opens it.
   You can also use the quiz-ext folder in the JARVIS package directly.
2. Open chrome://extensions in Google Chrome.
3. Turn on Developer mode (top right).
4. Click Load unpacked and pick the quiz-ext folder.
5. Open the quiz page and press F5.
6. Click the extension icon and click Start. The status box shows "v9 start".
7. Sign in to ChatGPT in Chrome first (chatgpt.com).

FLOW (for each question set)
1. Reads all questions on the RateEd page.
2. Opens a ChatGPT tab (visible), pastes the prompt, sends it, gets the answer JSON.
3. Closes the ChatGPT tab, returns to the RateEd tab, sets it fullscreen again.
4. Clicks the correct options and submits. On fail it clicks RETRY, on pass it goes to the next topic.

POPUP SETTINGS
- ChatGPT tab chupinchu (foreground): show the ChatGPT tab. Turn off for the old background mode.
- Tirigi vachaka fullscreen cheyyi: set fullscreen again after returning. Turn off to skip it.

NOTE: the extension uses the "debugger" permission for fullscreen. Chrome can
show a "started debugging" bar for a second. This is normal.

DEBUG: click the extension icon, then "Copy report (debug)", and paste it in chat.
