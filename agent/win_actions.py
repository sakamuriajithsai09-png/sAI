"""Windows actions for the JARVIS local agent, written in Python 3 (standard library only).

Usage: python win_actions.py <action>
Reads one JSON object from stdin. Prints one JSON object to stdout.
Actions: info, status, open_app, open_url, open_folder, search_files,
         screenshot, screen, cursor, ui, lock, volume, media.
"""
import ctypes
import json
import math
import os
import platform
import shutil
import struct
import subprocess
import sys
import time
import zlib
from ctypes import wintypes


def ok(**data):
    data["ok"] = True
    return data


def fail(message):
    return {"ok": False, "error": str(message)}


# ---------------------------------------------------------------- actions

def action_info(_payload):
    return ok(version=platform.python_version(), executable=sys.executable, platform=platform.platform())


class SYSTEM_POWER_STATUS(ctypes.Structure):
    _fields_ = [
        ("ACLineStatus", wintypes.BYTE),
        ("BatteryFlag", wintypes.BYTE),
        ("BatteryLifePercent", wintypes.BYTE),
        ("SystemStatusFlag", wintypes.BYTE),
        ("BatteryLifeTime", wintypes.DWORD),
        ("BatteryFullLifeTime", wintypes.DWORD),
    ]


def action_status(_payload):
    extra = {}
    try:
        st = SYSTEM_POWER_STATUS()
        if ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(st)) and st.BatteryLifePercent != 255:
            suffix = " (plugged in)" if st.ACLineStatus == 1 else ""
            extra["battery"] = "%d%%%s" % (st.BatteryLifePercent, suffix)
        else:
            extra["battery"] = "none (desktop or unknown)"
    except Exception:
        extra["battery"] = "unknown"
    try:
        use = shutil.disk_usage("C:\\")
        extra["diskFreeGB"] = round(use.free / 1073741824, 1)
        extra["diskUsedGB"] = round(use.used / 1073741824, 1)
    except Exception:
        pass
    return ok(**extra)


def action_open_app(payload):
    target = payload.get("target")
    if not target:
        return fail("No app target was given.")
    os.startfile(target)
    return ok(launched=True)


def action_open_url(payload):
    url = payload.get("url")
    if not url:
        return fail("No website address was given.")
    os.startfile(url)
    return ok(opened=True)


def action_open_folder(payload):
    folder = payload.get("path")
    if not folder or not os.path.isdir(folder):
        return fail("That folder does not exist.")
    subprocess.Popen(["explorer.exe", folder])
    return ok(opened=folder)


def action_search_files(payload):
    root = os.path.abspath(str(payload.get("root") or ""))
    query = str(payload.get("query") or "").lower()
    if not query or not os.path.isdir(root):
        return ok(files=[])
    matches = []
    base_depth = root.rstrip("\\/").count(os.sep)
    for current, dirs, files in os.walk(root, onerror=lambda e: None):
        depth = current.rstrip("\\/").count(os.sep) - base_depth
        if depth >= 4:
            dirs[:] = []
        dirs[:] = [d for d in dirs if not os.path.islink(os.path.join(current, d))]
        for name in files:
            if query in name.lower():
                matches.append(os.path.join(current, name))
                if len(matches) >= 15:
                    return ok(files=matches)
    return ok(files=matches)


def _press_vk(vk, repeat=1):
    user32 = ctypes.windll.user32
    for _ in range(repeat):
        user32.keybd_event(vk, 0, 0, 0)
        time.sleep(0.03)
        user32.keybd_event(vk, 0, 2, 0)
        time.sleep(0.03)


VOLUME_KEYS = {"up": (0xAF, 4), "down": (0xAE, 4), "mute": (0xAD, 1), "unmute": (0xAD, 1)}
MEDIA_KEYS = {"play_pause": 0xB3, "next": 0xB0, "previous": 0xB1, "stop": 0xB2}


def action_volume(payload):
    action = str(payload.get("action") or "").lower()
    if action not in VOLUME_KEYS:
        return fail("Use up, down, mute or unmute.")
    vk, repeat = VOLUME_KEYS[action]
    _press_vk(vk, repeat)
    return ok(action=action)


def action_media(payload):
    action = str(payload.get("action") or "").lower()
    if action not in MEDIA_KEYS:
        return fail("Use play_pause, next, previous or stop.")
    _press_vk(MEDIA_KEYS[action], 1)
    return ok(action=action)


def action_lock(_payload):
    if not ctypes.windll.user32.LockWorkStation():
        return fail("The PC could not be locked.")
    return ok(locked=True)


# ---------------------------------------------------------------- screenshot

