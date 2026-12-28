# JARVIS tray app for Windows (Python 3, standard library only; Pillow is optional for the icon).
# - System tray icon with a menu: open JARVIS, agent status, start with Windows, restart agent, quit.
# - Global hotkeys (default Ctrl+Alt+J) opens or focuses the JARVIS console from any app.
# - Second global hotkey (default Ctrl+Alt+V) turns voice command on or off from any app.
# - Third global hotkey (default Ctrl+Alt+P) stops the running task between steps. Say continue to go on.
#   When the console is not open, it uses background Windows speech recognition (voice_bg.ps1) and
#   stays on for the next instruction without opening the browser. Voice stays on until the hotkey is pressed again.
# - Starts the local agent (node agent/server.mjs) hidden when it is not running.
# Run with pythonw.exe so no console window is shown:  pythonw agent\tray.py
import ctypes
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import winreg
from ctypes import wintypes
from datetime import datetime
from pathlib import Path

AGENT_DIR = Path(__file__).resolve().parent
JARVIS_DIR = AGENT_DIR.parent
DATA_DIR = Path(os.environ.get("JARVIS_AGENT_DATA") or (AGENT_DIR / "data"))
LOG_FILE = DATA_DIR / "tray.log"
ICON_FILE = DATA_DIR / "jarvis.ico"
CONFIG_FILE = DATA_DIR / "tray.config.json"
AGENT_LOG = DATA_DIR / "agent.log"
VOICE_BG_SCRIPT = AGENT_DIR / "voice_bg.ps1"
KEY_DIALOG_SCRIPT = AGENT_DIR / "key_dialog.ps1"
VOICE_PAUSE_FILE = DATA_DIR / "voice.pause"
VOICE_READY_FILE = DATA_DIR / "voice.ready"
VOICE_SPEAK_FILE = DATA_DIR / "voice.speak"
VOICE_STOP_FILE = DATA_DIR / "voice.stop"
URL = "http://127.0.0.1:8765/"
HEALTH_URL = URL + "api/health"
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_NAME = "JARVIS"
TRAY_CLASS = "JarvisTrayWnd"
TRAY_TITLE = "JarvisTrayHidden"
MUTEX_NAME = "Local\\JARVIS_Tray"

# Window messages
WM_CLOSE = 0x0010
WM_HOTKEY = 0x0312
WM_LBUTTONUP = 0x0202
WM_LBUTTONDBLCLK = 0x0203
WM_RBUTTONUP = 0x0205
WM_APP = 0x8000
WM_TRAY = WM_APP + 1
WM_SHOW = WM_APP + 2
WM_HEALTH = WM_APP + 3

# Shell_NotifyIcon
NIM_ADD, NIM_MODIFY, NIM_DELETE = 0, 1, 2
NIF_MESSAGE, NIF_ICON, NIF_TIP, NIF_INFO = 0x01, 0x02, 0x04, 0x10
NIIF_INFO = 0x01

# Menu
MF_STRING, MF_CHECKED, MF_GRAYED, MF_SEPARATOR = 0x00, 0x08, 0x01, 0x800
TPM_RIGHTBUTTON, TPM_RETURNCMD = 0x0002, 0x0100
ID_OPEN, ID_AUTOSTART, ID_RESTART, ID_QUIT, ID_VOICE, ID_ADMIN, ID_STOP = 100, 101, 102, 103, 104, 105, 106
ID_KEY = 107
ID_NVIDIA_KEY = 108

SW_SHOW, SW_RESTORE = 5, 9
CREATE_NO_WINDOW = 0x08000000
ERROR_ALREADY_EXISTS = 183

LRESULT = ctypes.c_ssize_t
WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
shell32 = ctypes.WinDLL("shell32", use_last_error=True)

user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.DefWindowProcW.restype = LRESULT
user32.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID]
user32.CreateWindowExW.restype = wintypes.HWND
user32.RegisterClassExW.argtypes = [ctypes.c_void_p]
user32.RegisterClassExW.restype = wintypes.ATOM
user32.LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int, ctypes.c_int, wintypes.UINT]
user32.LoadImageW.restype = wintypes.HANDLE
user32.LoadIconW.argtypes = [wintypes.HINSTANCE, ctypes.c_void_p]
user32.LoadIconW.restype = wintypes.HANDLE
user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
user32.GetMessageW.restype = wintypes.BOOL
user32.TranslateMessage.argtypes = [ctypes.POINTER(wintypes.MSG)]
user32.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
user32.DispatchMessageW.restype = LRESULT
user32.PostQuitMessage.argtypes = [ctypes.c_int]
user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.PostMessageW.restype = wintypes.BOOL
user32.RegisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT]
user32.RegisterHotKey.restype = wintypes.BOOL
user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
user32.CreatePopupMenu.restype = wintypes.HMENU
user32.AppendMenuW.argtypes = [wintypes.HMENU, wintypes.UINT, ctypes.c_size_t, wintypes.LPCWSTR]
user32.AppendMenuW.restype = wintypes.BOOL
user32.SetMenuDefaultItem.argtypes = [wintypes.HMENU, wintypes.UINT, wintypes.UINT]
user32.TrackPopupMenu.argtypes = [wintypes.HMENU, wintypes.UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND, ctypes.c_void_p]
user32.TrackPopupMenu.restype = wintypes.UINT
user32.DestroyMenu.argtypes = [wintypes.HMENU]
user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.GetForegroundWindow.restype = wintypes.HWND
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetWindowThreadProcessId.restype = wintypes.DWORD
user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
user32.AttachThreadInput.restype = wintypes.BOOL
user32.keybd_event.argtypes = [wintypes.BYTE, wintypes.BYTE, wintypes.DWORD, ctypes.c_size_t]
user32.SwitchToThisWindow.argtypes = [wintypes.HWND, wintypes.BOOL]
user32.BringWindowToTop.argtypes = [wintypes.HWND]
user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
user32.IsIconic.argtypes = [wintypes.HWND]
user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
user32.FindWindowW.restype = wintypes.HWND
user32.RegisterWindowMessageW.argtypes = [wintypes.LPCWSTR]
user32.RegisterWindowMessageW.restype = wintypes.UINT
ENUMWINDOWS = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
user32.EnumWindows.argtypes = [ENUMWINDOWS, wintypes.LPARAM]
user32.EnumWindows.restype = wintypes.BOOL
shell32.Shell_NotifyIconW.argtypes = [wintypes.DWORD, ctypes.c_void_p]
shell32.Shell_NotifyIconW.restype = wintypes.BOOL
kernel32.GetCurrentThreadId.restype = wintypes.DWORD
kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
kernel32.GetModuleHandleW.restype = wintypes.HMODULE
kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR]
kernel32.CreateMutexW.restype = wintypes.HANDLE
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.CloseHandle.restype = wintypes.BOOL
kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
kernel32.CreateJobObjectW.restype = wintypes.HANDLE
kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
kernel32.SetInformationJobObject.restype = wintypes.BOOL
kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
kernel32.AssignProcessToJobObject.restype = wintypes.BOOL


class IO_COUNTERS(ctypes.Structure):
    _fields_ = [
        ("ReadOperationCount", ctypes.c_ulonglong), ("WriteOperationCount", ctypes.c_ulonglong),
        ("OtherOperationCount", ctypes.c_ulonglong), ("ReadTransferCount", ctypes.c_ulonglong),
        ("WriteTransferCount", ctypes.c_ulonglong), ("OtherTransferCount", ctypes.c_ulonglong),
    ]


