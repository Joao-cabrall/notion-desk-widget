// Main process: windows, tray, menu, settings and all Notion calls.
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, Tray, nativeImage, powerMonitor, screen, shell, systemPreferences } = require('electron');
const os = require('os');
const path = require('path');
const backdrop = require('./backdrop');
const notion = require('./notion');
const store = require('./store');
const win32 = require('./win32');

// Windows 11 is build 22000+; only it supports Electron's acrylic material.
const IS_WIN11 = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 22000;
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const REFRESH_MS = 5 * 60 * 1000;
const MARGIN = 16;

// Look = { blur, opacity }: opacity (0-100) is how solid the card's tint is.
// How the background is drawn:
//  'acrylic' - Windows 11 acrylic blur (blur on)
//  'clear'   - transparent window, no blur (blur off, and Windows 10)
// Electron can't switch acrylic off on a live window, so turning blur on/off
// recreates the window.
const materialFor = (s) => (IS_WIN11 && s.blur ? 'acrylic' : 'clear');
let material;

// The saved look (⋯ → Transparency) is for the desktop. Over your apps (tray,
// shortcut) the widget is blurred, like the "Low" preset, so it stays readable
// over busy windows. Picking a transparency while it's over apps shows it until
// the widget goes back to the desktop.
const FRONT_LOOK = { blur: true, opacity: 60 };
let frontLook = null; // a transparency picked while over apps
const look = () => {
  const s = store.get();
  if (s.place !== 'front') return { blur: s.blur, opacity: s.opacity };
  return frontLook || (IS_WIN11 ? FRONT_LOOK : { blur: false, opacity: Math.max(s.opacity, 75) });
};

// Transparency presets in the ⋯ menu.
const PRESETS = [
  { label: 'Low', blur: true, opacity: 60 },
  { label: 'Medium', blur: true, opacity: 20 },
  { label: 'High', blur: false, opacity: 55 },
  { label: 'Transparent', blur: false, opacity: 10 },
];

let widget = null, setup = null, newTask = null, tray = null, timer = null, quitting = false;
let lastData = null; // last tasks/debts sent, for a re-created window

// Date and time fields in pt-PT (dd/mm/aaaa, 24 h), whatever the Windows language.
app.commandLine.appendSwitch('lang', 'pt-PT');

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => showWidget());

// ---------- Widget window ----------

// inFront: show it above other windows (when the user just acted on it);
// otherwise show it quietly (at start-up).
// Windows being replaced (blur switched): closed as soon as the newest window
// is on screen. A set, so pressing the shortcut again mid-swap can't leave an
// old window behind.
const retired = new Set();