def _grab_gdi(path, factor=1):
    """Capture all screens with the Windows GDI API and write a PNG. factor=2 saves a half-size copy. No third-party packages."""
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
    user32 = ctypes.windll.user32
    gdi32 = ctypes.windll.gdi32
    user32.GetDC.restype = ctypes.c_void_p
    user32.GetDC.argtypes = [ctypes.c_void_p]
    user32.ReleaseDC.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    user32.GetSystemMetrics.argtypes = [ctypes.c_int]
    user32.GetSystemMetrics.restype = ctypes.c_int
    gdi32.CreateCompatibleDC.restype = ctypes.c_void_p
    gdi32.CreateCompatibleDC.argtypes = [ctypes.c_void_p]
    gdi32.CreateCompatibleBitmap.restype = ctypes.c_void_p
    gdi32.CreateCompatibleBitmap.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
    gdi32.SelectObject.restype = ctypes.c_void_p
    gdi32.SelectObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    gdi32.BitBlt.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                             ctypes.c_void_p, ctypes.c_int, ctypes.c_int, wintypes.DWORD]
    gdi32.BitBlt.restype = wintypes.BOOL
    gdi32.GetDIBits.argtypes = [ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT, wintypes.UINT,
                                ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT]
    gdi32.GetDIBits.restype = ctypes.c_int
    gdi32.DeleteObject.argtypes = [ctypes.c_void_p]
    gdi32.DeleteDC.argtypes = [ctypes.c_void_p]

    left = user32.GetSystemMetrics(76)   # SM_XVIRTUALSCREEN
    top = user32.GetSystemMetrics(77)    # SM_YVIRTUALSCREEN
    width = user32.GetSystemMetrics(78)  # SM_CXVIRTUALSCREEN
    height = user32.GetSystemMetrics(79)  # SM_CYVIRTUALSCREEN
    if width <= 0 or height <= 0:
        raise RuntimeError("No screen found.")

    screen_dc = user32.GetDC(None)
    if not screen_dc:
        raise RuntimeError("No screen found.")
    mem_dc = gdi32.CreateCompatibleDC(screen_dc)
    bitmap = gdi32.CreateCompatibleBitmap(screen_dc, width, height)

    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [
            ("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
            ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
            ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG),
            ("biYPelsPerMeter", wintypes.LONG), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD),
        ]

    buf = ctypes.create_string_buffer(width * height * 4)
    try:
        gdi32.SelectObject(mem_dc, bitmap)
        if not gdi32.BitBlt(mem_dc, 0, 0, width, height, screen_dc, left, top, 0x00CC0020 | 0x40000000):
            raise RuntimeError("Screen capture failed.")
        bmi = BITMAPINFOHEADER()
        bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.biWidth = width
        bmi.biHeight = -height  # top-down rows
        bmi.biPlanes = 1
        bmi.biBitCount = 32
        bmi.biCompression = 0  # BI_RGB
        if not gdi32.GetDIBits(mem_dc, bitmap, 0, height, ctypes.cast(buf, ctypes.c_void_p),
                               ctypes.byref(bmi), 0):
            raise RuntimeError("Screen capture failed.")
    finally:
        gdi32.DeleteObject(bitmap)
        gdi32.DeleteDC(mem_dc)
        user32.ReleaseDC(None, screen_dc)

    data = buf.raw
    stride = width * 4
    step = max(1, int(factor))
    out_w = max(1, width // step)
    out_h = max(1, height // step)
    raw = bytearray()
    for y in range(out_h):
        row = data[(y * step) * stride:(y * step + 1) * stride]
        line = bytearray(out_w * 3 + 1)  # first byte 0 = PNG filter type None
        line[1::3] = row[2::4 * step][:out_w]  # R
        line[2::3] = row[1::4 * step][:out_w]  # G
        line[3::3] = row[0::4 * step][:out_w]  # B
        raw += line

    def chunk(tag, body):
        return struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag + body) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", out_w, out_h, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 6))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def action_screenshot(payload):
    path = payload.get("file")
    if not path:
        return fail("No file path was given.")
    folder = os.path.dirname(path)
    if folder:
        os.makedirs(folder, exist_ok=True)
    try:
        from PIL import ImageGrab  # Pillow, when installed
        image = ImageGrab.grab(all_screens=True)
        image.save(path, "PNG")
        return ok(path=path, backend="pillow")
    except Exception:
        pass
    try:
        _grab_gdi(path)
        return ok(path=path, backend="gdi")
    except Exception as e:
        return fail("The screenshot could not be saved. A desktop session is required. " + str(e))


# ---------------------------------------------------------------- screen, cursor, keyboard

MAX_CURSOR_STEPS = 160
# Short pause after a click or key press, so the page or app can react before the next step runs.
CLICK_SETTLE = 0.12
# Wait times before a failed control search runs again. Total wait is about 1.9 s.
UI_SEARCH_WAITS = (0.35, 0.6, 0.9)

ULONG_PTR = ctypes.c_size_t


class _MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]


class _KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]


class _HARDWAREINPUT(ctypes.Structure):
    _fields_ = [("uMsg", wintypes.DWORD), ("wParamL", wintypes.WORD), ("wParamH", wintypes.WORD)]


class _INPUTUNION(ctypes.Union):
    _fields_ = [("mi", _MOUSEINPUT), ("ki", _KEYBDINPUT), ("hi", _HARDWAREINPUT)]


class _INPUT(ctypes.Structure):
    _anonymous_ = ("u",)
    _fields_ = [("type", wintypes.DWORD), ("u", _INPUTUNION)]


_INPUT_MOUSE = 0
_INPUT_KEYBOARD = 1
_MOUSE_MOVE = 0x0001
_MOUSE_LEFTDOWN = 0x0002
_MOUSE_LEFTUP = 0x0004
_MOUSE_RIGHTDOWN = 0x0008
_MOUSE_RIGHTUP = 0x0010
_MOUSE_MIDDLEDOWN = 0x0020
_MOUSE_MIDDLEUP = 0x0040
_MOUSE_WHEEL = 0x0800
_MOUSE_ABS = 0x8000
_KEY_UP = 0x0002
_KEY_UNICODE = 0x0004
_KEY_EXTENDED = 0x0001

BUTTONS = {
    "left": (_MOUSE_LEFTDOWN, _MOUSE_LEFTUP),
    "right": (_MOUSE_RIGHTDOWN, _MOUSE_RIGHTUP),
    "middle": (_MOUSE_MIDDLEDOWN, _MOUSE_MIDDLEUP),
}