class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", ctypes.c_longlong), ("PerJobUserTimeLimit", ctypes.c_longlong),
        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD),
    ]


class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION), ("IoInfo", IO_COUNTERS),
        ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
        ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t),
    ]


JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000
JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9
tray_job = None


def ensure_tray_job():
    # Windows job object: when the tray process exits or crashes, Windows closes the job
    # and stops every helper process in it. This keeps no stray PowerShell listener or speaker.
    global tray_job
    if tray_job:
        return tray_job
    try:
        job = kernel32.CreateJobObjectW(None, None)
        if not job:
            log(f"CreateJobObjectW failed: {ctypes.get_last_error()}")
            return None
        info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        ok = kernel32.SetInformationJobObject(job, JOB_OBJECT_EXTENDED_LIMIT_INFORMATION, ctypes.byref(info), ctypes.sizeof(info))
        if not ok:
            log(f"SetInformationJobObject failed: {ctypes.get_last_error()}")
            kernel32.CloseHandle(job)
            return None
        tray_job = job
        log("Tray job object created (voice helpers stop with the tray)")
        return tray_job
    except Exception as e:
        log(f"Tray job setup failed: {e!r}")
        return None


def add_proc_to_tray_job(proc):
    job = ensure_tray_job()
    if not job or proc is None:
        return False
    try:
        handle = getattr(proc, "_handle", None)
        if handle is None:
            return False
        ok = kernel32.AssignProcessToJobObject(job, ctypes.c_void_p(int(handle)))
        if not ok:
            log(f"Could not add pid {proc.pid} to tray job (error {ctypes.get_last_error()})")
        return bool(ok)
    except Exception as e:
        log(f"AssignProcessToJobObject failed: {e!r}")
        return False
kernel32.ReleaseMutex.argtypes = [wintypes.HANDLE]


class GUID(ctypes.Structure):
    _fields_ = [("Data1", wintypes.DWORD), ("Data2", wintypes.WORD), ("Data3", wintypes.WORD), ("Data4", ctypes.c_ubyte * 8)]


class NOTIFYICONDATAW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD), ("hWnd", wintypes.HWND), ("uID", wintypes.UINT),
        ("uFlags", wintypes.UINT), ("uCallbackMessage", wintypes.UINT), ("hIcon", wintypes.HICON),
        ("szTip", wintypes.WCHAR * 128), ("dwState", wintypes.DWORD), ("dwStateMask", wintypes.DWORD),
        ("szInfo", wintypes.WCHAR * 256), ("uVersion", wintypes.UINT),
        ("szInfoTitle", wintypes.WCHAR * 64), ("dwInfoFlags", wintypes.DWORD),
        ("guidItem", GUID), ("hBalloonIcon", wintypes.HICON),
    ]


class WNDCLASSEXW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.UINT), ("style", wintypes.UINT), ("lpfnWndProc", WNDPROC),
        ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int), ("hInstance", wintypes.HINSTANCE),
        ("hIcon", wintypes.HICON), ("hCursor", wintypes.HANDLE), ("hbrBackground", wintypes.HBRUSH),
        ("lpszMenuName", wintypes.LPCWSTR), ("lpszClassName", wintypes.LPCWSTR), ("hIconSm", wintypes.HICON),
    ]


# --- Logging -----------------------------------------------------------------
def log(text):
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        if LOG_FILE.exists() and LOG_FILE.stat().st_size > 64 * 1024:
            LOG_FILE.write_text("", encoding="utf-8")
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(f"{datetime.now():%Y-%m-%d %H:%M:%S} {text}\n")
    except Exception:
        pass


# --- Hotkey config -----------------------------------------------------------
VK_NAMES = {
    "space": 0x20, "enter": 0x0D, "tab": 0x09, "esc": 0x1B, "escape": 0x1B,
    "insert": 0x2D, "delete": 0x2E, "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22,
    "left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28,
}
for _i in range(1, 13):
    VK_NAMES[f"f{_i}"] = 0x6F + _i
for _ch in "abcdefghijklmnopqrstuvwxyz":
    VK_NAMES[_ch] = ord(_ch.upper())
for _d in "0123456789":
    VK_NAMES[_d] = ord(_d)


def load_hotkeys():
    hotkey, voice_hotkey, stop_hotkey = "ctrl+alt+j", "ctrl+alt+v", "ctrl+alt+p"
    try:
        if not CONFIG_FILE.exists():
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            CONFIG_FILE.write_text(json.dumps({"hotkey": hotkey, "voiceHotkey": voice_hotkey, "stopHotkey": stop_hotkey}, indent=2), encoding="utf-8")
        data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        hotkey = data.get("hotkey") or hotkey
        voice_hotkey = data.get("voiceHotkey") or voice_hotkey
        stop_hotkey = data.get("stopHotkey") or stop_hotkey
    except Exception:
        pass
    hotkey = os.environ.get("JARVIS_HOTKEY") or hotkey
    voice_hotkey = os.environ.get("JARVIS_VOICE_HOTKEY") or voice_hotkey
    stop_hotkey = os.environ.get("JARVIS_STOP_HOTKEY") or stop_hotkey
    return parse_hotkey(hotkey), parse_hotkey(voice_hotkey), parse_hotkey(stop_hotkey)


def parse_hotkey(raw):
    mods = 0
    vk = None
    labels = []
    for part in str(raw).lower().replace(" ", "").split("+"):
        if part in ("ctrl", "control"):
            mods |= 0x0002
            labels.append("Ctrl")
        elif part == "alt":
            mods |= 0x0001
            labels.append("Alt")
        elif part == "shift":
            mods |= 0x0004
            labels.append("Shift")
        elif part in ("win", "meta", "super"):
            mods |= 0x0008
            labels.append("Win")
        elif part in VK_NAMES:
            vk = VK_NAMES[part]
            labels.append(part.upper() if len(part) == 1 else part.capitalize())
    if vk is None:
        return 0x0002 | 0x0001, ord("J"), "Ctrl+Alt+J"
    return mods, vk, "+".join(labels)


# --- Autostart with Windows ---------------------------------------------------
def pythonw_path():
    exe = sys.executable
    cand = os.path.join(os.path.dirname(exe), "pythonw.exe")
    return cand if os.path.exists(cand) else exe


def is_admin():
    try:
        return bool(shell32.IsUserAnAdmin())
    except Exception:
        return False


def restart_as_admin():
    """Start a new JARVIS process with administrator rights, then close this copy."""
    try:
        shell32.ShellExecuteW.argtypes = [wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.LPCWSTR, ctypes.c_int]
        shell32.ShellExecuteW.restype = ctypes.c_void_p
        params = f'"{AGENT_DIR / "tray.py"}" --replace'
        rc = shell32.ShellExecuteW(None, "runas", pythonw_path(), params, str(AGENT_DIR), 1)
        if not rc or int(rc) <= 32:
            log(f"Restart as administrator failed: ShellExecuteW returned {rc}")
            return
        log("Started JARVIS as administrator; closing this copy")
        user32.PostMessageW(state["hwnd"], WM_CLOSE, 0, 0)
    except Exception as e:
        log(f"Restart as administrator failed: {e!r}")


def autostart_command():
    return f'"{pythonw_path()}" "{AGENT_DIR / "tray.py"}" --autostart'