// inFront: show it above other windows; stayHidden: keep it hidden (it replaces
// a hidden one).
function createWidget(inFront = false, stayHidden = false) {
  const s = store.get();
  const b = s.bounds || cornerBounds('top-right', { width: 340, height: 430 });
  material = materialFor(look());
  const win = widget = new BrowserWindow({
    ...b,
    minWidth: 280, minHeight: 300,
    frame: false,
    resizable: true,
    title: 'Notion Desk Widget',
    skipTaskbar: true, // only the tray icon, no taskbar button
    show: false,
    icon: ICON,
    // Blur: a normal (non-transparent) acrylic window, so Windows 11 rounds its
    // corners itself. No blur: a transparent window; the page draws 22px corners.
    ...(material === 'acrylic' ? { backgroundMaterial: 'acrylic', backgroundColor: '#00000000' } : { transparent: true }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.once('did-finish-load', () => {
    if (lastData) send('data', lastData); // a re-created window shows the list at once
    refresh();
    if (lastBackdrop) send('backdrop', lastBackdrop);
    backdropSoon();
  });
  let isReady = false;
  const ready = () => {
    clearTimeout(readyT);
    if (isReady || win.isDestroyed()) return;
    isReady = true;
    if (widget !== win) { win.destroy(); return; } // a newer window took over
    if (stayHidden) { /* stays hidden */ } else if (inFront) { win.show(); win.focus(); } else win.showInactive();
    applyPlace();
    for (const w of retired) if (w !== win && !w.isDestroyed()) w.destroy();
    retired.clear();
  };
  win.once('ready-to-show', ready);
  const readyT = setTimeout(ready, 3000); // in case Electron never says it's ready

  // "Show desktop" (Win+D / three-finger swipe down) minimises every window.
  // The widget isn't minimised that way: bring it straight back in its place
  // (on the desktop, or in front). The Minimize menu item hides it instead.
  win.on('minimize', () => setTimeout(() => {
    if (win.isDestroyed()) return;
    win.restore();
    applyPlace();
  }, 150));

  // On the desktop: after you click it and then click another window, it goes
  // back down onto the desktop (instead of floating between apps).
  win.on('blur', () => { if (store.get().place === 'desktop') setTimeout(applyPlace, 0); });

  // Remember position and size (debounced).
  let saveT;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set({ bounds: win.getBounds() }), 400); };
  win.on('moved', save);
  win.on('resized', save);
  win.on('moved', backdropSoon);
  win.on('resized', backdropSoon);
  // Alt+F4 only hides it; Quit is in
  // the ⋯ menu and the tray. The tray icon brings it back.
  win.on('close', (e) => { if (!quitting && widget === win) { e.preventDefault(); win.hide(); } });
  win.on('closed', () => { if (widget === win) widget = null; });
}

// Where the widget lives (saved between runs):
//  'desktop' - on the wallpaper, behind every app (⤓ button)
//  'front'   - above every app, even when you click them (opened from the tray)
// See-through mode (no blur, under 50 %): the page picks dark or white text
// from how bright the backdrop is (see backdrop.js).
const seeThrough = () => materialFor(look()) === 'clear' && look().opacity < 50;
let lastBackdrop = null, measuring = false, backdropT;
async function checkBackdrop() {
  if (measuring || !seeThrough() || !widget || widget.isDestroyed() || !widget.isVisible()) return;
  measuring = true;
  try {
    const b = await backdrop.measure(widget, lastBackdrop);
    if (b && b !== lastBackdrop) { lastBackdrop = b; send('backdrop', b); }
  } catch (e) { console.warn('backdrop:', e.message); }
  finally { measuring = false; }
}
function backdropSoon() { clearTimeout(backdropT); backdropT = setTimeout(checkBackdrop, 500); }

function applyPlace() {
  backdropSoon();
  if (!widget || widget.isDestroyed()) return;
  if (store.get().place === 'front') {
    widget.setAlwaysOnTop(true, 'floating');
  } else {
    widget.setAlwaysOnTop(false);
    win32.toDesktopLayer(widget);
  }
}

// Draw the current look(). Blur switched on/off needs a new window: it opens
// in the same place and the old one goes once the new one is showing (so the
// widget doesn't blink). Returns true if the window was replaced.
function applyLook(inFront, then) {
  backdropSoon();
  if (!widget || widget.isDestroyed()) return false;
  if (materialFor(look()) === material) { pushSettings(); return false; }
  const shown = widget.isVisible() || retired.size > 0;
  retired.add(widget);
  createWidget(inFront, !shown && !inFront);
  if (then) widget.webContents.once('did-finish-load', then);
  return true;
}

// ⤓ button / shortcut: put the widget on the desktop, in the desktop look.
function toDesktop() {
  store.set({ place: 'desktop' });
  frontLook = null;
  if (!applyLook(false)) applyPlace();
}

// Transparency picked (menu or Custom panel): it's the desktop look. Over apps
// it also shows now, until the widget goes back to the desktop.
function setLook(l) {
  const blur = !!l.blur;
  const opacity = Math.max(0, Math.min(100, Math.round(Number(l.opacity) || 0)));
  store.set({ blur, opacity });
  if (store.get().place === 'front') frontLook = { blur, opacity };
  applyLook(true, l.reopen ? () => send('open-look') : null);
}

// Tray icon / second launch / shortcut: bring the widget in front of every
// app, blurred.
function showWidget() {
  if (store.get().place !== 'front') frontLook = null;
  store.set({ place: 'front' });
  if (!widget || widget.isDestroyed()) return createWidget(true);
  if (applyLook(true)) return; // blur switched: the new window shows itself in front
  if (widget.isMinimized()) widget.restore();
  widget.show();
  applyPlace();
  widget.focus();
}

// Keyboard shortcut (⋯ → Keyboard shortcut…): in front of the apps <-> on the desktop.
// "In front" is where you see it: kept over apps, or just showing over them
// (e.g. after you clicked it), so the shortcut always sends it back then.
function toggleWidget() {
  // Mid-swap the new window isn't on screen yet: go by where it's going.
  if (retired.size > 0) return store.get().place === 'front' ? toDesktop() : showWidget();
  const shown = widget && !widget.isDestroyed() && widget.isVisible();
  if (shown && (store.get().place === 'front' || win32.overApps(widget))) toDesktop();
  else showWidget();
}

// Register a shortcut for the whole of Windows. False if another app has it.
function registerHotkey(accel) {
  globalShortcut.unregisterAll();
  try { return globalShortcut.register(accel, toggleWidget); }
  catch { return false; } // not a valid shortcut
}

// What the shortcut panel may save: modifiers + one key, with Ctrl, Alt or Win
// in it (an F-key may go alone), so it can't steal ordinary typing.
const HOTKEY_RE = /^(?=.*(Ctrl|Alt|Super)\+|(Shift\+)?F\d)((Ctrl|Alt|Shift|Super)\+)*([A-Z0-9]|F\d{1,2}|num\d|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|Delete)$/;

// Minimize (⋯ menu / tray menu): hide until the tray icon is clicked.
function minimizeWidget() {
  if (widget && !widget.isDestroyed()) widget.hide();
}

// Bounds for a corner of the display the widget is on.
function cornerBounds(corner, size) {
  const disp = widget ? screen.getDisplayMatching(widget.getBounds()) : screen.getPrimaryDisplay();
  const wa = disp.workArea;
  const x = wa.x + wa.width - size.width - MARGIN;
  const y = corner === 'top-right' ? wa.y + MARGIN : wa.y + wa.height - size.height - MARGIN;
  return { x, y, width: size.width, height: size.height };
}

function snap(corner) {
  const { width, height } = widget.getBounds();
  widget.setBounds(cornerBounds(corner, { width, height }));
  store.set({ bounds: widget.getBounds() });
}

function send(channel, payload) {
  if (widget && !widget.isDestroyed()) widget.webContents.send(channel, payload);
}

// Settings the renderer needs to draw itself.
const viewSettings = () => {
  const s = store.get();
  const l = look();
  return { tab: s.tab, context: s.context, hotkey: s.hotkey, opacity: l.opacity, blur: l.blur, canBlur: IS_WIN11, material, accent: '#' + (systemPreferences.getAccentColor?.() || '0078d4ff').slice(0, 6) };
};

// ---------- Data ----------

let loading = false;
async function refresh() {
  const token = await store.getToken();
  if (!token) return openSetup();
  if (loading) return;
  loading = true;
  send('loading', true);
  try {
    const [tasks, debts] = await Promise.all([notion.getTasks(token), notion.getDebts(token)]);
    lastData = { tasks, debts, updated: Date.now() };
    send('data', lastData);
  } catch (e) {
    send('error', { code: e.code || 'api', message: e.message });
  } finally {
    loading = false;
    send('loading', false);
  }
}

// Pending "complete" calls, so an Undo waits for its Done to land first.
const pending = new Map();

ipcMain.handle('complete-task', async (_e, id) => {
  const p = notion.completeTask(await store.getToken(), id);
  pending.set(id, p);
  try { await p; return { ok: true }; }
  catch (e) { return { ok: false, message: e.message }; }
  finally { if (pending.get(id) === p) pending.delete(id); }
});

// ---------- New task / Edit task window ----------

// Projects offered in the window; the page gets each one's name and a key
// (its place in this list), and main turns the key back into the page id.
let projects = [];
let editing = null; // the task open in Edit task: { id, url, project, hasMoreProjects }

// target: { context } for a new task, or { id } to edit one.
function openTaskWindow(target) {
  newTask?.destroy(); // one at a time: a new click replaces it
  editing = null;
  newTask = new BrowserWindow({
    width: 490, // the Due row (Today, Tomorrow, date, time) fits on one line
    height: target.id ? 625 : 560, resizable: false, maximizable: false, minimizable: false,
    title: target.id ? 'Edit task' : 'New task', icon: ICON, autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  const win = newTask;
  win.target = target;
  win.loadFile(path.join(__dirname, 'renderer', 'task.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { if (newTask === win) { newTask = null; editing = null; } });
}
const PAGE_ID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
ipcMain.on('open-new-task', (_e, context) => openTaskWindow({ context: ['Work', 'Personal'].includes(context) ? context : '' }));
ipcMain.on('open-edit-task', (_e, id) => { if (PAGE_ID.test(String(id))) openTaskWindow({ id: String(id) }); });

ipcMain.handle('new-task-info', async () => {
  const target = newTask?.target || {};
  const token = await store.getToken();
  try {
    projects = await notion.getProjects(token);
    let task = null;
    if (target.id) {
      const t = await notion.getTask(token, target.id);
      editing = { id: target.id, url: t.url, project: t.project, hasMoreProjects: t.hasMoreProjects };
      // Its project may be Done (not in the list): add it so it shows.
      if (t.project && !projects.some((p) => p.id === t.project)) {
        const p = await notion.getTask(token, t.project).catch(() => null);
        projects.push({ id: t.project, name: p?.name || 'Project', context: null });
      }
      const key = projects.findIndex((p) => p.id === t.project);
      const { url, project, hasMoreProjects, ...form } = t;
      task = { ...form, project: key < 0 ? '' : String(key) };
    }
    return { edit: !!target.id, context: target.context || '', task,
      projects: projects.map((p, key) => ({ key, name: p.name, context: p.context })) };
  } catch (e) { return { edit: !!target.id, context: target.context || '', projects: [], error: e.message, failed: !!target.id }; }
});

// Edit task: open the page in Notion (the button in the window).
ipcMain.on('open-task-in-notion', () => {
  if (!editing?.url || !/^https:\/\/(www\.|app\.)?notion\.(so|com)\//.test(editing.url)) return;
  const hasApp = !!app.getApplicationNameForProtocol('notion://');
  shell.openExternal(hasApp ? editing.url.replace(/^https:/, 'notion:') : editing.url);
});

// Add (new) or Save (edit).
ipcMain.handle('save-task', async (_e, t) => {
  const name = String(t?.name || '').trim().slice(0, 2000);
  if (!name) return { ok: false, message: 'Give the task a name.' };
  const pick = (v, allowed) => (allowed.includes(v) ? v : null);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(t.due || '') ? t.due : null;
  const time = day && /^\d{2}:\d{2}$/.test(t.time || '') ? t.time : null;
  const project = t.project === '' || t.project == null ? null : projects[Number(t.project)]?.id || null;
  const fields = {
    name,
    due: day && time ? `${day}T${time}` : day,
    context: pick(t.context, ['Work', 'Personal']),
    priority: pick(t.priority, ['High', 'Medium', 'Low']),
    done: pick(t.done, ['Not started', 'In progress', 'Done']),
    status: pick(t.status, ['Inbox', 'To do', 'Doing', 'Done']),
    project,
    notes: String(t.notes || '').trim().slice(0, 2000),
  };
  try {
    const token = await store.getToken();
    if (editing) {
      await notion.updateTask(token, editing.id, fields, editing.hasMoreProjects && project === editing.project);
      newTask?.close();
      refresh(); // its place, date or Done may have changed
    } else {
      const task = await notion.createTask(token, fields);
      newTask?.close();
      if (fields.done !== 'Done') send('task-added', task); // the widget lists tasks not Done only
    }
    return { ok: true };
  } catch (e) { return { ok: false, message: e.message }; }
});

ipcMain.handle('undo-task', async (_e, id, status) => {
  try {
    await pending.get(id)?.catch(() => {});
    await notion.reopenTask(await store.getToken(), id, status === 'Done' ? 'To do' : status);
    refresh();
    return { ok: true };
  } catch (e) { return { ok: false, message: e.message }; }
});

// Open a Notion page in the desktop app if installed, else the browser.
ipcMain.on('open-page', (_e, url) => {
  if (!/^https:\/\/(www\.|app\.)?notion\.(so|com)\//.test(url)) return;
  const hasApp = !!app.getApplicationNameForProtocol('notion://');
  shell.openExternal(hasApp ? url.replace(/^https:/, 'notion:') : url);
});

ipcMain.handle('settings', () => viewSettings());
ipcMain.on('set-tab', (_e, tab) => store.set({ tab }));
ipcMain.on('set-context', (_e, context) => store.set({ context }));
ipcMain.on('refresh', () => refresh());
ipcMain.on('menu', () => buildMenu().popup({ window: widget }));
ipcMain.on('set-look', (_e, look) => setLook(look));
ipcMain.on('to-desktop', () => toDesktop());

// Shortcut panel: pause the current shortcut while you press keys, so pressing
// it there doesn't move the widget; put it back when the panel closes.
ipcMain.on('hotkey-edit', (_e, editing) => (editing ? globalShortcut.unregisterAll() : registerHotkey(store.get().hotkey)));
ipcMain.handle('set-hotkey', (_e, accel) => {
  accel = String(accel || '');
  if (!HOTKEY_RE.test(accel)) return { ok: false, message: 'Use Ctrl, Alt or Win with a letter, number or F-key.' };
  // (If it fails, the old one comes back when the panel closes.)
  if (!registerHotkey(accel)) return { ok: false, message: `${accel.replace('Super', 'Win')} is taken by another app. Try another.` };
  store.set({ hotkey: accel });
  tray.setContextMenu(trayMenu()); // shows the new shortcut
  pushSettings();
  return { ok: true };
});

// ---------- ⋯ menu and tray ----------

function buildMenu() {
  const s = store.get();
  return Menu.buildFromTemplate([
    { label: 'Transparency', submenu: [
      { label: 'On the desktop (over apps it blurs)', enabled: false },
      ...PRESETS.map((p) => ({
        label: p.label, type: 'radio', checked: look().blur === p.blur && look().opacity === p.opacity,
        click: () => setLook(p),
      })),
      { type: 'separator' },
      { label: 'Custom…', click: () => send('open-look') }, // slider panel in the widget
    ] },
    { label: 'Snap to top-right', click: () => snap('top-right') },
    { label: 'Snap to bottom-right', click: () => snap('bottom-right') },
    { type: 'separator' },
    { label: 'Keyboard shortcut…', accelerator: s.hotkey, registerAccelerator: false, click: () => send('open-hotkey') },
    { label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }) },
    { label: 'Change Notion token…', click: openSetup },
    { label: 'Refresh', click: refresh },
    { type: 'separator' },
    { label: 'Minimize', click: minimizeWidget },
    { label: 'Quit', click: () => app.quit() },
  ]);
}

const pushSettings = () => send('settings', viewSettings());

function createTray() {
  // Tray icon: an .ico with every size, drawn sharp for each (see scripts/make-icon.js).
  tray = new Tray(path.join(__dirname, 'tray', 'tray.ico'));
  tray.setToolTip('Notion Desk Widget');
  tray.setContextMenu(trayMenu());
  tray.on('click', showWidget);
}

const trayMenu = () => Menu.buildFromTemplate([
  { label: 'Show', accelerator: store.get().hotkey, registerAccelerator: false, click: showWidget },
  { label: 'Minimize', click: minimizeWidget },
  { label: 'Refresh', click: refresh },
  { type: 'separator' },
  { label: 'Quit', click: () => app.quit() },
]);

// ---------- First-run / change-token window ----------

function openSetup() {
  if (setup) return setup.focus();
  setup = new BrowserWindow({
    width: 420, height: 300, resizable: false, maximizable: false, minimizable: false,
    title: 'Notion token', icon: ICON, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  setup.loadFile(path.join(__dirname, 'renderer', 'setup.html'));
  setup.on('closed', async () => {
    setup = null;
    if (!(await store.getToken())) app.quit(); // nothing to show without a token
  });
}

// Check the token with Notion, then store it encrypted.
ipcMain.handle('save-token', async (_e, token) => {
  token = String(token || '').trim();
  if (!token) return { ok: false, message: 'Paste your integration secret.' };
  try {
    await notion.checkToken(token);
    await store.setToken(token);
    setup?.close();
    refresh();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e.code === 'auth' ? 'Notion rejected this secret. Copy it again from your connection page.' : e.message };
  }
});

// ---------- Start ----------

app.whenReady().then(() => {
  createWidget();
  createTray();
  // On the desktop: follow the desktop whenever the active window changes
  // (Show desktop lifts the desktop above all apps; restoring puts it back).
  // (Not when the widget itself became active: it stays up until you click away.)
  win32.onActiveWindowChange((active) => {
    if (store.get().place === 'desktop' && widget?.isVisible() && active !== win32.hwndOf(widget)) applyPlace();
  });
  const { hotkey } = store.get();
  if (!registerHotkey(hotkey)) console.warn(hotkey + ' is already used by another app');
  timer = setInterval(refresh, REFRESH_MS);
  setInterval(checkBackdrop, 10 * 1000); // apps behind it change too
  powerMonitor.on('resume', () => setTimeout(refresh, 5000)); // give Wi-Fi a moment after wake
  systemPreferences.on?.('accent-color-changed', pushSettings);
});

app.on('window-all-closed', (e) => e.preventDefault?.()); // keep running in the tray
app.on('before-quit', () => { quitting = true; clearInterval(timer); });
app.on('will-quit', () => globalShortcut.unregisterAll());