VK_KEYS = {
    "ctrl": 0x11, "control": 0x11, "alt": 0x12, "shift": 0x10, "win": 0x5B, "windows": 0x5B,
    "enter": 0x0D, "return": 0x0D, "tab": 0x09, "esc": 0x1B, "escape": 0x1B, "space": 0x20,
    "backspace": 0x08, "bksp": 0x08, "delete": 0x2E, "del": 0x2E, "insert": 0x2D, "ins": 0x2D,
    "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22, "pgup": 0x21, "pgdn": 0x22,
    "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27, "capslock": 0x14,
    "printscreen": 0x2C, "prtsc": 0x2C, "pause": 0x13, "menu": 0x5D, "apps": 0x5D,
    "plus": 0xBB, "minus": 0xBD, "comma": 0xBC, "period": 0xBE, "dot": 0xBE,
    "slash": 0xBF, "semicolon": 0xBA, "quote": 0xDE, "backslash": 0xDC,
    "bracketleft": 0xDB, "bracketright": 0xDD, "backtick": 0xC0,
}
for _n in range(1, 13):
    VK_KEYS["f%d" % _n] = 0x6F + _n

_EXTENDED_VK = {0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0x90, 0x91, 0xA3, 0xA5}


def _dpi_aware():
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


def _virtual_screen():
    u = ctypes.windll.user32
    return (u.GetSystemMetrics(76), u.GetSystemMetrics(77), u.GetSystemMetrics(78), u.GetSystemMetrics(79))


def _interp_int(value, name):
    try:
        return int(round(float(value)))
    except Exception:
        raise ValueError("Step value %s must be a number." % name)


def _cursor_pos():
    u = ctypes.windll.user32
    pt = wintypes.POINT()
    u.GetCursorPos(ctypes.byref(pt))
    return {"x": pt.x, "y": pt.y}


def _abs_coords(x, y):
    left, top, width, height = _virtual_screen()
    width = max(width - 1, 1)
    height = max(height - 1, 1)
    x = min(max(int(x), left), left + width - 1)
    y = min(max(int(y), top), top + height - 1)
    return (int(round((x - left) * 65535.0 / width)), int(round((y - top) * 65535.0 / height)))


def _mouse_input(flags, dx=0, dy=0, data=0):
    item = _INPUT()
    item.type = _INPUT_MOUSE
    item.mi = _MOUSEINPUT(dx, dy, data & 0xFFFFFFFF, flags, 0, 0)
    return item


def _key_input(vk=0, scan=0, flags=0):
    item = _INPUT()
    item.type = _INPUT_KEYBOARD
    if vk in _EXTENDED_VK:
        flags |= _KEY_EXTENDED
    item.ki = _KEYBDINPUT(vk, scan, flags, 0, 0)
    return item


def _send(items):
    if not items:
        return True
    user32 = ctypes.windll.user32
    arr = (_INPUT * len(items))(*items)
    sent = user32.SendInput(len(items), arr, ctypes.sizeof(_INPUT))
    return sent == len(items)


def _move_to(x, y):
    """Move the mouse on a smooth curve (fast start, slow end) and land on the exact pixel."""
    x, y = int(x), int(y)
    start = _cursor_pos()
    sx, sy = start["x"], start["y"]
    dx, dy = x - sx, y - sy
    distance = math.hypot(dx, dy)
    if distance < 1.5:
        nx, ny = _abs_coords(x, y)
        _send([_mouse_input(_MOUSE_MOVE | _MOUSE_ABS, nx, ny)])
        return
    # Longer moves take a little more time, but never slow the task down.
    duration = min(0.22, max(0.05, distance / 2600.0))
    steps = min(45, max(6, int(distance / 18)))
    for i in range(1, steps + 1):
        t = float(i) / steps
        eased = 1.0 - (1.0 - t) ** 3  # ease-out: quick start, gentle stop
        nx, ny = _abs_coords(int(round(sx + dx * eased)), int(round(sy + dy * eased)))
        _send([_mouse_input(_MOUSE_MOVE | _MOUSE_ABS, nx, ny)])
        time.sleep(duration / steps)
    # Exact final position, so the click lands on the right pixel.
    nx, ny = _abs_coords(x, y)
    _send([_mouse_input(_MOUSE_MOVE | _MOUSE_ABS, nx, ny)])


# ---------------------------------------------------------------- active app highlight
# A thin cyan frame around the app window that JARVIS is working on. It never takes focus.
_HL_CLASS = "JarvisActiveAppHighlight"
_HL_COLOR = 0x00FFD900  # COLORREF RGB(0, 217, 255) = cyan
_HL_WINDOWS = []
_HL_ATOM = None
_HL_PROC = None


class _WNDCLASSEXW(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.UINT), ("style", wintypes.UINT), ("lpfnWndProc", ctypes.c_void_p),
                ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int), ("hInstance", wintypes.HINSTANCE),
                ("hIcon", wintypes.HANDLE), ("hCursor", wintypes.HANDLE), ("hbrBackground", wintypes.HBRUSH),
                ("lpszMenuName", wintypes.LPCWSTR), ("lpszClassName", wintypes.LPCWSTR), ("hIconSm", wintypes.HANDLE)]


def _hl_init():
    global _HL_ATOM, _HL_PROC
    if _HL_ATOM:
        return True
    u = ctypes.windll.user32
    k = ctypes.windll.kernel32
    g = ctypes.windll.gdi32
    u.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    u.DefWindowProcW.restype = ctypes.c_ssize_t
    _HL_PROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)(
        lambda hwnd, msg, wp, lp: u.DefWindowProcW(hwnd, msg, wp, lp))
    u.RegisterClassExW.argtypes = [ctypes.POINTER(_WNDCLASSEXW)]
    u.RegisterClassExW.restype = wintypes.ATOM
    k.GetModuleHandleW.restype = wintypes.HMODULE
    g.CreateSolidBrush.argtypes = [wintypes.COLORREF]
    g.CreateSolidBrush.restype = wintypes.HBRUSH
    wc = _WNDCLASSEXW()
    wc.cbSize = ctypes.sizeof(_WNDCLASSEXW)
    wc.lpfnWndProc = ctypes.cast(_HL_PROC, ctypes.c_void_p).value
    wc.hInstance = k.GetModuleHandleW(None)
    wc.hbrBackground = g.CreateSolidBrush(_HL_COLOR)
    wc.lpszClassName = _HL_CLASS
    _HL_ATOM = u.RegisterClassExW(ctypes.byref(wc)) or 1
    return True