def autostart_enabled():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_READ) as key:
            value, _ = winreg.QueryValueEx(key, RUN_NAME)
            return "tray.py" in str(value)
    except OSError:
        return False


def set_autostart(enable):
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
        if enable:
            winreg.SetValueEx(key, RUN_NAME, 0, winreg.REG_SZ, autostart_command())
        else:
            try:
                winreg.DeleteValue(key, RUN_NAME)
            except FileNotFoundError:
                pass
    log(f"Autostart {'enabled' if enable else 'disabled'}: {autostart_command() if enable else ''}")
    return autostart_enabled()


# --- Icon ---------------------------------------------------------------------
# Tray icon styles per voice state: (outer ring, inner ring, core start, core end, ring width)
ICON_STYLES = {
    "off": ((0, 217, 255), (160, 32, 240), (201, 244, 255), (80, 60, 255), 10),
    "starting": ((110, 140, 170), (90, 70, 150), (150, 170, 190), (70, 60, 120), 10),
    "listening": ((0, 240, 255), (0, 150, 255), (235, 255, 255), (0, 190, 255), 14),
    "thinking": ((200, 110, 255), (120, 50, 200), (235, 210, 255), (110, 60, 220), 12),
    "speaking": ((0, 217, 255), (210, 130, 255), (255, 255, 255), (120, 120, 255), 14),
}


def icon_path_for(variant):
    return ICON_FILE if variant == "off" else DATA_DIR / f"jarvis-{variant}.ico"


def ensure_icon(variant="off"):
    try:
        target = icon_path_for(variant)
        if target.exists() and target.stat().st_size > 0:
            return target
        from PIL import Image, ImageDraw, ImageFilter  # optional
        ring1, ring2, c1, c2, width = ICON_STYLES.get(variant, ICON_STYLES["off"])
        size = 256
        img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.ellipse((6, 6, 250, 250), fill=(8, 11, 30, 255))
        d.ellipse((28, 28, 228, 228), outline=ring1 + (255,), width=width)
        d.ellipse((60, 60, 196, 196), outline=ring2 + (255,), width=width)
        for i, r in enumerate(range(74, 0, -4)):
            t = i / 18.0
            col = (int(c1[0] * (1 - t) + c2[0] * t), int(c1[1] * (1 - t) + c2[1] * t), int(c1[2] * (1 - t) + c2[2] * t), 255)
            d.ellipse((128 - r, 128 - r, 128 + r, 128 + r), fill=col)
        img = img.filter(ImageFilter.GaussianBlur(0.5))
        img.save(target, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
        return target
    except Exception as e:
        log(f"Icon generation skipped: {e!r}")
        return ICON_FILE if ICON_FILE.exists() else None


# --- Agent process -------------------------------------------------------------
state = {"online": False, "health": {}, "hwnd": None, "hotkey_ok": False, "hotkey_label": "Ctrl+Alt+J", "voice_hotkey_ok": False, "voice_hotkey_label": "Ctrl+Alt+V", "stop_hotkey_ok": False, "stop_hotkey_label": "Ctrl+Alt+P", "bg_voice": False, "voice_state": "off", "icon_variant": None, "icon_handles": {}}
agent_proc = None
agent_lock = threading.Lock()


def check_health():
    try:
        with urllib.request.urlopen(HEALTH_URL, timeout=1.5) as r:
            data = json.loads(r.read().decode("utf-8"))
        return data if data.get("ok") else None
    except Exception:
        return None


def find_node():
    node = shutil.which("node")
    if node:
        return node
    for p in (r"C:\Program Files\nodejs\node.exe", r"C:\Program Files (x86)\nodejs\node.exe"):
        if os.path.exists(p):
            return p
    return None


def start_agent(wait=10.0):
    global agent_proc
    if check_health():
        return True
    if stop_event.is_set():
        return False
    with agent_lock:
        if stop_event.is_set():
            return False
        if agent_proc is None or agent_proc.poll() is not None:
            node = find_node()
            if not node:
                log("Cannot start agent: node.exe not found.")
                return False
            try:
                DATA_DIR.mkdir(parents=True, exist_ok=True)
                out = open(AGENT_LOG, "ab")
                agent_proc = subprocess.Popen(
                    [node, os.path.join(str(JARVIS_DIR), "agent", "server.mjs")], cwd=str(JARVIS_DIR),
                    stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                    creationflags=CREATE_NO_WINDOW,
                )
                log(f"Started agent (pid {agent_proc.pid}) with {node}")
            except Exception as e:
                log(f"Agent start failed: {e!r}")
                return False
    deadline = time.time() + wait
    while time.time() < deadline:
        if check_health():
            return True
        time.sleep(0.3)
    return bool(check_health())


def stop_agent():
    global agent_proc
    with agent_lock:
        if agent_proc is not None and agent_proc.poll() is None:
            try:
                agent_proc.terminate()
                agent_proc.wait(timeout=4)
            except Exception:
                try:
                    agent_proc.kill()
                except Exception:
                    pass
            log("Stopped agent")
        agent_proc = None


def restart_agent():
    log("Restarting agent")
    stop_agent()
    start_agent()
    health = check_health()
    state["online"] = bool(health)
    if health:
        state["health"] = health
    if state["hwnd"]:
        user32.PostMessageW(state["hwnd"], WM_HEALTH, 0, 0)


def change_api_key(provider="gemini"):
    """Open a small window to paste a new Gemini or NVIDIA Nemotron API key, then restart the agent to use it."""
    if not KEY_DIALOG_SCRIPT.exists():
        log("Key dialog script is missing")
        return
    ps = find_powershell()
    if not ps:
        log("Key dialog: PowerShell was not found")
        return
    label = "NVIDIA Nemotron" if provider == "nemotron" else "Gemini"
    try:
        env = dict(os.environ)
        env["JARVIS_NODE"] = find_node() or ""
        log(f"Opening {label} API key dialog")
        rc = subprocess.run(
            [ps, "-STA", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(KEY_DIALOG_SCRIPT), "-Provider", provider],
            cwd=str(JARVIS_DIR), env=env, stdin=subprocess.DEVNULL, timeout=300,
            creationflags=CREATE_NO_WINDOW,
        ).returncode
    except Exception as e:
        log(f"Key dialog failed: {e!r}")
        return
    if rc == 0:
        log(f"{label} API key saved from the tray; restarting the agent")
        restart_agent()
        notify("JARVIS", f"New {label} API key saved. JARVIS restarted with it.")


def notify(title, text):
    try:
        nid = make_nid(0)
        nid.uFlags = NIF_INFO
        nid.szInfoTitle = title[:63]
        nid.szInfo = text[:255]
        nid.dwInfoFlags = NIIF_INFO
        shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(nid))
    except Exception as e:
        log(f"notify error: {e!r}")


# --- Console window -------------------------------------------------------------
def find_console_window():
    found = []

    def cb(hwnd, lparam):
        try:
            if hwnd == state["hwnd"]:
                return True
            n = user32.GetWindowTextLengthW(hwnd)
            if n <= 0:
                return True
            buf = ctypes.create_unicode_buffer(n + 1)
            user32.GetWindowTextW(hwnd, buf, n + 1)
            t = buf.value.lower()
            if "windows agent console" in t or ("j.a.r.v.i.s" in t and "console" in t):
                found.append(hwnd)
                return False
        except Exception:
            pass
        return True

    user32.EnumWindows(ENUMWINDOWS(cb), 0)
    return found[0] if found else None


