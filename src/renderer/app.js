// Widget page: draws the list and talks to main through window.api.
const $ = (id) => document.getElementById(id);
const TITLES = { all: 'All', tasks: 'Tasks', debts: 'Debts' };
let view = {}; // settings from main (opacity, blur, material, …)
const euro = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' });

let state = { tasks: [], debts: [] };
let tab = 'all';
let ctx = 'both'; // both | work | personal
const CTX = { work: 'Work', personal: 'Personal' };
let undoItem = null, undoTimer = null;

// ---------- Dates ----------

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// "2026-12-18" or "2026-12-18T09:00:00.000+00:00" -> local Date at midnight
function parseDay(iso) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

// Right-hand date label and its style.
function whenLabel(iso) {
  if (!iso) return { text: '', cls: '' };
  const day = parseDay(iso);
  const diff = Math.round((day - startOfDay(new Date())) / 864e5);
  if (diff < 0) return { text: `${-diff}d late`, cls: 'late' };
  if (diff === 0) return { text: 'Today', cls: 'today' };
  if (diff === 1) return { text: 'Tomorrow', cls: '' };
  if (diff < 7) return { text: day.toLocaleDateString('en-GB', { weekday: 'long' }), cls: '' };
  const year = day.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined;
  return { text: day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year }), cls: '' };
}

// ---------- Rendering ----------

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function visibleItems() {
  // Tasks tab: filtered by Work / Personal (tasks without a Context show only under Both).
  if (tab === 'tasks') return ctx === 'both' ? state.tasks : state.tasks.filter((t) => t.context === CTX[ctx]);
  if (tab === 'debts') return state.debts;
  // All: every task and debt mixed by date, no date last.
  return [...state.tasks, ...state.debts].sort((a, b) =>
    (a.date ? 0 : 1) - (b.date ? 0 : 1) || (a.date || '').localeCompare(b.date || ''));
}

function row(item) {
  const li = el('li', 'row');
  li.dataset.id = item.id;

  if (item.kind === 'task') {
    const tick = el('button', 'tick');
    tick.title = 'Mark as done';
    tick.onclick = () => complete(item, li, tick);
    li.append(tick);
  } else {
    const owedToMe = item.type === 'Owed to me';
    li.append(el('span', `badge ${owedToMe ? 'in' : 'out'}`, owedToMe ? '↓' : '↑'));
  }

  const mid = el('div', 'mid');
  const name = el('button', 'name');
  if (item.high) name.append(el('span', 'prio', '!'));
  name.append(item.name);
  name.title = item.name;
  name.onclick = () => window.api.openPage(item.url);
  mid.append(name);
  if (tab === 'all') mid.append(el('div', 'kind', item.kind === 'task' ? 'Task' : item.type));
  li.append(mid);

  const right = el('div', 'right');
  if (item.kind === 'debt') right.append(el('div', 'amount', euro.format(item.amount)));
  const w = whenLabel(item.date);
  right.append(el('div', `when ${w.cls}`, w.text));
  li.append(right);
  return li;
}

function render() {
  $('title').textContent = TITLES[tab];
  $('today').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  document.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('.ctx button').forEach((b) => b.classList.toggle('on', b.dataset.ctx === ctx));
  $('ctx').hidden = tab !== 'tasks'; // Work / Personal only on the Tasks tab
  const items = visibleItems();
  $('list').replaceChildren(...items.map(row));
  $('empty').hidden = items.length > 0 || !state.updated;
}

function applySettings(s) {
  view = s;
  applyOpacity(s.opacity);
  document.documentElement.style.setProperty('--accent', s.accent);
  $('desk').title = `Send to desktop (${s.hotkey.replace('Super', 'Win')} brings it back)`;
}

// Card tint + text outline for an opacity (0-100). Without blur and with a
// light tint, letters get an outline so they stay readable.
// See-through (no blur, under 50 %): the text colour follows what's behind
// the widget (dark text on a light backdrop, white text on a dark one), as
// main measures it. Otherwise it follows the Windows light/dark setting.
let backdrop = null; // 'light' | 'dark' | null (not measured)
function applyOpacity(opacity) {
  const outline = view.material === 'clear' && opacity < 50;
  document.body.className = `${view.material}${outline ? ' outline' : ''}${outline && backdrop ? ` on-${backdrop}` : ''}`;
  document.documentElement.style.setProperty('--alpha', opacity / 100);
}
window.api.onBackdrop((b) => { backdrop = b; applyOpacity(view.opacity); });