def _clear_highlight():
    global _HL_WINDOWS
    u = ctypes.windll.user32
    u.DestroyWindow.argtypes = [wintypes.HWND]
    for hwnd in _HL_WINDOWS:
        try:
            u.DestroyWindow(hwnd)
        except Exception:
            pass
    _HL_WINDOWS = []


def _highlight_rect(left, top, width, height, thickness=5):
    """Draw a cyan frame around a screen rectangle. No focus change, click-through."""
    try:
        _dpi_aware()
        if not _hl_init():
            return
        _clear_highlight()
        u = ctypes.windll.user32
        k = ctypes.windll.kernel32
        u.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
                                      ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                      wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID]
        u.CreateWindowExW.restype = wintypes.HWND
        u.SetLayeredWindowAttributes.argtypes = [wintypes.HWND, wintypes.COLORREF, wintypes.BYTE, wintypes.DWORD]
        u.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        ex = 0x00000080 | 0x00000008 | 0x00000020 | 0x08000000  # LAYERED | TOPMOST | TRANSPARENT | NOACTIVATE
        edges = [
            (left, top, width, thickness),
            (left, top + height - thickness, width, thickness),
            (left, top, thickness, height),
            (left + width - thickness, top, thickness, height),
        ]
        hinst = k.GetModuleHandleW(None)
        for ex_left, ex_top, ex_w, ex_h in edges:
            hwnd = u.CreateWindowExW(ex, _HL_CLASS, "", 0x80000000, ex_left, ex_top, ex_w, ex_h, None, None, hinst, None)
            if hwnd:
                u.SetLayeredWindowAttributes(hwnd, 0, 220, 2)  # LWA_ALPHA
                u.ShowWindow(hwnd, 4)  # SW_SHOWNOACTIVATE
                _HL_WINDOWS.append(hwnd)
    except Exception:
        pass


def _highlight_active_window():
    """Highlight the window that is in front now, which is the app JARVIS is operating."""
    try:
        u = ctypes.windll.user32
        u.GetForegroundWindow.restype = wintypes.HWND
        u.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
        hwnd = u.GetForegroundWindow()
        if not hwnd:
            return
        rect = wintypes.RECT()
        if not u.GetWindowRect(hwnd, ctypes.byref(rect)):
            return
        w = rect.right - rect.left
        h = rect.bottom - rect.top
        if w < 120 or h < 80:
            return
        # Skip full-screen windows: the frame would be outside the visible area.
        vl, vt, vw, vh = _virtual_screen()
        if w >= vw - 4 and h >= vh - 4:
            return
        _highlight_rect(rect.left - 3, rect.top - 3, w + 6, h + 6)
    except Exception:
        pass


def _click(step, button="left"):
    if step.get("x") is not None and step.get("y") is not None:
        _move_to(_interp_int(step.get("x"), "x"), _interp_int(step.get("y"), "y"))
        time.sleep(0.03)
    name = str(button or "left").lower()
    if name not in BUTTONS:
        raise ValueError("Use left, right or middle for the mouse button.")
    down, up = BUTTONS[name]
    try:
        count = int(step.get("count") or 1)
    except Exception:
        count = 1
    count = min(max(count, 1), 3)
    if name == "left" and count == 2:
        count = 2
    for _ in range(count):
        _send([_mouse_input(down)])
        time.sleep(0.02)
        _send([_mouse_input(up)])
        time.sleep(0.05)