def focus_window(hwnd):
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, SW_RESTORE)
    else:
        user32.ShowWindow(hwnd, SW_SHOW)
    if user32.GetForegroundWindow() == hwnd:
        return True
    # Windows blocks a background app from changing the foreground window.
    # Attach to the current foreground thread first, then use the Alt-key unlock as a fallback.
    our_tid = kernel32.GetCurrentThreadId()
    fg = user32.GetForegroundWindow()
    fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    attached = False
    if fg_tid and fg_tid != our_tid:
        attached = bool(user32.AttachThreadInput(our_tid, fg_tid, True))
    user32.BringWindowToTop(hwnd)
    user32.SetForegroundWindow(hwnd)
    if attached:
        user32.AttachThreadInput(our_tid, fg_tid, False)
    ok = user32.GetForegroundWindow() == hwnd
    if not ok:
        user32.keybd_event(0x12, 0, 0, 0)  # Alt down
        user32.keybd_event(0x12, 0, 2, 0)  # Alt up
        user32.SetForegroundWindow(hwnd)
        ok = user32.GetForegroundWindow() == hwnd
    if not ok:
        user32.SwitchToThisWindow(hwnd, True)
        ok = user32.GetForegroundWindow() == hwnd
    log("Console focused" if ok else "Console window found but could not be focused")
    return ok


def find_edge():
    edge = shutil.which("msedge")
    if edge:
        return edge
    for p in (
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe"),
    ):
        if os.path.exists(p):
            return p
    return None


def launch_console():
    edge = find_edge()
    try:
        if edge:
            subprocess.Popen([edge, f"--app={URL}"], creationflags=CREATE_NO_WINDOW)
            log("Launched console app window")
        else:
            os.startfile(URL)
            log("Opened console in the default browser")
    except Exception as e:
        log(f"Console launch failed: {e!r}")


def show_console():
    try:
        if not check_health():
            start_agent()
        hwnd = find_console_window()
        if hwnd:
            focus_window(hwnd)
            return
        launch_console()
        for _ in range(40):
            time.sleep(0.25)
            hwnd = find_console_window()
            if hwnd:
                time.sleep(0.35)
                focus_window(hwnd)
                return
        log("Console window did not appear")
    except Exception as e:
        log(f"show_console error: {e!r}")


def read_token():
    try:
        return json.loads((DATA_DIR / "agent.config.json").read_text(encoding="utf-8")).get("token") or ""
    except Exception:
        return ""


def post_voice_toggle():
    req = urllib.request.Request(URL + "api/voice/toggle", data=b"{}", method="POST",
        headers={"Content-Type": "application/json", "x-jarvis-token": read_token()},
    )
    with urllib.request.urlopen(req, timeout=3) as r:
        return json.loads(r.read().decode("utf-8"))


def get_voice_state():
    try:
        req = urllib.request.Request(URL + "api/voice", headers={"x-jarvis-token": read_token()})
        with urllib.request.urlopen(req, timeout=3) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception:
        return {}


def post_message(text):
    req = urllib.request.Request(URL + "api/message", data=json.dumps({"text": text, "source": "voice-bg"}).encode("utf-8"), method="POST",
        headers={"Content-Type": "application/json", "x-jarvis-token": read_token()},
    )
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read().decode("utf-8"))


def post_stop():
    req = urllib.request.Request(URL + "api/stop", data=b"{}", method="POST",
        headers={"Content-Type": "application/json", "x-jarvis-token": read_token()},
    )
    with urllib.request.urlopen(req, timeout=5) as r:
        return json.loads(r.read().decode("utf-8"))


def stop_current_task():
    # Pause hotkey: stop the running task between steps. Say continue to go on.
    try:
        if not check_health():
            log("Stop hotkey: agent is offline")
            return
        post_stop()
        log("Stop hotkey: asked the agent to stop the current task")
    except Exception as e:
        log(f"Stop hotkey failed: {e!r}")


# --- Background voice command (no browser window) ------------------------------
bg_lock = threading.Lock()
bg_on = False
bg_busy = False
bg_phase = ""
bg_pause_deadline = 0.0
listen_proc = None
speak_proc = None
bg_prewarmed = False
prewarm_done = threading.Event()
prewarm_done.set()
# Wake word lists for background voice. Empty list = off (act on every phrase).
wake_word_lists = []
wake_armed_until = 0.0
wake_sound_enabled = True
WAKE_FILLERS = ("hey", "ok", "okay", "hi", "yo")
WAKE_FOLLOWUP_SECONDS = 8.0
# Commands heard while JARVIS works wait here, so several instructions can be given in a row.
bg_queue = []
bg_speaking = False
bg_wake = threading.Event()
MAX_BG_QUEUE = 5


def normalize_words(text):
    import re
    return re.findall(r"[a-z0-9']+", str(text or "").lower())


def read_config():
    try:
        if CONFIG_FILE.exists():
            return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def load_wake_words():
    # Config key "wakeWords" (a list or "a, b") or "wakeWord" (one word).
    # Default is "jarvis" and "jervis" (a common speech recognition spelling). Set to "" to turn it off.
    data = read_config()
    raw = None
    if "wakeWords" in data:
        raw = data.get("wakeWords")
    elif "wakeWord" in data:
        raw = data.get("wakeWord")
    if raw is None:
        raw = ["jarvis", "jervis"]
    if isinstance(raw, str):
        raw = raw.split(",")
    lists = []
    for item in raw or []:
        tokens = normalize_words(item)
        if tokens and tokens not in lists:
            lists.append(tokens)
    env = os.environ.get("JARVIS_WAKE_WORD")
    if env is not None:
        tokens = normalize_words(env)
        lists = [tokens] if tokens else []
    return lists


def load_voice_language():
    lang = str(read_config().get("voiceLanguage") or "").strip()
    env = os.environ.get("JARVIS_VOICE_LANGUAGE")
    if env is not None:
        lang = env.strip()
    return lang


def load_prewarm():
    val = read_config().get("prewarm", True)
    env = os.environ.get("JARVIS_VOICE_PREWARM")
    if env is not None:
        return env.strip().lower() not in ("0", "false", "off", "no")
    return bool(val)


def load_wake_sound():
    return bool(read_config().get("wakeSound", True))


def split_wake_phrase(text):
    # Returns (accepted, command, used_wake).
    # When wake words are set, only phrases that start with one are accepted.
    # "hey jarvis what time is it" -> (True, "what time is it", True)
    # "jarvis" alone -> (True, "", True) and the next phrase is accepted without the wake word for a short time.
    global wake_armed_until
    raw = str(text or "").strip()
    if not wake_word_lists:
        return True, raw, False
    words = normalize_words(raw)
    if not words:
        return False, "", False
    now = time.time()
    if wake_armed_until and now <= wake_armed_until:
        wake_armed_until = 0.0
        return True, raw, False
    wake_armed_until = 0.0
    for wake in wake_word_lists:
        n = len(wake)
        for i in range(0, min(2, len(words) - n) + 1):
            if i > 0 and words[i - 1] not in WAKE_FILLERS:
                break
            window = [w.replace("'s", "") for w in words[i:i + n]]
            if window == wake:
                rest = words[i + n:]
                if not rest:
                    wake_armed_until = now + WAKE_FOLLOWUP_SECONDS
                    return True, "", True
                return True, " ".join(rest), True
    return False, "", False