// ---------- Custom transparency panel ----------

function openLook() {
  $('look-opacity').value = view.opacity;
  $('look-val').textContent = `${view.opacity}%`;
  $('look-blur').checked = view.blur;
  $('look-blur-row').hidden = !view.canBlur; // no blur on Windows 10
  $('look').hidden = false;
}

const lookValue = () => ({ opacity: Number($('look-opacity').value), blur: $('look-blur').checked });

$('look-opacity').oninput = () => { // live preview while dragging
  $('look-val').textContent = `${$('look-opacity').value}%`;
  applyOpacity(Number($('look-opacity').value));
};
$('look-opacity').onchange = () => window.api.setLook(lookValue());
$('look-blur').onchange = () => window.api.setLook({ ...lookValue(), reopen: true }); // window is recreated
$('look-done').onclick = () => { $('look').hidden = true; };
window.api.onOpenLook(openLook);

// ---------- Keyboard shortcut panel ----------

const DEFAULT_HOTKEY = 'Ctrl+Alt+N';
const NAMED = { Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete' };
let newHotkey = null;

// A key press -> Electron shortcut text like "Alt+N" (by key position, so
// it's the same whatever keyboard layout is active).
function hotkeyOf(e) {
  const c = e.code;
  const key = /^Key[A-Z]$/.test(c) ? c.slice(3)
    : /^Digit\d$/.test(c) ? c.slice(5)
    : /^Numpad\d$/.test(c) ? 'num' + c.slice(6)
    : /^F\d{1,2}$/.test(c) ? c
    : NAMED[c];
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
  return { mods, key, text: [...mods, key].filter(Boolean).join('+').replace('Super', 'Win') };
}

function showHotkey(accel, msg = '', bad = false) {
  newHotkey = accel;
  $('keys-box').textContent = accel ? accel.replace('Super', 'Win') : 'Press keys…';
  $('keys-msg').textContent = msg;
  $('keys-msg').classList.toggle('bad', bad);
  $('keys-save').disabled = !accel || accel === view.hotkey;
}

function openHotkey() {
  window.api.editHotkey(true); // so pressing the current one here doesn't move the widget
  showHotkey(view.hotkey, 'Press the new keys, e.g. Alt+N.');
  $('keys').hidden = false;
}
function closeHotkey() {
  $('keys').hidden = true;
  window.api.editHotkey(false);
}

document.addEventListener('keydown', (e) => {
  if ($('keys').hidden) return;
  e.preventDefault();
  if (e.key === 'Escape') return closeHotkey();
  const k = hotkeyOf(e);
  if (!k.key) return showHotkey(null, k.mods.length ? `${k.text}+…` : 'Press the new keys, e.g. Alt+N.');
  if (!k.mods.some((m) => m !== 'Shift') && !/^F\d/.test(k.key)) return showHotkey(null, `Add Ctrl or Alt to ${k.text}.`, true);
  showHotkey(k.text.replace('Win', 'Super'));
}, true);

$('keys-save').onclick = async () => {
  const res = await window.api.setHotkey(newHotkey);
  if (res.ok) closeHotkey(); // main sends the new settings
  else showHotkey(null, res.message, true);
};
$('keys-default').onclick = () => showHotkey(DEFAULT_HOTKEY);
$('keys-cancel').onclick = closeHotkey;
window.addEventListener('blur', () => { if (!$('keys').hidden) closeHotkey(); }); // clicked away: keep the old one
window.api.onOpenHotkey(openHotkey);

// ---------- New task ----------

const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Pill groups: one choice each.
function choose(group, value) {
  group.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.v === value));
}
const chosen = (group) => group.querySelector('.chip.on')?.dataset.v || '';

function openNew() {
  $('new').reset();
  $('new-error').hidden = true;
  markDueChips();
  choose($('new-ctx'), tab === 'tasks' ? CTX[ctx] || '' : ''); // start with the filter you're looking at
  choose($('new-prio'), '');
  $('new').hidden = false;
  $('new-name').focus();
}
const closeNew = () => { $('new').hidden = true; };

