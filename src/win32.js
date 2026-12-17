// Win32 helper through koffi to put the widget on the desktop: just above
// the wallpaper/icons, behind every app window. If koffi can't load,
// toDesktopLayer returns false.
let api = null, koffi = null;

try {
  koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const WinEventProc = koffi.proto('void __stdcall WinEventProc(intptr hook, uint32 event, intptr hwnd, long obj, long child, uint32 thread, uint32 time)');
  api = {
    SetWindowPos: user32.func('bool __stdcall SetWindowPos(intptr hWnd, intptr after, int x, int y, int cx, int cy, uint flags)'),
    FindWindowW: user32.func('intptr __stdcall FindWindowW(str16 cls, str16 title)'),
    GetWindow: user32.func('intptr __stdcall GetWindow(intptr hWnd, uint cmd)'),
    GetClassNameW: user32.func('int __stdcall GetClassNameW(intptr hWnd, _Out_ uint16_t *buf, int max)'),
    SetWinEventHook: user32.func('intptr __stdcall SetWinEventHook(uint32 min, uint32 max, intptr mod, WinEventProc *cb, uint32 pid, uint32 tid, uint32 flags)'),
    WinEventProcPtr: koffi.pointer(WinEventProc),
  };
} catch (e) {
  console.warn('koffi unavailable:', e.message);
}

// Calls fn(activeHwnd) whenever the active window changes (another app clicked, "Show
// desktop", windows restored...). fn runs later from the event loop, never
// inside the native callback, so native calls are never nested.
let hookCb = null; // kept referenced so it isn't garbage-collected
function onActiveWindowChange(fn) {
  if (!api || hookCb) return;
  const EVENT_SYSTEM_FOREGROUND = 3, WINEVENT_OUTOFCONTEXT = 0;
  hookCb = koffi.register((_hook, _event, hwnd) => { setTimeout(() => fn(BigInt(hwnd)), 60); }, api.WinEventProcPtr);
  api.SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, 0, hookCb, 0, 0, WINEVENT_OUTOFCONTEXT);
}

const HWND_TOP = 0;
const GW_HWNDPREV = 3;
const SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10;

const hwndOf = (win) => win.getNativeWindowHandle().readBigUInt64LE(0);

function className(h) {
  const buf = new Uint16Array(64);
  const n = api.GetClassNameW(h, buf, 64);
  return String.fromCharCode(...buf.slice(0, n));
}

// The desktop is Progman plus WorkerW windows (wallpaper). Normally they're at
// the bottom of the window stack, but "Show desktop" on Windows 11 lifts them
// above every app. Either way, place the widget right above them, so it's
// behind the apps normally and still visible on a shown desktop.
// Windows can call back into the app while SetWindowPos runs; a second native
// call made from inside the first crashes, so never nest them.
let busy = false;
function toDesktopLayer(win) {
  if (!api) return false;
  if (busy) return true;
  busy = true;
  try {
    const me = BigInt(hwndOf(win));
    let desk = BigInt(api.FindWindowW('Progman', null));
    if (!desk) return false;
    // Climb over WorkerW windows sitting just above Progman.
    for (let prev = BigInt(api.GetWindow(desk, GW_HWNDPREV)); prev && className(prev) === 'WorkerW'; prev = BigInt(api.GetWindow(prev, GW_HWNDPREV))) desk = prev;
    const above = BigInt(api.GetWindow(desk, GW_HWNDPREV)); // first window above the desktop
    if (above === me) return true; // already there
    // "Insert after X" = place just below X, i.e. just above the desktop.
    return api.SetWindowPos(me, above || HWND_TOP, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
  } finally {
    busy = false;
  }
}

module.exports = { toDesktopLayer, onActiveWindowChange, hwndOf: (win) => BigInt(hwndOf(win)), available: () => !!api };