def wake_beep():
    if not wake_sound_enabled:
        return

    def _beep():
        try:
            import winsound
            winsound.Beep(1100, 90)
        except Exception:
            pass

    threading.Thread(target=_beep, daemon=True).start()


def find_powershell():
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if ps:
        return ps
    p = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    return p if os.path.exists(p) else None


def clear_voice_ipc():
    paths = [VOICE_PAUSE_FILE, VOICE_READY_FILE, VOICE_SPEAK_FILE, VOICE_STOP_FILE]
    try:
        paths.extend(DATA_DIR.glob("voice.heard*"))
    except Exception:
        pass
    for p in paths:
        try:
            if p.exists():
                p.unlink()
        except Exception:
            pass


def read_heard_phrases():
    # Each heard phrase is its own file, so a phrase cannot be lost while the tray reads.
    phrases = []
    try:
        files = sorted(DATA_DIR.glob("voice.heard.*.txt"))
    except Exception:
        files = []
    for f in files:
        try:
            text = f.read_text(encoding="utf-8", errors="replace").strip()
        except Exception:
            text = ""
        try:
            f.unlink()
        except Exception:
            pass
        if text:
            phrases.append(text)
    return phrases


def set_voice_pause(paused):
    try:
        if paused:
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            VOICE_PAUSE_FILE.write_text("1", encoding="utf-8")
        elif VOICE_PAUSE_FILE.exists():
            VOICE_PAUSE_FILE.unlink()
    except Exception:
        pass


def clean_for_speech(text):
    import re
    clean = re.sub(r"```[\s\S]*?```", " ", str(text or ""))
    clean = re.sub(r"[*_`#>•-]", " ", clean)
    clean = re.sub(r"\s+", " ", clean).strip()
    return clean[:600]


def spawn_listen_process(ps):
    args = [ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(VOICE_BG_SCRIPT), "listen",
            "-PauseFile", str(VOICE_PAUSE_FILE), "-ReadyFile", str(VOICE_READY_FILE),
            "-HeardDir", str(DATA_DIR), "-ParentPid", str(os.getpid())]
    lang = load_voice_language()
    if lang:
        args += ["-Language", lang]
    proc = subprocess.Popen(
        args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=CREATE_NO_WINDOW,
    )
    add_proc_to_tray_job(proc)
    return proc


def spawn_speak_process(ps):
    proc = subprocess.Popen(
        [ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(VOICE_BG_SCRIPT), "speak",
         "-PauseFile", str(VOICE_PAUSE_FILE), "-SpeakFile", str(VOICE_SPEAK_FILE),
         "-StopFile", str(VOICE_STOP_FILE), "-ParentPid", str(os.getpid())],
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=CREATE_NO_WINDOW,
    )
    add_proc_to_tray_job(proc)
    return proc


def bg_handle_phrase(text):
    global bg_speaking, wake_armed_until
    text = str(text or "").strip()
    if not bg_on or not text:
        return
    accepted, command, used_wake = split_wake_phrase(text)
    if not accepted:
        log(f"Background voice ignored (no wake word): {text[:80]}")
        return
    if used_wake:
        wake_beep()
    if not command:
        log("Background voice wake word heard; waiting for the command")
        return
    if bg_speaking:
        # Interrupt: a new instruction stops the current reply at once, then runs next.
        try:
            VOICE_STOP_FILE.write_text("1", encoding="utf-8")
        except Exception:
            pass
        try:
            if VOICE_PAUSE_FILE.exists():
                VOICE_PAUSE_FILE.unlink()
        except Exception:
            pass
        bg_speaking = False
        log("Background voice: new instruction interrupted the reply")
    if len(bg_queue) >= MAX_BG_QUEUE:
        log(f"Background voice queue is full; ignored: {command[:60]}")
        return
    bg_queue.append(command)
    log(f"Background voice queued: {command[:140]} (waiting: {len(bg_queue)})")
    bg_wake.set()


def bg_run_command(text):
    global bg_busy, bg_pause_deadline, bg_phase, bg_speaking, wake_armed_until
    bg_busy = True
    bg_phase = "thinking"
    set_voice_state("thinking")
    # The microphone stays live while JARVIS works, so the next instruction can be queued at once.
    bg_pause_deadline = time.time() + 150.0
    log(f"Background voice heard: {text[:140]}")
    try:
        data = post_message(text)
        reply = clean_for_speech(data.get("text"))
        log(f"Background voice reply: {reply[:140]}")
        if not bg_on:
            return
        if reply and speak_proc is not None and speak_proc.poll() is None:
            try:
                if VOICE_STOP_FILE.exists():
                    VOICE_STOP_FILE.unlink()
            except Exception:
                pass
            # Atomic write so the speaker never reads a half-written reply.
            tmp = DATA_DIR / "voice.speak.tmp"
            tmp.write_text(reply, encoding="utf-8")
            os.replace(str(tmp), str(VOICE_SPEAK_FILE))
            bg_phase = "speaking"
            bg_speaking = True
            set_voice_state("speaking")
            set_voice_pause(True)
            bg_pause_deadline = time.time() + max(25.0, len(reply) / 8.0 + 20.0)
            # The speaker clears the pause file when the reply ends or is stopped.
            while bg_on and bg_speaking and VOICE_PAUSE_FILE.exists() and time.time() < bg_pause_deadline:
                time.sleep(0.04)
            if bg_speaking:
                if VOICE_PAUSE_FILE.exists():
                    log("Background voice: speaker timed out; microphone resumed")
                    set_voice_pause(False)
                if VOICE_STOP_FILE.exists():
                    log("Background voice speech stopped")
            bg_speaking = False
        finish_bg_command()
    except Exception as e:
        log(f"Background voice command failed: {e!r}")
        finish_bg_command()


def bg_worker_loop():
    # Runs queued instructions one at a time, in the order they were heard.
    global bg_busy
    while bg_on:
        if not bg_queue:
            bg_wake.wait(0.2)
            bg_wake.clear()
            continue
        text = bg_queue.pop(0)
        if not text or not bg_on:
            continue
        try:
            bg_run_command(text)
        except Exception as e:
            log(f"Background voice worker error: {e!r}")
            finish_bg_command()
    bg_busy = False


def finish_bg_command():
    global bg_busy, bg_pause_deadline, bg_phase, bg_speaking
    bg_busy = False
    bg_phase = ""
    bg_speaking = False
    bg_pause_deadline = 0.0
    set_voice_pause(False)
    if bg_on:
        set_voice_state("listening")


def bg_poll_loop():
    global bg_busy, bg_pause_deadline, bg_phase, bg_speaking
    while bg_on:
        try:
            # If a helper process died, turn background voice off cleanly and clear the pause.
            if listen_proc is None or listen_proc.poll() is not None:
                log("Background voice listener stopped unexpectedly; turning background voice off")
                stop_background_voice()
                start_prewarm_async()
                return
            if speak_proc is None or speak_proc.poll() is not None:
                log("Background voice speaker stopped unexpectedly; turning background voice off")
                stop_background_voice()
                start_prewarm_async()
                return
            for phrase in read_heard_phrases():
                if phrase:
                    bg_handle_phrase(phrase)
            # A pause file means speech is playing. A pause without speech is stale; remove it.
            if not bg_speaking and VOICE_PAUSE_FILE.exists():
                set_voice_pause(False)
            # Watchdog: never leave the microphone paused and keep voice on for a slow task.
            now = time.time()
            if bg_phase == "thinking" and bg_pause_deadline and now > bg_pause_deadline:
                log("Background voice: task is still running; waiting and listening")
                bg_pause_deadline = now + 150.0
            if bg_speaking and bg_pause_deadline and now > bg_pause_deadline:
                set_voice_pause(False)
                bg_speaking = False
                log("Background voice: speaker timed out; microphone resumed")
            if not bg_on:
                return
        except Exception as e:
            log(f"Background voice poll error: {e!r}")
        time.sleep(0.04)


