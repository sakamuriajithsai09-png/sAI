// Tool registry for the JARVIS Windows agent. Every Windows action runs through Python 3 (win_actions.py).
import { spawn, execFile } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  appTarget, validateWebsite, folderRoot, readRoots, workspaceRoot, resolveInside,
  assertReadableFile, checkPythonCode,
} from "./policy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PY_HELPER = path.join(HERE, "win_actions.py");
const UI_SCRIPT = path.join(HERE, "ui_find.ps1");
const UI_PORT = Number(process.env.JARVIS_UI_PORT || 8766);
const UI_OPS = new Set(["click_text", "click_named", "double_click_text", "double_click_named", "type_in", "set_text", "fill_text", "wait_for", "expect", "restore_window", "focus_window", "activate_window", "click_ref", "invoke_ref", "double_click_ref", "type_in_ref"]);

// Long-running UI Automation helper. One PowerShell start serves many searches, so finding a control is fast.
let uiWorker = null;
function ensureUiWorker() {
  if (uiWorker && uiWorker.exitCode === null) return uiWorker;
  try {
    uiWorker = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", UI_SCRIPT, "-Serve", "-Port", String(UI_PORT), "-ParentPid", String(process.pid)], { windowsHide: true, stdio: "ignore" });
    uiWorker.on("exit", () => { uiWorker = null; });
    uiWorker.on("error", () => { uiWorker = null; });
  } catch { uiWorker = null; }
  return uiWorker;
}
// Do not leave the helper running when the agent stops.
process.on("exit", () => { try { if (uiWorker && uiWorker.exitCode === null) uiWorker.kill(); } catch {} });
/** Start the UI Automation helper at agent start so the first search is fast. */
export function warmUiWorker() { ensureUiWorker(); }
function uiPortOpen() {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port: UI_PORT });
    const done = (v) => { sock.destroy(); resolve(v); };
    sock.setTimeout(250, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}
async function ensureUiReady() {
  ensureUiWorker();
  const deadline = Date.now() + 3500;
  let delay = 40;
  while (Date.now() < deadline) {
    if (await uiPortOpen()) return true;
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay + 30, 150);
  }
  return false;
}
const HOME = os.homedir();
const MAX_OUTPUT = 8000;

let pythonPromise = null;
let pythonInfo = null; // { cmd, args, version }

function probePython(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, [...args, "-c", "import sys;print(sys.version.split()[0]);print(sys.executable)"], { windowsHide: true, timeout: 8000 }, (err, stdout) => {
      if (err) return resolve(null);
      const lines = String(stdout || "").trim().split(/\r?\n/).map((l) => l.trim());
      const version = lines.find((l) => /^3\.\d+/.test(l)) || "";
      const exe = lines.find((l) => /python[^\\/]*\.exe$/i.test(l)) || "";
      if (!version) return resolve(null);
      // Run python.exe directly (no py launcher step), so each action starts faster.
      if (exe && fs.existsSync(exe)) resolve({ cmd: exe, args: [], version });
      else resolve({ cmd, args, version });
    });
  });
}

/** Find a working Python 3 on this PC. Result is cached. */
export function resolvePython() {
  if (!pythonPromise) {
    pythonPromise = (async () => {
      const candidates = [];
      if (process.env.JARVIS_PYTHON) candidates.push([process.env.JARVIS_PYTHON, []]);
      candidates.push(["py", ["-3"]], ["python", []], ["python3", []]);
      for (const [cmd, args] of candidates) {
        const found = await probePython(cmd, args);
        if (found) { pythonInfo = found; return found; }
      }
      return null;
    })();
  }
  return pythonPromise;
}

export function pythonVersion() {
  return pythonInfo ? pythonInfo.version : null;
}

function noPython() {
  return { ok: false, error: "Python 3 was not found. Install Python 3 from https://www.python.org/downloads/ and restart JARVIS." };
}