def _drag(step):
    x1 = _interp_int(step.get("fromX"), "fromX")
    y1 = _interp_int(step.get("fromY"), "fromY")
    x2 = _interp_int(step.get("toX"), "toX")
    y2 = _interp_int(step.get("toY"), "toY")
    name = str(step.get("button") or "left").lower()
    if name not in BUTTONS:
        raise ValueError("Use left, right or middle for the mouse button.")
    down, up = BUTTONS[name]
    try:
        ms = int(float(step.get("ms") or 350))
    except Exception:
        ms = 350
    ms = min(max(ms, 80), 3000)
    _move_to(x1, y1)
    time.sleep(0.05)
    _send([_mouse_input(down)])
    time.sleep(0.05)
    steps = max(2, min(40, ms // 15))
    for i in range(1, steps + 1):
        t = float(i) / steps
        nx, ny = _abs_coords(int(round(x1 + (x2 - x1) * t)), int(round(y1 + (y2 - y1) * t)))
        _send([_mouse_input(_MOUSE_MOVE | _MOUSE_ABS, nx, ny)])
        time.sleep((ms / 1000.0) / steps)
    _send([_mouse_input(up)])


def _scroll(step):
    if step.get("x") is not None and step.get("y") is not None:
        _move_to(_interp_int(step.get("x"), "x"), _interp_int(step.get("y"), "y"))
        time.sleep(0.03)
    try:
        amount = int(step.get("amount") if step.get("amount") is not None else -3)
    except Exception:
        amount = -3
    amount = min(max(amount, -15), 15)
    if amount == 0:
        return
    notch = 120 if amount > 0 else -120
    for _ in range(abs(amount)):
        _send([_mouse_input(_MOUSE_WHEEL, 0, 0, notch)])
        time.sleep(0.03)


CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002


def _clipboard_open():
    user32 = ctypes.windll.user32
    for _ in range(10):
        if user32.OpenClipboard(None):
            return True
        time.sleep(0.02)
    return False


def _clipboard_get_text():
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    user32.GetClipboardData.restype = ctypes.c_void_p
    user32.GetClipboardData.argtypes = [wintypes.UINT]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    if not _clipboard_open():
        return None
    try:
        h = user32.GetClipboardData(CF_UNICODETEXT)
        if not h:
            return None
        ptr = kernel32.GlobalLock(h)
        if not ptr:
            return None
        try:
            return ctypes.wstring_at(ptr)
        finally:
            kernel32.GlobalUnlock(h)
    finally:
        user32.CloseClipboard()


def _clipboard_set_text(text):
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    kernel32.GlobalAlloc.restype = ctypes.c_void_p
    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
    user32.SetClipboardData.restype = ctypes.c_void_p
    user32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
    data = str(text or "").encode("utf-16-le") + b"\x00\x00"
    if not _clipboard_open():
        return False
    try:
        user32.EmptyClipboard()
        h = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
        if not h:
            return False
        ptr = kernel32.GlobalLock(h)
        if not ptr:
            kernel32.GlobalFree(h)
            return False
        ctypes.memmove(ptr, data, len(data))
        kernel32.GlobalUnlock(h)
        if not user32.SetClipboardData(CF_UNICODETEXT, h):
            kernel32.GlobalFree(h)
            return False
        return True
    finally:
        user32.CloseClipboard()


def _type_text(text):
    text = str(text or "")
    if len(text) > 3000:
        raise ValueError("Text is too long for one step. Split it into smaller steps.")
    if len(text) > 80:
        # Long text: paste through the clipboard. This is much faster and more reliable than one key at a time.
        old = _clipboard_get_text()
        if _clipboard_set_text(text):
            time.sleep(0.03)
            _press_keys("ctrl+v")
            time.sleep(max(0.12, min(len(text) / 4000.0, 0.4)))
            if old is not None:
                try:
                    _clipboard_set_text(old)
                except Exception:
                    pass
            return
    raw = text.encode("utf-16-le")
    for i in range(0, len(raw), 2):
        code = raw[i] | (raw[i + 1] << 8)
        # One character at a time with a short gap. Large fast batches drop or repeat keys in some apps, such as Notepad.
        if not _send([_key_input(0, code, _KEY_UNICODE), _key_input(0, code, _KEY_UNICODE | _KEY_UP)]):
            raise RuntimeError("Windows did not accept the typed text. Try again.")
        time.sleep(0.008)


def _vk_for(name):
    key = str(name or "").strip().lower()
    if key in VK_KEYS:
        return VK_KEYS[key]
    if len(key) == 1:
        user32 = ctypes.windll.user32
        user32.VkKeyScanW.restype = ctypes.c_short
        user32.VkKeyScanW.argtypes = [wintypes.WCHAR]
        code = user32.VkKeyScanW(key)
        if code != -1:
            return code & 0xFF
    raise ValueError("Unknown key: %s" % name)


def _press_keys(spec, times=1):
    if isinstance(spec, str):
        raw = spec.strip()
        if not raw:
            raise ValueError("Give a key name, such as enter or ctrl+s.")
        parts = [p for p in raw.replace(" ", "").split("+") if p]
    elif isinstance(spec, (list, tuple)):
        parts = [str(p) for p in spec if str(p).strip()]
    else:
        raise ValueError("Give a key name, such as enter or ctrl+s.")
    if not parts:
        raise ValueError("Give a key name, such as enter or ctrl+s.")
    codes = [_vk_for(p) for p in parts]
    try:
        times = min(max(int(times or 1), 1), 20)
    except Exception:
        times = 1
    for _ in range(times):
        for code in codes:
            _send([_key_input(code, 0, 0)])
            time.sleep(0.012)
        for code in reversed(codes):
            _send([_key_input(code, 0, _KEY_UP)])
            time.sleep(0.012)


def _take_vision_shot(folder):
    """Save a smaller JPEG of all screens for the AI to look at. Returns the path."""
    folder = folder or os.path.join(os.path.expanduser("~"), "JARVIS Workspace", "screenshots")
    os.makedirs(folder, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S") + "-%03d" % (int(time.time() * 1000) % 1000)
    path = os.path.join(folder, "screen-" + stamp + ".jpg")
    try:
        from PIL import ImageGrab
        image = ImageGrab.grab(all_screens=True).convert("RGB")
        w, h = image.size
        if w > 1400:
            image = image.resize((1400, int(round(h * 1400.0 / w))))
        image.save(path, "JPEG", quality=72)
        return path
    except Exception:
        png = path[:-4] + ".png"
        width = _virtual_screen()[2]
        _grab_gdi(png, 2 if width > 1400 else 1)
        return png


def _window_info():
    u = ctypes.windll.user32
    u.IsWindowVisible.argtypes = [wintypes.HWND]
    u.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    u.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    u.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    u.GetForegroundWindow.restype = wintypes.HWND

    fg = u.GetForegroundWindow()
    active = ""
    if fg:
        n = u.GetWindowTextLengthW(fg)
        if n > 0:
            buf = ctypes.create_unicode_buffer(n + 2)
            u.GetWindowTextW(fg, buf, n + 2)
            active = buf.value.strip()

    windows = []
    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(hwnd, _lparam):
        if len(windows) >= 25:
            return False
        try:
            if not u.IsWindowVisible(hwnd):
                return True
            n = u.GetWindowTextLengthW(hwnd)
            if n <= 0:
                return True
            buf = ctypes.create_unicode_buffer(n + 2)
            u.GetWindowTextW(hwnd, buf, n + 2)
            title = buf.value.strip()
            if not title:
                return True
            rect = wintypes.RECT()
            if not u.GetWindowRect(hwnd, ctypes.byref(rect)):
                return True
            w = rect.right - rect.left
            h = rect.bottom - rect.top
            if w <= 0 or h <= 0:
                return True
            windows.append({"title": title[:120], "x": rect.left, "y": rect.top, "width": w, "height": h})
        except Exception:
            pass
        return True

    u.EnumWindows(WNDENUMPROC(cb), 0)
    return active, windows


def action_screen(payload):
    _dpi_aware()
    left, top, width, height = _virtual_screen()
    if width <= 0 or height <= 0:
        return fail("No screen found. A desktop session is required.")
    try:
        path = _take_vision_shot(payload.get("screenshotDir"))
    except Exception as e:
        return fail("The screen could not be captured. " + str(e))
    active, windows = _window_info()
    return ok(
        screen={"left": left, "top": top, "width": width, "height": height},
        cursor=_cursor_pos(),
        activeWindow=active,
        windows=windows,
        imagePath=path,
        path=path,
    )


def action_cursor(payload):
    steps = payload.get("steps")
    if not isinstance(steps, list) or not steps:
        return fail("Give a list of cursor steps.")
    if len(steps) > MAX_CURSOR_STEPS:
        return fail("Too many steps. Use %d steps or fewer per call." % MAX_CURSOR_STEPS)
    _dpi_aware()
    shot_dir = payload.get("screenshotDir")
    stop_file = str(payload.get("stopFile") or "")
    shots = []
    done = 0
    ui_cache = {}
    for step in steps:
        # The stop hotkey writes this flag file. Stop between steps and keep the steps already done.
        if stop_file and os.path.exists(stop_file):
            _clear_highlight()
            result = ok(done=done, screenshots=shots, cursor=_cursor_pos(), stopped=True)
            result["error"] = "Stopped by the user."
            return result
        if not isinstance(step, dict):
            return {"ok": False, "error": "Step %d is not valid." % (done + 1), "done": done, "screenshots": shots}
        op = str(step.get("op") or "").lower()
        try:
            if op == "move":
                _move_to(_interp_int(step.get("x"), "x"), _interp_int(step.get("y"), "y"))
            elif op == "click":
                _click(step, str(step.get("button") or "left"))
                time.sleep(CLICK_SETTLE)
            elif op == "double_click":
                _click(dict(step, count=2), "left")
                time.sleep(CLICK_SETTLE)
            elif op == "right_click":
                _click(step, "right")
                time.sleep(CLICK_SETTLE)
            elif op == "drag":
                _drag(step)
                time.sleep(CLICK_SETTLE)
            elif op == "scroll":
                _scroll(step)
            elif op == "type":
                _type_text(step.get("text"))
                time.sleep(CLICK_SETTLE)
            elif op in ("key", "press"):
                _press_keys(step.get("keys"), step.get("times") or 1)
                time.sleep(CLICK_SETTLE)
            elif op == "wait":
                try:
                    ms = int(float(step.get("ms") or 0))
                except Exception:
                    ms = 0
                time.sleep(min(max(ms, 0), 10000) / 1000.0)
            elif op in ("click_text", "click_named"):
                name = str(step.get("text") or step.get("name") or "").strip()
                if not name:
                    raise ValueError("click_text needs text: the name of the control to click.")
                m = _ui_find(name, str(step.get("controlType") or "button"), step.get("window") or "", step.get("index"))
                button = str(step.get("button") or "left").lower()
                # Use the control's own Invoke action first. Click the mouse only when it has none.
                if button != "left" or not _try_invoke(m):
                    _click_match(m, 1, button)
                time.sleep(CLICK_SETTLE)
            elif op in ("double_click_text", "double_click_named"):
                name = str(step.get("text") or step.get("name") or "").strip()
                if not name:
                    raise ValueError("double_click_text needs text: the name of the control.")
                m = _ui_find(name, str(step.get("controlType") or "button"), step.get("window") or "", step.get("index"))
                _click_match(m, 2, "left")
                time.sleep(CLICK_SETTLE)
            elif op in ("type_in", "set_text", "fill_text"):
                field = str(step.get("text") or step.get("name") or "").strip()
                value = "" if step.get("value") is None else str(step.get("value"))
                m = _ui_find(field, str(step.get("controlType") or "field"), step.get("window") or "", step.get("index"))
                _type_match(m, value, bool(step.get("replace", True)))
                time.sleep(CLICK_SETTLE)
            elif op in ("click_ref", "invoke_ref", "double_click_ref"):
                m = _ref_info(step.get("ref"))
                if op == "click_ref":
                    if not _try_invoke(m):
                        _click_match(m, 1, str(step.get("button") or "left"))
                elif op == "invoke_ref":
                    if not _try_invoke(m):
                        _click_match(m, 1, "left")
                else:
                    _click_match(m, 2, "left")
                time.sleep(CLICK_SETTLE)
            elif op == "type_in_ref":
                value = "" if step.get("value") is None else str(step.get("value"))
                _type_match(_ref_info(step.get("ref")), value, bool(step.get("replace", True)))
                time.sleep(CLICK_SETTLE)
            elif op in ("restore_window", "focus_window", "activate_window"):
                w = str(step.get("window") or step.get("text") or "").strip()
                action = "restore_window" if op == "restore_window" else "activate_window"
                res = _ui_request({"action": action, "window": w})
                if not res.get("ok"):
                    raise ValueError(str(res.get("error") or "The window could not be shown."))
                time.sleep(0.15)
                _highlight_active_window()
            elif op in ("wait_for", "expect"):
                _wait_for(step)
            elif op == "screenshot":
                shots.append(_take_vision_shot(shot_dir))
            else:
                raise ValueError("Unknown cursor step: %s" % (op or "(empty)"))
        except Exception as e:
            _clear_highlight()
            return {"ok": False, "error": str(e), "done": done, "screenshots": shots}
        done += 1
    _clear_highlight()
    result = ok(done=done, screenshots=shots, cursor=_cursor_pos())
    if shots:
        result["imagePath"] = shots[-1]
    return result


# ---------------------------------------------------------------- UI Automation (find controls by name)

UI_TYPES = ("button", "edit", "textfield", "textbox", "input", "checkbox", "radiobutton", "link",
            "hyperlink", "tab", "menuitem", "menu", "combobox", "listitem", "treeitem", "text", "splitbutton")


UI_WORKER_PORT = int(os.environ.get("JARVIS_UI_PORT") or 8766)


def _ui_from_worker(req, timeout=20):
    """Fast path: ask the long-running ui_find.ps1 search service. Returns None when it is not running."""
    import socket
    try:
        sock = socket.create_connection(("127.0.0.1", UI_WORKER_PORT), timeout=0.4)
    except Exception:
        return None
    try:
        sock.settimeout(timeout)
        sock.sendall((json.dumps(req) + "\n").encode("utf-8"))
        chunks = []
        while True:
            chunk = sock.recv(65536)
            if not chunk:
                break
            chunks.append(chunk)
            if b"\n" in chunk:
                break
    except Exception:
        return None
    finally:
        try:
            sock.close()
        except Exception:
            pass
    out = b"".join(chunks).decode("utf-8", "replace").lstrip("\ufeff").strip()
    if not out.startswith("{"):
        return None
    try:
        data = json.loads(out)
    except Exception:
        return None
    return data if isinstance(data, dict) else None


def _ui_request(req, timeout=25):
    """Ask ui_find.ps1 (Windows UI Automation) for controls that match a name and type."""
    fast = _ui_from_worker(req)
    if fast is not None:
        return fast
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ui_find.ps1")
    if not os.path.isfile(script):
        return fail("The UI Automation helper is missing: ui_find.ps1")
    try:
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
            input=json.dumps(req).encode("utf-8"),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except Exception as e:
        return fail("UI Automation did not start: " + str(e))
    out = proc.stdout.decode("utf-8", "replace").lstrip("\ufeff").strip()
    start = out.find("{")
    if start < 0:
        err = proc.stderr.decode("utf-8", "replace").strip()
        return fail("UI Automation returned no data. " + (err[:200] if err else ""))
    try:
        data = json.loads(out[start:])
    except Exception as e:
        return fail("UI Automation returned invalid data: " + str(e))
    if not isinstance(data, dict):
        return fail("UI Automation returned invalid data.")
    return data


def action_ui(payload):
    _dpi_aware()
    req = {
        "query": str(payload.get("query") or ""),
        "controlType": str(payload.get("controlType") or ""),
        "window": str(payload.get("window") or ""),
    }
    res = _ui_request(req)
    if res.get("ok"):
        matches = res.get("matches") or []
        if isinstance(matches, dict):
            matches = [matches]
        res["matches"] = matches[:30]
        res["count"] = len(res["matches"])
    return res


def _ui_parse_matches(res):
    matches = res.get("matches") or []
    if isinstance(matches, dict):
        matches = [matches]
    return matches


def _ui_error(res, fallback="UI Automation could not do that."):
    return ValueError(str(res.get("error") or fallback))


def _ui_matches(name, ctype="", window=""):
    res = _ui_request({"query": str(name or ""), "controlType": str(ctype or ""), "window": str(window or "")})
    if not res.get("ok"):
        raise _ui_error(res, "UI Automation could not search the screen.")
    return _ui_parse_matches(res)


def _matches_soft(name, ctype="", window=""):
    """Like _ui_matches, but a window that is not open yet gives an empty list."""
    try:
        return _ui_matches(name, ctype, window)
    except ValueError as e:
        if "No open window" in str(e):
            return []
        raise


def _not_found_message(name, ctype, window):
    low = str(ctype or "").lower()
    if low in ("", "any", "all"):
        label = "control"
    elif low in ("edit", "field", "text field", "textfield", "textbox", "input"):
        label = "text field"
    elif low in ("document", "editor", "textarea"):
        label = "text editor"
    else:
        label = low
    if name:
        label = "%s named '%s'" % (label, name)
    w = str(window or "")
    where = ("in the window '%s'" % w) if w and w.lower() not in ("all", "desktop", "active", "current") else "on screen"
    return "No %s was found %s." % (label, where)


def _ui_find(name, ctype, window="", index=None):
    """Find a control by name. Search again a few times for about 1.9 s when nothing matches yet."""
    matches = _ui_matches(name, ctype, window)
    for wait in UI_SEARCH_WAITS:
        if matches:
            break
        time.sleep(wait)
        matches = _ui_matches(name, ctype, window)
    if not matches:
        raise ValueError(_not_found_message(name, ctype, window))
    try:
        i = int(index or 0)
    except Exception:
        i = 0
    i = min(max(i, 0), len(matches) - 1)
    return matches[i]


def _ref_info(ref):
    """Get fresh position data for a control found by an earlier search."""
    r = str(ref or "").strip()
    if not r:
        raise ValueError("This step needs ref: the id of a control from find_ui, for example e12.")
    res = _ui_request({"ref": r, "action": "locate"})
    if res.get("ok") and isinstance(res.get("target"), dict):
        return res["target"]
    if res.get("notFound"):
        raise ValueError("The control reference %s is no longer valid. Find the control again with find_ui." % r)
    raise _ui_error(res, "The control could not be read.")


def _activate_window(win):
    w = str(win or "").strip()
    if not w or w.lower() in ("active", "current", "desktop", "all"):
        return False
    res = _ui_request({"action": "activate_window", "window": w})
    if not res.get("ok"):
        raise _ui_error(res, "The window '%s' could not be shown." % w)
    time.sleep(0.12)
    _highlight_active_window()
    return True


def _window_missing(m):
    """True when the control has no usable on-screen point. Minimized windows report far-off coordinates."""
    left, top, sw, sh = _virtual_screen()
    x = m.get("x")
    y = m.get("y")
    if m.get("offscreen") or x is None or y is None:
        return True
    return x < left - 150 or x > left + sw + 150 or y < top - 150 or y > top + sh + 150


def _ensure_ready(m):
    """Show the window of the control, scroll the control into view, and return fresh data."""
    if not isinstance(m, dict) or not m.get("ref"):
        raise ValueError("The control data is not valid. Find the control again with find_ui.")
    m = dict(m)
    # The helper restores and focuses the window of the control by its window handle, so a changed title does not matter.
    res = _ui_request({"ref": m["ref"], "action": "prepare"})
    if res.get("ok") and isinstance(res.get("target"), dict):
        m.update(res["target"])
        _highlight_active_window()
    elif res.get("notFound"):
        raise ValueError("The control is no longer on screen. Find it again with find_ui.")
    if _window_missing(m):
        # Fallback: restore the window by its title, then prepare again.
        win = str(m.get("window") or "").strip()
        if win and win.lower() not in ("desktop", "all"):
            try:
                _activate_window(win)
                time.sleep(0.15)
                res = _ui_request({"ref": m["ref"], "action": "prepare"})
                if res.get("ok") and isinstance(res.get("target"), dict):
                    m.update(res["target"])
            except ValueError:
                pass
    if _window_missing(m):
        raise ValueError("The %s '%s' is off screen. Open or restore its window first." % (m.get("type") or "control", m.get("name") or "control"))
    return m


def _click_match(m, count=1, button="left"):
    m = _ensure_ready(m)
    _click({"x": int(m.get("x") or 0), "y": int(m.get("y") or 0), "count": count}, str(button or "left"))


def _try_invoke(m):
    try:
        res = _ui_request({"ref": m.get("ref"), "action": "invoke"})
        return bool(res.get("ok") and res.get("performed"))
    except Exception:
        return False


def _get_value(ref):
    try:
        res = _ui_request({"ref": ref, "action": "get_value"})
    except Exception:
        return None
    if res.get("ok") and res.get("performed") and "value" in res:
        return str(res.get("value"))
    return None


def _type_match(m, value, replace=True):
    """Enter text in a field: UI Automation SetValue first, keyboard second. Check the result and retry once."""
    ref = m.get("ref")
    if replace:
        res = _ui_request({"ref": ref, "action": "set_value", "value": value})
        if res.get("ok") and res.get("performed"):
            got = _get_value(ref)
            if got is None or got == value:
                return
    for attempt in range(2):
        try:
            cur = _ref_info(ref) if attempt else m
            cur = _ensure_ready(cur)
            res = _ui_request({"ref": cur.get("ref") or ref, "action": "focus"})
            if not (res.get("ok") and res.get("performed")):
                _click_match(cur, 1, "left")
            time.sleep(0.12)
            if replace:
                _press_keys("ctrl+a")
            else:
                _press_keys("ctrl+end")
            time.sleep(0.05)
            _type_text(value)
            time.sleep(0.15)
            got = _get_value(ref)
            if got is None or got == value or (not replace and got.endswith(value)):
                return
        except Exception:
            if attempt:
                raise
            time.sleep(0.1)
    raise ValueError("The text field '%s' did not keep the text. Check the field and try again." % (m.get("name") or "field"))


def _wait_for(step):
    name = str(step.get("text") or step.get("name") or step.get("query") or "").strip()
    ctype = str(step.get("controlType") or "")
    window = str(step.get("window") or "")
    gone = bool(step.get("gone") or step.get("absent"))
    try:
        timeout = int(float(step.get("timeout") or 8000))
    except Exception:
        timeout = 8000
    timeout = min(max(timeout, 200), 30000)
    deadline = time.time() + timeout / 1000.0
    while True:
        matches = _matches_soft(name, ctype, window)
        if gone and not matches:
            return
        if not gone and matches:
            return
        if time.time() >= deadline:
            where = ("in the window '%s'" % window) if window and window.lower() not in ("all", "desktop", "active", "current") else "on screen"
            what = ("%s '%s'" % (ctype or "control", name)) if name else ("the window '%s'" % window if window else "the control")
            if gone:
                raise ValueError("Timed out after %.1f s: %s is still %s." % (timeout / 1000.0, what, where))
            if name:
                raise ValueError("Timed out after %.1f s. %s" % (timeout / 1000.0, _not_found_message(name, ctype, window)))
            raise ValueError("Timed out after %.1f s: %s did not appear %s." % (timeout / 1000.0, what, where))
        time.sleep(0.3)


ACTIONS = {
    "info": action_info,
    "status": action_status,
    "open_app": action_open_app,
    "open_url": action_open_url,
    "open_folder": action_open_folder,
    "search_files": action_search_files,
    "screenshot": action_screenshot,
    "screen": action_screen,
    "cursor": action_cursor,
    "ui": action_ui,
    "lock": action_lock,
    "volume": action_volume,
    "media": action_media,
}


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in ACTIONS:
        print(json.dumps(fail("Unknown action. Use one of: " + ", ".join(sorted(ACTIONS)))))
        return 0
    try:
        raw = sys.stdin.buffer.read().decode("utf-8", "replace").strip()
        payload = json.loads(raw) if raw else {}
        if not isinstance(payload, dict):
            payload = {}
        result = ACTIONS[sys.argv[1]](payload)
    except Exception as e:
        result = fail(e)
    print(json.dumps(result, ensure_ascii=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