def start_background_voice():
    global bg_on, bg_busy, bg_pause_deadline, bg_phase, wake_word_lists, wake_armed_until, wake_sound_enabled, bg_prewarmed, bg_speaking
    with bg_lock:
        if bg_on:
            return True
        t0 = time.time()
        set_voice_state("starting")
        ps = find_powershell()
        if not ps or not VOICE_BG_SCRIPT.exists():
            log("Background voice: PowerShell or voice_bg.ps1 not found")
            set_voice_state("off")
            return False
        wake_word_lists = load_wake_words()
        wake_sound_enabled = load_wake_sound()
        wake_armed_until = 0.0
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        bg_busy = False
        bg_phase = ""
        bg_pause_deadline = 0.0
        try:
            # Wait for a prewarm that is still starting, so the hotkey answers at once.
            if not prewarm_done.is_set():
                prewarm_done.wait(timeout=42.0)
            ready_now = helpers_alive() and VOICE_READY_FILE.exists()
            if not ready_now:
                kill_voice_helpers()
                if not spawn_voice_helpers(ps, 40.0, attempts=2):
                    lang = load_voice_language()
                    log("Background voice: microphone or recognizer did not start" + (f" (language {lang})" if lang else ""))
                    bg_prewarmed = False
                    stop_background_voice()
                    return False
            bg_prewarmed = False
            set_voice_pause(False)  # unpause a prewarmed listener
        except Exception as e:
            log(f"Background voice start failed: {e!r}")
            stop_background_voice()
            return False
        bg_on = True
        state["bg_voice"] = True
        bg_phase = ""
        bg_queue.clear()
        bg_speaking = False
        bg_wake.clear()
        threading.Thread(target=bg_poll_loop, daemon=True).start()
        threading.Thread(target=bg_worker_loop, daemon=True).start()
        log("Background voice language: " + (load_voice_language() or "default (first English recognizer)"))
        log("Background voice wake word: " + (" | ".join(" ".join(w) for w in wake_word_lists) if wake_word_lists else "off"))
        log(f"Background voice ready in {time.time() - t0:.1f}s")
        log("Background voice command ON (no console needed); press the voice hotkey again to stop")
        set_voice_state("listening")
    return True


def kill_voice_helpers():
    global listen_proc, speak_proc
    for proc in (speak_proc, listen_proc):
        if proc is None:
            continue
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except Exception:
                    proc.kill()
        except Exception:
            pass
    listen_proc = None
    speak_proc = None


def helpers_alive():
    return (listen_proc is not None and listen_proc.poll() is None and
            speak_proc is not None and speak_proc.poll() is None)


def spawn_voice_helpers(ps, ready_wait, attempts=2):
    # Start the listener and the speaker, then wait for the listener ready file.
    # Retries so a slow PowerShell start does not fall back to the console.
    global listen_proc, speak_proc
    last_error = ""
    for attempt in range(1, attempts + 1):
        clear_voice_ipc()
        set_voice_pause(True)
        try:
            listen_proc = spawn_listen_process(ps)
            speak_proc = spawn_speak_process(ps)
        except Exception as e:
            last_error = repr(e)
            listen_proc = None
            speak_proc = None
            continue
        deadline = time.time() + ready_wait
        ready = False
        while time.time() < deadline and not stop_event.is_set():
            if VOICE_READY_FILE.exists():
                ready = True
                break
            if listen_proc.poll() is not None:
                last_error = f"listener exit code {listen_proc.poll()}"
                break
            time.sleep(0.15)
        if ready:
            return True
        last_error = last_error or "ready file did not appear"
        kill_voice_helpers()
        if attempt < attempts:
            log(f"Background voice helper start attempt {attempt} failed ({last_error}); retrying")
        else:
            log(f"Background voice helper start failed ({last_error})")
    return False


def prewarm_voice_helpers():
    # Start PowerShell and the speech engine at tray start so the voice hotkey answers quickly.
    # The listener stays paused until background voice is turned on, so no speech is recorded.
    global bg_prewarmed
    if not prewarm_done.is_set():
        return
    prewarm_done.clear()
    try:
        if bg_on or stop_event.is_set() or not load_prewarm():
            return
        ps = find_powershell()
        if not ps or not VOICE_BG_SCRIPT.exists():
            return
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        t0 = time.time()
        if spawn_voice_helpers(ps, 40.0, attempts=1):
            bg_prewarmed = True
            log(f"Background voice helper prewarmed in {time.time() - t0:.1f}s (paused until {state['voice_hotkey_label']})")
        else:
            bg_prewarmed = False
            set_voice_pause(False)
            clear_voice_ipc()
    except Exception as e:
        bg_prewarmed = False
        log(f"Background voice prewarm failed: {e!r}")
    finally:
        prewarm_done.set()


def start_prewarm_async():
    if load_prewarm() and not bg_on and not stop_event.is_set() and prewarm_done.is_set():
        threading.Thread(target=prewarm_voice_helpers, daemon=True).start()


def stop_background_voice():
    global bg_on, bg_busy, bg_pause_deadline, bg_phase, listen_proc, speak_proc, wake_armed_until, bg_prewarmed, bg_speaking
    was_on = bg_on
    bg_on = False
    bg_busy = False
    bg_phase = ""
    bg_speaking = False
    bg_queue.clear()
    bg_wake.clear()
    bg_pause_deadline = 0.0
    wake_armed_until = 0.0
    bg_prewarmed = False
    kill_voice_helpers()
    clear_voice_ipc()
    state["bg_voice"] = False
    if was_on:
        log("Background voice command OFF")
    set_voice_state("off")


def toggle_voice():
    # Turn voice command on or off from any app.
    # Background voice works without the console open and stays on for the next instruction.
    try:
        if not check_health() and not start_agent():
            log("Voice hotkey: agent is offline")
            return
        if state.get("bg_voice"):
            if state.get("voice_state") == "speaking":
                # Stop only the speech. Voice command stays on and listens again.
                try:
                    VOICE_STOP_FILE.write_text("1", encoding="utf-8")
                    log("Voice hotkey: speech stopped (voice command still on)")
                except Exception as e:
                    log(f"Voice hotkey: could not stop speech: {e!r}")
                return
            stop_background_voice()
            start_prewarm_async()
            return
        # If the console page has browser voice on, the hotkey turns it off.
        if find_console_window() and get_voice_state().get("on"):
            res = post_voice_toggle()
            log(f"Voice hotkey: console voice command {'ON' if res.get('on') else 'OFF'}")
            return
        # Background voice (Windows speech) is used first, with the console open or closed.
        # It works offline and does not depend on the browser speech service.
        if start_background_voice():
            notify("JARVIS voice is on", f'Say "Jarvis" and your command. Press {state["voice_hotkey_label"]} to stop.')
            return
        # Fallback: use the console browser voice. Open the console if it is not open.
        log("Voice hotkey: background voice failed, using console voice command")
        launch_console()
        for _ in range(40):
            time.sleep(0.25)
            if find_console_window():
                break
        time.sleep(1.5)  # let the console page load and start polling
        res = post_voice_toggle()
        log(f"Voice hotkey: voice command {'ON' if res.get('on') else 'OFF'} (console opened)")
    except Exception as e:
        log(f"Voice hotkey failed: {e!r}")