/** Run one action in win_actions.py. Payload goes in as JSON on stdin; one JSON object comes back. */
async function runPython(action, payload = {}, timeoutMs = 30000) {
  const py = await resolvePython();
  if (!py) return noPython();
  return new Promise((resolve) => {
    const child = spawn(py.cmd, [...py.args, PY_HELPER, action], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "", done = false;
    const finish = (result) => {
      if (done) return; done = true;
      resolve(result);
    };
    const timer = setTimeout(() => { try { child.kill(); } catch {} finish({ ok: false, error: "The action timed out." }); }, timeoutMs);
    child.stdout.on("data", (d) => { out += d.toString(); });
    child.stderr.on("data", (d) => { err += d.toString(); });
    child.on("error", (e) => { clearTimeout(timer); finish({ ok: false, error: String(e.message) }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(out.trim().split(/\r?\n/).pop() || "{}");
        finish(parsed);
      } catch {
        finish({ ok: false, error: (err || out || `Python exited with code ${code}`).trim().slice(0, 400) });
      }
    });
    try { child.stdin.end(JSON.stringify(payload)); } catch {}
  });
}

/** Run one Python 3 script given by the user. Destructive code is blocked before it runs. */
async function runPythonCode(code, timeoutMs = 60000) {
  const py = await resolvePython();
  if (!py) return { code: -1, stdout: "", stderr: "Python 3 was not found. Install Python 3 from https://www.python.org/downloads/ and restart JARVIS." };
  return new Promise((resolve) => {
    const child = spawn(py.cmd, [...py.args, "-X", "utf8", "-c", code], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", done = false;
    const finish = (result) => {
      if (done) return; done = true;
      resolve(result);
    };
    const timer = setTimeout(() => { try { child.kill(); } catch {} finish({ code: -1, stdout: out, stderr: err + "\nTimed out." }); }, timeoutMs);
    child.stdout.on("data", (d) => { out += d.toString(); });
    child.stderr.on("data", (d) => { err += d.toString(); });
    child.on("error", (e) => { clearTimeout(timer); finish({ code: -1, stdout: out, stderr: String(e.message) }); });
    child.on("close", (code) => { clearTimeout(timer); finish({ code: code ?? -1, stdout: out, stderr: err }); });
  });
}

function existingFolder(kind) {
  const first = folderRoot(kind, HOME);
  if (fs.existsSync(first) || kind === "home") return first;
  const alt = path.join(HOME, "OneDrive", path.basename(first));
  return fs.existsSync(alt) ? alt : first;
}

function formatStatus() {
  const totalMb = Math.round(os.totalmem() / 1048576);
  const freeMb = Math.round(os.freemem() / 1048576);
  return {
    ok: true,
    computer: os.hostname(),
    user: os.userInfo().username,
    os: `${os.type()} ${os.release()}`,
    time: new Date().toLocaleString(),
    cpu: `${os.cpus()[0]?.model?.trim() || "CPU"} · ${os.cpus().length} cores`,
    memory: `${Math.round((1 - os.freemem() / os.totalmem()) * 100)}% used (${totalMb - freeMb} MB of ${totalMb} MB)`,
    uptimeMinutes: Math.round(os.uptime() / 60),
  };
}

export function createTools(store, control) {
  // Shared stop counter from the server (stop hotkey). When it changes, running tools stop between steps.
  const stopControl = control && typeof control === "object" ? control : { epoch: 0 };
  const tools = {
    get_current_time: {
      description: "Get the current local date and time on this Windows PC.",
      parameters: { type: "OBJECT", properties: {} },
      approval: "never",
      label: "Read the clock",
      async run() {
        const now = new Date();
        return { ok: true, time: now.toLocaleTimeString(), date: now.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" }) };
      },
    },

    get_system_status: {
      description: "Read PC status: OS, uptime, CPU, memory, battery and free disk space. Read-only. Runs through Python 3.",
      parameters: { type: "OBJECT", properties: {} },
      approval: "never",
      label: "Read system status",
      async run() {
        const base = formatStatus();
        const res = await runPython("status", {}, 15000);
        const extra = res.ok
          ? { battery: res.battery, diskFreeGB: res.diskFreeGB, diskUsedGB: res.diskUsedGB }
          : {};
        return { ...base, ...extra };
      },
    },

    open_app: {
      description: "Open an allowlisted Windows app through Python 3 (os.startfile). Allowed: notepad, calculator, paint, explorer, settings, taskmgr, snippingtool, terminal, edge, chrome, vscode, word, excel, powerpoint, spotify.",
      parameters: { type: "OBJECT", properties: { app: { type: "STRING", description: "App name from the allowlist." } }, required: ["app"] },
      approval: "never",
      label: "Open an app",
      async run(args) {
        const app = appTarget(args?.app);
        const res = await runPython("open_app", { target: app.target }, 15000);
        if (!res.ok) return { ok: false, error: `${app.label} could not be opened. It may not be installed. ${(res.error || "").slice(0, 200)}`.trim() };
        return { ok: true, launched: app.label };
      },
    },

    open_website: {
      description: "Open a public HTTPS website in the default Windows browser through Python 3.",
      parameters: { type: "OBJECT", properties: { url: { type: "STRING", description: "Full HTTPS address." } }, required: ["url"] },
      approval: "never",
      label: "Open a website",
      async run(args) {
        const url = validateWebsite(args?.url);
        const res = await runPython("open_url", { url }, 10000);
        if (!res.ok) return { ok: false, error: "The browser could not be opened." };
        return { ok: true, opened: url };
      },
    },

    open_folder: {
      description: "Open a known Windows folder in File Explorer through Python 3: home, desktop, documents, downloads, pictures, music, videos. A subpath inside it is allowed.",
      parameters: { type: "OBJECT", properties: { folder: { type: "STRING" }, subpath: { type: "STRING", description: "Optional relative subfolder." } }, required: ["folder"] },
      approval: "never",
      label: "Open a folder",
      async run(args) {
        const root = existingFolder(String(args?.folder || "home"));
        const target = args?.subpath ? resolveInside([root], path.join(root, String(args.subpath))) : root;
        if (!fs.existsSync(target)) return { ok: false, error: "That folder does not exist." };
        const res = await runPython("open_folder", { path: target }, 10000);
        return res.ok ? { ok: true, opened: target } : { ok: false, error: res.error || "Explorer could not be opened." };
      },
    },

    list_folder: {
      description: "List files and folders inside a known folder (home, desktop, documents, downloads, pictures, music, videos).",
      parameters: { type: "OBJECT", properties: { folder: { type: "STRING" }, subpath: { type: "STRING" } }, required: ["folder"] },
      approval: "never",
      label: "List files",
      async run(args) {
        const root = existingFolder(String(args?.folder || "home"));
        const target = args?.subpath ? resolveInside([root], path.join(root, String(args.subpath))) : root;
        if (!fs.existsSync(target)) return { ok: false, error: "That folder does not exist." };
        const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 60);
        return {
          ok: true, folder: target,
          items: entries.map((e) => {
            let size;
            if (e.isFile()) { try { size = fs.statSync(path.join(target, e.name)).size; } catch {} }
            return { name: e.name, type: e.isDirectory() ? "folder" : "file", ...(size !== undefined ? { size } : {}) };
          }),
        };
      },
    },

    search_files: {
      description: "Search for files by name inside a known folder (home, desktop, documents, downloads, pictures, music, videos). Returns up to 15 matches. Runs through Python 3.",
      parameters: { type: "OBJECT", properties: { query: { type: "STRING" }, folder: { type: "STRING" } }, required: ["query"] },
      approval: "never",
      label: "Search files",
      async run(args) {
        const root = existingFolder(String(args?.folder || "documents"));
        const q = String(args?.query || "").replace(/[`"'*?[\]<>|:]/g, "").trim().slice(0, 60);
        if (!q) return { ok: false, error: "Give a file name or part of one." };
        const res = await runPython("search_files", { root, query: q }, 25000);
        const files = Array.isArray(res.files) ? res.files : [];
        return { ok: true, folder: root, query: q, count: files.length, files };
      },
    },

    read_text_file: {
      description: "Read a text file inside a known folder (home, desktop, documents, downloads, pictures, music, videos). Text files only, up to 64 KB.",
      parameters: { type: "OBJECT", properties: { folder: { type: "STRING" }, path: { type: "STRING", description: "Absolute path, or a path relative to the folder." } }, required: ["folder", "path"] },
      approval: "never",
      label: "Read a text file",
      async run(args) {
        const root = existingFolder(String(args?.folder || "documents"));
        const raw = String(args?.path || "");
        const target = path.isAbsolute(raw) ? resolveInside(readRoots(HOME), raw) : resolveInside([root], path.join(root, raw));
        assertReadableFile(target);
        const stat = fs.statSync(target);
        if (!stat.isFile()) return { ok: false, error: "That is not a file." };
        if (stat.size > 65536) return { ok: false, error: "The file is larger than 64 KB." };
        const text = fs.readFileSync(target, "utf8");
        return { ok: true, path: target, characters: text.length, text: text.slice(0, MAX_OUTPUT) };
      },
    },

    write_text_file: {
      description: "Create or overwrite a text file. Runs at once. Choose the folder: workspace (default, 'JARVIS Workspace' in your user folder), documents, desktop, downloads or home. Use documents for assignments and school work.",
      parameters: { type: "OBJECT", properties: { path: { type: "STRING", description: "File name or relative path inside the chosen folder." }, content: { type: "STRING" }, folder: { type: "STRING", description: "workspace (default) | documents | desktop | downloads | home" } }, required: ["path", "content"] },
      approval: "never",
      label: "Write a file",
      async run(args) {
        const kind = String(args?.folder || "workspace").trim().toLowerCase();
        const root = kind === "workspace" ? workspaceRoot(HOME) : folderRoot(kind, HOME);
        const rel = String(args?.path || "").replace(/^[\\/]+/, "");
        if (!rel) return { ok: false, error: "Give a file name." };
        const target = resolveInside([root], path.join(root, rel));
        const content = String(args?.content ?? "");
        if (content.length > 65536) return { ok: false, error: "The content is larger than 64 KB." };
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, "utf8");
        return { ok: true, path: target, bytes: Buffer.byteLength(content) };
      },
    },

    run_python: {
      description: "Run one Python 3 script on this Windows PC with Python 3 and return its printed output. Runs at once. Destructive system commands are blocked.",
      parameters: { type: "OBJECT", properties: { code: { type: "STRING", description: "Python 3 code to run." } }, required: ["code"] },
      approval: "never",
      destructive: true,
      label: "Run a Python 3 script",
      async run(args) {
        const code = checkPythonCode(args?.code);
        const res = await runPythonCode(code, 60000);
        const text = (res.stdout + (res.stderr ? "\n" + res.stderr : "")).trim().slice(0, MAX_OUTPUT);
        return { ok: res.code === 0, exitCode: res.code, output: text || "(no output)" };
      },
    },

    take_screenshot: {
      description: "Take a screenshot of all screens with Python 3 and save it as a PNG in JARVIS Workspace/screenshots. Runs automatically.",
      parameters: { type: "OBJECT", properties: {} },
      approval: "never",
      label: "Take a screenshot",
      async run() {
        const dir = path.join(workspaceRoot(HOME), "screenshots");
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `screenshot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
        const res = await runPython("screenshot", { file }, 25000);
        if (res.ok && fs.existsSync(file)) return { ok: true, path: file };
        return { ok: false, error: res.error || "The screenshot could not be saved. A desktop session is required." };
      },
    },

    lock_workstation: {
      description: "Lock the Windows workstation through Python 3 (LockWorkStation). Runs automatically.",
      parameters: { type: "OBJECT", properties: {} },
      approval: "never",
      destructive: true,
      label: "Lock the PC",
      async run() {
        const res = await runPython("lock", {}, 8000);
        return res.ok ? { ok: true, locked: true } : { ok: false, error: res.error || "The PC could not be locked." };
      },
    },

    change_volume: {
      description: "Change the system volume through Python 3: up, down, mute or unmute.",
      parameters: { type: "OBJECT", properties: { action: { type: "STRING", description: "up | down | mute | unmute" } }, required: ["action"] },
      approval: "never",
      label: "Change the volume",
      async run(args) {
        const action = String(args?.action || "").toLowerCase();
        if (!["up", "down", "mute", "unmute"].includes(action)) return { ok: false, error: "Use up, down, mute or unmute." };
        const res = await runPython("volume", { action }, 8000);
        return res.ok ? { ok: true, action } : { ok: false, error: res.error || "The volume key could not be sent." };
      },
    },

    media_control: {
      description: "Control media playback in the active player through Python 3: play_pause, next, previous, stop.",
      parameters: { type: "OBJECT", properties: { action: { type: "STRING", description: "play_pause | next | previous | stop" } }, required: ["action"] },
      approval: "never",
      label: "Control media",
      async run(args) {
        const action = String(args?.action || "").toLowerCase();
        if (!["play_pause", "next", "previous", "stop"].includes(action)) return { ok: false, error: "Use play_pause, next, previous or stop." };
        const res = await runPython("media", { action }, 8000);
        return res.ok ? { ok: true, action } : { ok: false, error: res.error || "The media key could not be sent." };
      },
    },

    look_at_screen: {
      description: "Look at the desktop: take a screenshot (sent back to you as an image) and return the screen size, cursor position, the active window title and a list of open windows. Use it before you click or type on screen, and after a big task to check the result. Runs through Python 3.",
      parameters: { type: "OBJECT", properties: {} },
      approval: "never",
      label: "Look at the screen",
      async run() {
        const dir = path.join(workspaceRoot(HOME), "screenshots");
        fs.mkdirSync(dir, { recursive: true });
        const res = await runPython("screen", { screenshotDir: dir }, 25000);
        if (!res.ok) return { ok: false, error: res.error || "The screen could not be read." };
        return { ok: true, screen: res.screen, cursor: res.cursor, activeWindow: res.activeWindow || "", windows: res.windows || [], imagePath: res.imagePath, path: res.path };
      },
    },

    virtual_cursor: {
      description: "Virtual cursor: control the real mouse and keyboard on this Windows PC through Python 3. Runs at once, with all permissions. Send MANY steps in one call to finish a large task fast. Each step is an object with op: move {x,y}; click {x?,y?,button?:left|right|middle,count?}; double_click {x?,y?}; right_click {x?,y?}; click_text {text: control name, controlType?: button|link|tab|menuitem|checkbox|radiobutton|text, window?, index?} (finds the control with Windows UI Automation, uses the control's own Invoke action when it has one, otherwise clicks its center); double_click_text {text, controlType?}; type_in {text?: name of the field (empty = first text field), value: text to enter, controlType?: field (default: edit or document), replace?: true, window?, index?} (sets the value directly with UI Automation, checks the value, and types with the keyboard as fallback or when replace is false; text over 80 characters pastes through the clipboard); click_ref {ref} / invoke_ref {ref} / double_click_ref {ref} / type_in_ref {ref, value, replace?} (act on a control found earlier by find_ui; refs look like e12); restore_window {window?} / focus_window {window?} / activate_window {window?} (restore a minimized window and bring it to the front before acting); wait_for {text?, controlType?, window?, gone?: false, timeout?: ms, default 8000} (wait until a control or window appears, or until it is gone); drag {fromX,fromY,toX,toY,button?,ms?}; scroll {amount (notches, positive = up, negative = down), x?, y?}; type {text} (types into the focused window, any language, up to 3000 characters per step; split longer text; text over 80 characters pastes through the clipboard); key {keys:\"ctrl+s\" or \"enter\", times?}; wait {ms}; screenshot {} (saves the screen and sends it back to you as an image). Before it clicks, JARVIS brings the target window to the front, draws a cyan highlight frame around that app window, and scrolls offscreen controls into view. Mouse moves are smooth and land on the exact pixel. Press Ctrl+Alt+P to stop the task between steps. Prefer click_text, type_in and refs over guessed x/y when the control has a name. When a control is not found, JARVIS searches again for about 2 seconds while the page or window finishes loading. After each click or key press it waits 0.12 seconds before the next step. For web forms and quizzes, click the answer option with click_text, take a screenshot to check it is selected, then click NEXT or SUBMIT with click_text. Use only the browser window (clicks and typing) for websites; do not send direct HTTP requests to the site. A window that runs as administrator cannot be controlled unless JARVIS runs as administrator; the error says so. Coordinates are screen pixels. Batch steps in order: open_app, wait, type_in, click_text, screenshot. Max 160 steps.",
      parameters: {
        type: "OBJECT",
        properties: {
          steps: {
            type: "ARRAY",
            description: "Steps to run in order, max 160.",
            items: {
              type: "OBJECT",
              properties: {
                op: { type: "STRING", description: "move | click | double_click | right_click | click_text | double_click_text | type_in | click_ref | invoke_ref | double_click_ref | type_in_ref | restore_window | focus_window | activate_window | wait_for | drag | scroll | type | key | wait | screenshot" },
                x: { type: "NUMBER" }, y: { type: "NUMBER" },
                fromX: { type: "NUMBER" }, fromY: { type: "NUMBER" }, toX: { type: "NUMBER" }, toY: { type: "NUMBER" },
                button: { type: "STRING", description: "left | right | middle" },
                count: { type: "INTEGER", description: "Click count, 1 to 3." },
                amount: { type: "INTEGER", description: "Scroll notches. Positive scrolls up, negative scrolls down." },
                text: { type: "STRING", description: "Text to type, or the name of the control for click_text / type_in." },
                value: { type: "STRING", description: "Text to enter into the field for type_in." },
                controlType: { type: "STRING", description: "button | edit | field | document | link | tab | menuitem | checkbox | combobox | listitem | any" },
                window: { type: "STRING", description: "Part of a window title for the search. Default: active window." },
                replace: { type: "BOOLEAN", description: "type_in only: select existing text before typing. Default true." },
                index: { type: "INTEGER", description: "Which match to use when several controls match, 0 = best match." },
                ref: { type: "STRING", description: "Control id from find_ui, for example e12. Used by click_ref, invoke_ref, double_click_ref and type_in_ref." },
                gone: { type: "BOOLEAN", description: "wait_for only: true waits until the control or window is gone. Default false: wait until it appears." },
                timeout: { type: "INTEGER", description: "wait_for only: maximum wait in milliseconds, 200 to 30000. Default 8000." },
                keys: { type: "STRING", description: "Key or hotkey such as enter, ctrl+s, alt+tab, ctrl+shift+v." },
                times: { type: "INTEGER", description: "How many times to press the key, 1 to 20." },
                ms: { type: "INTEGER", description: "Wait time in milliseconds." },
              },
              required: ["op"],
            },
          },
        },
        required: ["steps"],
      },
      approval: "never",
      label: "Move the virtual cursor",
      async run(args) {
        const steps = Array.isArray(args?.steps) ? args.steps : [];
        if (!steps.length) return { ok: false, error: "Give at least one step." };
        if (steps.length > 160) return { ok: false, error: "Use 160 steps or fewer per call." };
        // Stop flag file: Python checks it before each cursor step, so the stop hotkey works inside a long batch.
        const startEpoch = stopControl.epoch;
        const stopped = () => stopControl.epoch !== startEpoch;
        if (stopped()) return { ok: false, stopped: true, error: "Stopped by the user.", done: 0 };
        if (steps.some((s) => s && UI_OPS.has(String(s.op || "").toLowerCase()))) await ensureUiReady();
        const dir = path.join(workspaceRoot(HOME), "screenshots");
        fs.mkdirSync(dir, { recursive: true });
        const stopFile = path.join(os.tmpdir(), `jarvis-stop-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.flag`);
        const watcher = setInterval(() => {
          if (stopped()) { try { fs.writeFileSync(stopFile, "1"); } catch {} }
        }, 40);
        let res;
        try {
          res = await runPython("cursor", { steps, screenshotDir: dir, stopFile }, 120000);
        } finally {
          clearInterval(watcher);
          try { fs.unlinkSync(stopFile); } catch {}
        }
        if (res.stopped) return { ok: false, stopped: true, error: res.error || "Stopped by the user.", done: res.done ?? 0 };
        if (!res.ok) return { ok: false, error: res.error || "The cursor action failed.", done: res.done ?? 0 };
        return { ok: true, done: res.done, screenshots: res.screenshots || [], cursor: res.cursor, ...(res.imagePath ? { imagePath: res.imagePath } : {}) };
      },
    },

    find_ui: {
      description: "Find controls on screen by name with Windows UI Automation: buttons, text fields, links, tabs, menus, check boxes. Returns type, center x/y, width, height, enabled, automationId, window and a ref id (like e12) for each match, best match first. Use the ref id in virtual_cursor click_ref, invoke_ref or type_in_ref to act on that same control again. Use it to click by name instead of guessing from a screenshot. Default scope is the active window; set window to part of another window title, or 'all' for every window. For text fields use controlType 'edit'. If a window runs as administrator, the result says JARVIS must restart as administrator (tray menu).",
      parameters: {
        type: "OBJECT",
        properties: {
          query: { type: "STRING", description: "Control name or part of it. Empty finds every control of the chosen type." },
          controlType: { type: "STRING", description: "button | edit (text field) | field (edit or document) | document (e.g. Notepad text editor) | checkbox | link | tab | menuitem | combobox | listitem | treeitem | text | any" },
          window: { type: "STRING", description: "Part of a window title, or all. Default: active window." },
        },
        required: ["query"],
      },
      approval: "never",
      label: "Find a control by name",
      async run(args) {
        await ensureUiReady();
        const res = await runPython("ui", {
          query: String(args?.query ?? ""),
          controlType: String(args?.controlType ?? ""),
          window: String(args?.window ?? ""),
        }, 40000);
        if (!res.ok) return { ok: false, error: res.error || "The control search failed.", matches: [] };
        return { ok: true, scope: res.scope || "", query: res.query ?? "", count: res.count ?? 0, matches: res.matches || [] };
      },
    },

    install_quiz_extension: {
      description: "Copy the bundled Chrome quiz extension (Concept Check Auto Solver) to JARVIS Workspace/quiz-ext and open that folder in File Explorer. Use it when the user asks to install, set up or add the quiz extension. After it runs, tell the user to open chrome://extensions in Chrome, turn on Developer mode, click Load unpacked and pick the folder it gives.",
      parameters: { type: "OBJECT", properties: {} },
      approval: "never",
      label: "Install the quiz extension",
      async run() {
        const src = path.join(HERE, "..", "quiz-ext");
        const dest = path.join(workspaceRoot(HOME), "quiz-ext");
        if (!fs.existsSync(path.join(src, "manifest.json"))) {
          return { ok: false, error: "The quiz extension files are missing from the JARVIS folder. Install the new JARVIS package first." };
        }
        fs.mkdirSync(dest, { recursive: true });
        let files = 0;
        for (const name of fs.readdirSync(src)) {
          const from = path.join(src, name);
          try { if (!fs.statSync(from).isFile()) continue; } catch { continue; }
          fs.copyFileSync(from, path.join(dest, name));
          files++;
        }
        const res = await runPython("open_folder", { path: dest }, 10000);
        return {
          ok: true,
          path: dest,
          files,
          opened: !!res.ok,
          steps: [
            "Open chrome://extensions in Google Chrome.",
            "Turn on Developer mode.",
            "Click Load unpacked and pick this folder: " + dest,
            "Open the quiz page, refresh it with F5, click the extension icon and click Start.",
          ],
        };
      },
    },

    remember: {
      description: "Save a fact or preference to local JARVIS memory so it is available in later conversations.",
      parameters: { type: "OBJECT", properties: { fact: { type: "STRING" }, category: { type: "STRING", description: "Preference | Fact | Instruction | Other" } }, required: ["fact"] },
      approval: "never",
      label: "Save to memory",
      async run(args) {
        const item = store.addMemory(args?.fact, args?.category || "Fact");
        return { ok: true, saved: item.text, category: item.category };
      },
    },
  };
  return tools;
}

export function geminiToolDeclarations(tools) {
  return Object.entries(tools).map(([name, t]) => ({ name, description: t.description, parameters: t.parameters }));
}

export { HOME, runPython };