// Today / Tomorrow fill the date; highlighted when they match it.
function markDueChips() {
  document.querySelectorAll('[data-due]').forEach((c) => {
    const d = new Date(); d.setDate(d.getDate() + Number(c.dataset.due));
    c.classList.toggle('on', $('new-due').value === isoDay(d));
  });
}
document.querySelectorAll('[data-due]').forEach((c) => {
  c.onclick = () => {
    const d = new Date(); d.setDate(d.getDate() + Number(c.dataset.due));
    $('new-due').value = c.classList.contains('on') ? '' : isoDay(d); // click again to clear
    markDueChips();
  };
});
$('new-due').oninput = markDueChips;
['new-ctx', 'new-prio'].forEach((id) => {
  $(id).querySelectorAll('.chip').forEach((c) => { c.onclick = () => choose($(id), c.dataset.v); });
});

$('new').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('new-name').value.trim();
  if (!name) { $('new-name').focus(); return; }
  $('new-save').disabled = true;
  const res = await window.api.createTask({
    name, due: $('new-due').value, context: chosen($('new-ctx')),
    priority: chosen($('new-prio')), notes: $('new-notes').value,
  });
  $('new-save').disabled = false;
  if (!res.ok) { $('new-error').textContent = res.message; $('new-error').hidden = false; return; }
  closeNew();
  restore(res.task); // show it right away, sorted by date
};
$('new-cancel').onclick = closeNew;
$('new').onkeydown = (e) => { if (e.key === 'Escape') closeNew(); };
$('add').onclick = () => ($('new').hidden ? openNew() : closeNew());

// ---------- Tick + Undo ----------

async function complete(item, li, tick) {
  tick.classList.add('done');
  tick.disabled = true;
  li.classList.add('gone');
  setTimeout(() => {
    state.tasks = state.tasks.filter((t) => t.id !== item.id);
    render();
  }, 250);
  showUndo(item);

  const res = await window.api.completeTask(item.id);
  if (!res.ok) {
    // Put it back and tell the user.
    hideUndo();
    restore(item);
    showError(`Couldn't mark it done: ${res.message}`);
  }
}

function restore(item) {
  if (!state.tasks.some((t) => t.id === item.id)) state.tasks.push(item);
  state.tasks.sort((a, b) => (a.date ? 0 : 1) - (b.date ? 0 : 1) || (a.date || '').localeCompare(b.date || ''));
  render();
}

function showUndo(item) {
  undoItem = item;
  $('toast').hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, 7000);
}

function hideUndo() {
  $('toast').hidden = true;
  undoItem = null;
}

$('undo').onclick = async () => {
  const item = undoItem;
  if (!item) return;
  hideUndo();
  restore(item);
  const res = await window.api.undoTask(item.id, item.status);
  if (!res.ok) showError(`Couldn't undo: ${res.message}`);
};

// ---------- Errors / loading ----------

function showError(msg) {
  $('error-msg').textContent = msg;
  $('error').hidden = false;
}

$('retry').onclick = () => { $('error').hidden = true; window.api.refresh(); };

// ---------- Wiring ----------

document.querySelectorAll('.seg button').forEach((b) => {
  b.onclick = () => { tab = b.dataset.tab; window.api.setTab(tab); render(); };
});
document.querySelectorAll('.ctx button').forEach((b) => {
  b.onclick = () => { ctx = b.dataset.ctx; window.api.setContext(ctx); render(); };
});
$('refresh').onclick = () => window.api.refresh();
$('more').onclick = () => window.api.menu();
$('desk').onclick = () => window.api.toDesktop();

window.api.onData((d) => {
  state = d;
  // Keep a just-ticked task hidden while its Undo is still offered.
  if (undoItem) state.tasks = state.tasks.filter((t) => t.id !== undoItem.id);
  $('error').hidden = true;
  const t = new Date(d.updated);
  $('updated').textContent = `Updated ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  render();
});
window.api.onError((e) => showError(e.message));
window.api.onLoading((on) => $('refresh').classList.toggle('spin', on));
window.api.onSettings(applySettings);

window.api.settings().then((s) => {
  tab = s.tab;
  ctx = s.context || 'both';
  applySettings(s);
  render();
});

// Redraw date labels after midnight.
setInterval(render, 60 * 1000);