# --- Tray icon and menu ---------------------------------------------------------
def make_nid(flags, icon=None):
    nid = NOTIFYICONDATAW()
    nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
    nid.hWnd = state["hwnd"]
    nid.uID = 1
    nid.uFlags = flags
    nid.uCallbackMessage = WM_TRAY
    if icon:
        nid.hIcon = icon
    return nid


VOICE_STATE_LABELS = {
    "off": "", "starting": "Voice starting", "listening": "Voice: listening",
    "thinking": "Voice: working", "speaking": "Voice: speaking",
}


def set_voice_state(value):
    state["voice_state"] = value
    hwnd = state.get("hwnd")
    if hwnd:
        try:
            user32.PostMessageW(hwnd, WM_HEALTH, 0, 0)
        except Exception:
            pass


def update_tray_icon():
    try:
        variant = state.get("voice_state") or "off"
        if variant not in ICON_STYLES:
            variant = "off"
        if state.get("icon_variant") == variant:
            return
        path = ensure_icon(variant)
        handle = None
        if path:
            handle = user32.LoadImageW(None, str(path), 1, 0, 0, 0x10 | 0x40)
        if not handle:
            handle = state.get("icon")
        if not handle:
            return
        state.setdefault("icon_handles", {})[variant] = handle
        state["icon"] = handle
        nid = make_nid(NIF_ICON | NIF_TIP, handle)
        nid.szTip = tip_text()[:127]
        shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(nid))
        state["icon_variant"] = variant
    except Exception as e:
        log(f"update_tray_icon error: {e!r}")


def tip_text():
    h = state["health"]
    voice = " · " + VOICE_STATE_LABELS[state["voice_state"]] if VOICE_STATE_LABELS.get(state.get("voice_state", "off")) else ""
    if state["online"] and h:
        parts = []
        if h.get("python"):
            parts.append("Python " + str(h["python"]))
        if h.get("ai") in ("gemini", "nemotron") and h.get("model"):
            parts.append(str(h["model"]))
        return "JARVIS — Online" + (" (" + ", ".join(parts) + ")" if parts else "") + voice
    return "JARVIS — Offline (click to start)" + voice


def update_tip():
    try:
        nid = make_nid(NIF_TIP)
        nid.szTip = tip_text()[:127]
        shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(nid))
    except Exception as e:
        log(f"update_tip error: {e!r}")


def add_icon(icon, balloon=False):
    try:
        flags = NIF_MESSAGE | NIF_ICON | NIF_TIP
        nid = make_nid(flags, icon)
        nid.szTip = tip_text()[:127]
        if balloon:
            nid.uFlags = flags | NIF_INFO
            nid.szInfoTitle = "JARVIS"
            nid.szInfo = f"Running in the tray. Press {state['hotkey_label']} in any app to open it, {state['voice_hotkey_label']} to turn voice command on or off, or {state['stop_hotkey_label']} to stop the current task."[:255]
            nid.dwInfoFlags = NIIF_INFO
        ok = shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(nid))
        if not ok:
            # The icon may already exist (restart with TaskbarCreated); modify it instead.
            ok = shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(nid))
        log("Tray icon added" if ok else "Tray icon add failed")
        if ok:
            state["icon_variant"] = state.get("voice_state") or "off"
    except Exception as e:
        log(f"add_icon error: {e!r}")


def show_menu():
    try:
        menu = user32.CreatePopupMenu()
        if not menu:
            return
        user32.AppendMenuW(menu, MF_STRING, ID_OPEN, f"Open JARVIS    ({state['hotkey_label']})")
        user32.AppendMenuW(menu, MF_STRING, ID_VOICE, f"Voice command on/off    ({state['voice_hotkey_label']})" + ("  [on]" if state.get("bg_voice") else ""))
        user32.AppendMenuW(menu, MF_STRING, ID_STOP, f"Stop current task    ({state['stop_hotkey_label']})")
        user32.SetMenuDefaultItem(menu, ID_OPEN, 0)
        user32.AppendMenuW(menu, MF_SEPARATOR, 0, None)
        h = state["health"]
        if state["online"] and h:
            status = "Agent: online"
            if h.get("model"):
                status += f" · {h['model']}"
            if h.get("fallback"):
                status += f" + fallback {h['fallback']}"
            if h.get("python"):
                status += f" · Python {h['python']}"
        else:
            status = "Agent: offline"
        user32.AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, status[:120])
        user32.AppendMenuW(menu, MF_STRING, ID_KEY, "Change Gemini API key...")
        user32.AppendMenuW(menu, MF_STRING, ID_NVIDIA_KEY, "Change NVIDIA (Nemotron) API key...")
        checked = MF_CHECKED if autostart_enabled() else 0
        user32.AppendMenuW(menu, MF_STRING | checked, ID_AUTOSTART, "Start with Windows")
        user32.AppendMenuW(menu, MF_SEPARATOR, 0, None)
        user32.AppendMenuW(menu, MF_STRING, ID_RESTART, "Restart agent")
        if is_admin():
            user32.AppendMenuW(menu, MF_STRING | MF_GRAYED, ID_ADMIN, "Running as administrator")
        else:
            user32.AppendMenuW(menu, MF_STRING, ID_ADMIN, "Restart as administrator")
        user32.AppendMenuW(menu, MF_STRING, ID_QUIT, "Quit JARVIS")
        pt = wintypes.POINT()
        user32.GetCursorPos(ctypes.byref(pt))
        user32.SetForegroundWindow(state["hwnd"])
        cmd = user32.TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD, pt.x, pt.y, 0, state["hwnd"], None)
        user32.PostMessageW(state["hwnd"], 0, 0, 0)
        user32.DestroyMenu(menu)
        if cmd == ID_OPEN:
            threading.Thread(target=show_console, daemon=True).start()
        elif cmd == ID_VOICE:
            threading.Thread(target=toggle_voice, daemon=True).start()
        elif cmd == ID_STOP:
            threading.Thread(target=stop_current_task, daemon=True).start()
        elif cmd == ID_KEY:
            threading.Thread(target=change_api_key, args=("gemini",), daemon=True).start()
        elif cmd == ID_NVIDIA_KEY:
            threading.Thread(target=change_api_key, args=("nemotron",), daemon=True).start()
        elif cmd == ID_AUTOSTART:
            try:
                set_autostart(not autostart_enabled())
            except Exception as e:
                log(f"Autostart toggle failed: {e!r}")
        elif cmd == ID_RESTART:
            threading.Thread(target=restart_agent, daemon=True).start()
        elif cmd == ID_ADMIN:
            threading.Thread(target=restart_as_admin, daemon=True).start()
        elif cmd == ID_QUIT:
            user32.PostMessageW(state["hwnd"], WM_CLOSE, 0, 0)
    except Exception as e:
        log(f"show_menu error: {e!r}")


# --- Health polling thread ------------------------------------------------------
stop_event = threading.Event()


