// UI regression checks for the problems found so far. Read-only: it opens
// windows and looks, but never adds, ticks or changes tasks.
//
//   npx electron . --remote-debugging-port=9334 [--user-data-dir=<test copy>]
//   node scripts/ui-check.js [screenshot folder] [--user-data-dir=<test copy>]
//
// (While the installed widget runs, start the dev copy with its own
// --user-data-dir, and pass the same one here.) Then, for the shortcut:
//   powershell -File scripts/hotkey-check.ps1 -Title 'Notion Desk Widget' -Key N
const fs = require('fs');
const path = require('path');
const PORT = 9334;
const profile = process.argv.find((a) => a.startsWith('--user-data-dir='));
const shots = process.argv.slice(2).find((a) => !a.startsWith('--'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- CDP ----------

async function page(file, timeout = 10000) {
  for (const t0 = Date.now(); Date.now() - t0 < timeout; await sleep(300)) {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    // Several matches while a window is being replaced: use one that answers.
    for (const p of list.filter((x) => x.type === 'page' && x.url.endsWith(file))) {
      try {
        const c = await connect(p.webSocketDebuggerUrl);
        await c.eval(`while (document.readyState !== 'complete' || !document.body) await new Promise((r) => setTimeout(r, 100)); return 1;`);
        await sleep(300); // its script asks main for what to show
        return c;
      } catch { /* closing: try the next */ }
    }
  }
  throw new Error(`${file} didn't open`);
}
// Close a small window and wait until it's gone.
async function shut(p, file) {
  await p.eval(`window.close(); return 1;`).catch(() => {});
  p.close();
  for (let i = 0; i < 30; i++) {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    if (!list.some((x) => x.type === 'page' && x.url.endsWith(file))) return;
    await sleep(200);
  }
}
async function connect(url) {
  const ws = new WebSocket(url);
  let id = 0; const wait = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); wait.get(j.id)?.ok(j); };
  ws.onclose = () => { for (const w of wait.values()) w.ko(new Error('window closed')); };
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = ko; setTimeout(() => ko(new Error('no answer')), 5000); });
  // Every call gives up after 20 s, so a stuck window fails the check instead of hanging.
  const call = (method, params = {}) => new Promise((ok, ko) => {
    const i = ++id; const t = setTimeout(() => ko(new Error(`${method}: no answer in 20 s`)), 20000);
    wait.set(i, { ok: (j) => { clearTimeout(t); ok(j); }, ko: (e) => { clearTimeout(t); ko(e); } });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  return {
    async eval(expr) {
      const r = await call('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
      if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'script error');
      return r.result.result.value;
    },
    async shot(name) {
      if (!shots) return;
      const r = await call('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    },
    close: () => ws.close(),
  };
}

// ---------- Checks ----------

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
}

(async () => {
  const w = await page('index.html');
  await w.eval(`for (let i = 0; i < 40 && !state.tasks.length && !state.debts.length && document.getElementById('error').hidden; i++) await new Promise((r) => setTimeout(r, 500)); return 1;`);

  const st = await w.eval(`return { tasks: state.tasks.length, debts: state.debts.length, error: document.getElementById('error').hidden ? '' : document.getElementById('error').textContent.trim(), rows: document.querySelectorAll('.row').length };`);
  check('tasks load from Notion', st.tasks > 0, `${st.tasks} tasks, ${st.debts} debts`);
  check('no error banner', !st.error, st.error);
  check('rows drawn', st.rows > 0, `${st.rows}`);
  const head = await w.eval(`const t = document.getElementById('today'); return { lines: Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight || 16)), h: t.getBoundingClientRect().height, text: t.textContent };`);
  check('date under the title on one line', head.h < 22, `${head.text}: ${Math.round(head.h)}px`);

  // Foggy text: no glow unless see-through, where dark or white text is picked.
  const look = await w.eval(`return { cls: document.body.className, shadow: getComputedStyle(document.querySelector('.card')).textShadow };`);
  check('text is crisp (no glow; see-through picks dark or white text)', look.cls.includes('outline') ? /on-(light|dark)/.test(look.cls) : look.shadow === 'none', `${look.cls}, shadow ${look.shadow}`);

  // Tabs and filter pills still switch what's shown.
  const tabs = await w.eval(`const c = (s) => { document.querySelector(s).click(); return document.querySelectorAll('.row').length; };
    const r = { tasks: c('[data-tab=tasks]'), debts: c('[data-tab=debts]'), all: c('[data-tab=all]') };
    c('[data-tab=tasks]'); r.work = c('[data-ctx=work]'); r.personal = c('[data-ctx=personal]'); r.both = c('[data-ctx=both]'); c('[data-tab=all]');
    r.ticks = document.querySelectorAll('.tick').length; return r;`);
  check('tabs switch the list (All ≥ Tasks, Debts)', tabs.all >= tabs.tasks && tabs.all >= tabs.debts, JSON.stringify(tabs));
  check('Work/Personal filter narrows the tasks', tabs.work <= tabs.both && tabs.personal <= tabs.both, `${tabs.work}/${tabs.personal} of ${tabs.both}`);
  check('tasks have a tick circle', tabs.ticks > 0, `${tabs.ticks}`);
  await w.shot('widget');

  // New task window: projects, defaults, visible hairlines, no Open button.
  await w.eval(`window.api.openNewTask(''); return 1;`);
  const nt = await page('task.html');
  await nt.eval(`for (let i = 0; i < 40 && !document.querySelector('#project option:nth-child(2)'); i++) await new Promise((r) => setTimeout(r, 300)); return 1;`);
  const n = await nt.eval(`const $ = (id) => document.getElementById(id);
    const rows = [...document.querySelectorAll('.group > .line + .line')]; const row2 = rows.length ? getComputedStyle(rows[0]) : null;
    const alpha = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return 1; const p = m[1].split(/[ ,/]+/).filter(Boolean); return p.length > 3 ? parseFloat(p[3]) : 1; };
    const g = document.querySelector('.group');
    return { lang: navigator.language, title: document.title, open: $('open').hidden, projects: document.querySelectorAll('#project option').length,
      hairline: !!row2 && parseFloat(row2.borderTopWidth) > 0 && alpha(row2.borderTopColor) >= .1, line: row2 ? row2.borderTopWidth + ' ' + row2.borderTopColor : 'no rows',
      groups: getComputedStyle(g).backgroundColor !== getComputedStyle(document.body).backgroundColor, add: $('add').textContent,
      clipped: [...document.querySelectorAll('.line')].filter((l) => l.scrollWidth > l.clientWidth + 1).map((l) => l.textContent.trim().split(/\s+/)[0]), msg: $('msg').textContent };`);
  check('New task: opens', n.title === 'New task' && n.add === 'Add', `${n.title} / ${n.add} ${n.msg}`);
  check('New task: dates in pt-PT', n.lang === 'pt-PT', n.lang);
  check('New task: projects listed', n.projects > 1, `${n.projects - 1} projects`);
  check('New task: no Open in Notion button', n.open === true);
  check('New task: visible hairlines between rows', n.hairline, n.line);
  check('New task: groups stand out from the page', n.groups);
  check('New task: no row cut off (e.g. Due\'s time field)', n.clipped.length === 0, n.clipped.join(', '));
  await nt.shot('new-task');
  await shut(nt, 'task.html');

  // Edit task: clicking a task's name loads it, with Save and Open in Notion at the top.
  const name = await w.eval(`const r = [...document.querySelectorAll('.row')].find((x) => x.querySelector('.tick')); if (!r) return null; const b = r.querySelector('.name'); b.click(); return b.textContent;`);
  if (name != null) {
    const ed = await page('task.html');
    await ed.eval(`for (let i = 0; i < 40 && !document.getElementById('name')?.value; i++) await new Promise((r) => setTimeout(r, 300)); return 1;`);
    const e = await ed.eval(`const $ = (id) => document.getElementById(id); const b = $('open').getBoundingClientRect();
      return { name: $('name').value, title: document.title, save: $('add').textContent, open: !$('open').hidden, inView: b.top >= 0 && b.bottom <= innerHeight };`);
    check('Edit task: loads the clicked task', name.includes(e.name), `${e.name}`);
    check('Edit task: Save and Open in Notion at the top, visible', e.title === 'Edit task' && e.save === 'Save' && e.open && e.inView);
    await ed.shot('edit-task');
    await shut(ed, 'task.html');
  } else check('Edit task: a task to open', false, 'no tasks shown');

  // Over apps it's blurred; back on the desktop, the saved look again.
  const desk = await w.eval(`return document.body.className + ' ' + getComputedStyle(document.documentElement).getPropertyValue('--alpha');`);
  w.close();
  require('child_process').spawn(require('electron'), ['.', ...(profile ? [profile] : [])], { cwd: path.join(__dirname, '..'), detached: true, stdio: 'ignore' }).unref();
  await sleep(4000);
  let f = await page('index.html');
  const front = await f.eval(`return document.body.className;`);
  check('over apps: blurred', front.startsWith('acrylic'), front);
  await f.eval(`window.api.toDesktop(); return 1;`);
  f.close();
  await sleep(4000);
  f = await page('index.html');
  const back = await f.eval(`return document.body.className + ' ' + getComputedStyle(document.documentElement).getPropertyValue('--alpha');`);
  check('back on the desktop: your own look again', back === desk, `${back} (was ${desk})`);
  f.close();

  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('ERROR', e.message); process.exit(2); });