def health_loop():
    fails = 0
    last_restart = 0.0
    while not stop_event.wait(4.0):
        h = check_health()
        state["online"] = bool(h)
        if h:
            state["health"] = h
            fails = 0
        else:
            fails += 1
            now = time.time()
            # Restart the agent once it stays offline, with a pause between tries.
            if fails >= 2 and now - last_restart > 20.0 and not stop_event.is_set():
                last_restart = now
                log("Agent offline; restarting automatically")
                threading.Thread(target=start_agent, kwargs={"wait": 8.0}, daemon=True).start()
        if state["hwnd"]:
            user32.PostMessageW(state["hwnd"], WM_HEALTH, 0, 0)


def make_wndproc():
    def wndproc(hwnd, msg, wparam, lparam):
        try:
            if msg == WM_TRAY:
                if lparam in (WM_LBUTTONUP, WM_LBUTTONDBLCLK):
                    log(f"Tray click (lparam=0x{int(lparam):x})")
                    threading.Thread(target=show_console, daemon=True).start()
                elif lparam == WM_RBUTTONUP:
                    show_menu()
                return 0
            if msg == WM_HOTKEY:
                hid = int(wparam)
                log(f"Hotkey pressed (id={hid})")
                if hid == 2:
                    threading.Thread(target=toggle_voice, daemon=True).start()
                elif hid == 3:
                    threading.Thread(target=stop_current_task, daemon=True).start()
                else:
                    threading.Thread(target=show_console, daemon=True).start()
                return 0
            if msg == WM_SHOW:
                log("Show request from a second start")
                threading.Thread(target=show_console, daemon=True).start()
                return 0
            if msg == WM_HEALTH:
                update_tip()
                update_tray_icon()
                return 0
            if taskbar_created and msg == taskbar_created:
                add_icon(state.get("icon"), balloon=False)
                return 0
            if msg == WM_CLOSE:
                user32.PostQuitMessage(0)
                return 0
        except Exception as e:
            log(f"wndproc error: {e!r}")
        return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

    return WNDPROC(wndproc)


taskbar_created = 0


def run_tray():
    global taskbar_created
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    # Single instance: a second start just opens the console of the first one.
    replace = "--replace" in [a.lower() for a in sys.argv[1:]]
    mutex = kernel32.CreateMutexW(None, False, MUTEX_NAME)
    if replace and ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
        # The old tray is closing after a restart as administrator. Wait for it to exit.
        for _ in range(40):
            time.sleep(0.2)
            ctypes.set_last_error(0)
            mutex = kernel32.CreateMutexW(None, False, MUTEX_NAME)
            if ctypes.get_last_error() != ERROR_ALREADY_EXISTS:
                break
    if ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
        hwnd = user32.FindWindowW(TRAY_CLASS, None)
        if hwnd:
            user32.PostMessageW(hwnd, WM_SHOW, 0, 0)
        log("Second instance asked the running tray to open the console")
        return

    # First tray instance: remove voice files left by an earlier crash so the mic is not left paused.
    stale = any(p.exists() for p in (VOICE_PAUSE_FILE, VOICE_READY_FILE, VOICE_SPEAK_FILE, VOICE_STOP_FILE)) or any(DATA_DIR.glob("voice.heard*"))
    clear_voice_ipc()
    if stale:
        log("Cleared stale background voice files from an earlier run")

    mods, vk, label = load_hotkeys()[0]
    v_mods, v_vk, v_label = load_hotkeys()[1]
    s_mods, s_vk, s_label = load_hotkeys()[2]
    state["hotkey_label"] = label
    state["voice_hotkey_label"] = v_label
    state["stop_hotkey_label"] = s_label
    taskbar_created = user32.RegisterWindowMessageW("TaskbarCreated")

    icon_path = ensure_icon()
    hicon = None
    if icon_path:
        hicon = user32.LoadImageW(None, str(icon_path), 1, 0, 0, 0x10 | 0x40)  # IMAGE_ICON, LR_LOADFROMFILE | LR_DEFAULTSIZE
    if not hicon:
        hicon = user32.LoadIconW(None, ctypes.c_void_p(32512))  # IDI_APPLICATION
    state["icon"] = hicon

    proc = make_wndproc()
    state["wndproc"] = proc  # keep the callback object alive
    hinst = kernel32.GetModuleHandleW(None)
    wc = WNDCLASSEXW()
    wc.cbSize = ctypes.sizeof(WNDCLASSEXW)
    wc.lpfnWndProc = proc
    wc.hInstance = hinst
    wc.lpszClassName = TRAY_CLASS
    user32.RegisterClassExW(ctypes.byref(wc))
    hwnd = user32.CreateWindowExW(0, TRAY_CLASS, TRAY_TITLE, 0, 0, 0, 0, 0, None, None, hinst, None)
    if not hwnd:
        log(f"CreateWindowExW failed: {ctypes.get_last_error()}")
        return
    state["hwnd"] = hwnd
    log(f"Tray window created with hotkey {label}")

    # Global hotkey. MOD_NOREPEAT avoids repeated triggers while the keys are held.
    if user32.RegisterHotKey(hwnd, 1, mods | 0x4000, vk):
        state["hotkey_ok"] = True
    elif user32.RegisterHotKey(hwnd, 1, mods, vk):
        state["hotkey_ok"] = True
    log(f"Hotkey {label}: {'registered' if state['hotkey_ok'] else 'FAILED (already in use)'}")

    # Second global hotkey: turn console voice command on or off.
    if user32.RegisterHotKey(hwnd, 2, v_mods | 0x4000, v_vk):
        state["voice_hotkey_ok"] = True
    elif user32.RegisterHotKey(hwnd, 2, v_mods, v_vk):
        state["voice_hotkey_ok"] = True
    log(f"Voice hotkey {v_label}: {'registered' if state['voice_hotkey_ok'] else 'FAILED (already in use)'}")

    # Third global hotkey: stop the running task between steps.
    if user32.RegisterHotKey(hwnd, 3, s_mods | 0x4000, s_vk):
        state["stop_hotkey_ok"] = True
    elif user32.RegisterHotKey(hwnd, 3, s_mods, s_vk):
        state["stop_hotkey_ok"] = True
    log(f"Stop hotkey {s_label}: {'registered' if state['stop_hotkey_ok'] else 'FAILED (already in use)'}")

    # Start the agent if it is not already running; check health in the background.
    threading.Thread(target=start_agent, daemon=True).start()
    threading.Thread(target=health_loop, daemon=True).start()
    add_icon(hicon, balloon=True)
    # Prewarm the speech helpers in the background so the voice hotkey answers quickly.
    start_prewarm_async()

    msg = wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        user32.TranslateMessage(ctypes.byref(msg))
        user32.DispatchMessageW(ctypes.byref(msg))

    # Quit
    stop_event.set()
    stop_background_voice()
    nid = make_nid(0)
    shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(nid))
    user32.UnregisterHotKey(hwnd, 1)
    user32.UnregisterHotKey(hwnd, 2)
    user32.UnregisterHotKey(hwnd, 3)
    stop_agent()
    try:
        kernel32.ReleaseMutex(mutex)
    except Exception:
        pass
    log("Tray exited")


if __name__ == "__main__":
    args = [a.lower() for a in sys.argv[1:]]
    if "--enable-autostart" in args:
        print("autostart:", "on" if set_autostart(True) else "off")
    elif "--disable-autostart" in args:
        print("autostart:", "on" if set_autostart(False) else "off")
    elif "--autostart-status" in args:
        print("autostart:", "on" if autostart_enabled() else "off")
    else:
        run_tray()
