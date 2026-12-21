// New task window (the widget's ＋): the Tasks database's properties, laid out
// like the calendar widget's New event sheet. Main creates the page in Notion.
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

let projects = []; // [{ key, name, context }] from main
let ownProject = ''; // Edit task: the task's project, always offered

// ---------- Context ----------

function setContext(v) {
  document.querySelectorAll('#context button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  fillProjects();
}
const context = () => document.querySelector('#context button.on')?.dataset.v || '';
document.querySelectorAll('#context button').forEach((b) => { b.onclick = () => setContext(b.dataset.v); });

// Projects of the chosen context (and those without one); all with None.
function fillProjects() {
  const keep = $('project').value;
  const ctx = context();
  const list = projects.filter((p) => !ctx || !p.context || p.context === ctx || String(p.key) === ownProject);
  $('project').replaceChildren(new Option('None', ''), ...list.map((p) => new Option(p.name, p.key)));
  if (list.some((p) => String(p.key) === keep)) $('project').value = keep;
}

// ---------- Due ----------

// Today / Tomorrow fill the date (click again to clear); a time is optional
// once there's a date.
function markQuick() {
  document.querySelectorAll('.quick').forEach((b) => {
    const d = new Date(); d.setDate(d.getDate() + Number(b.dataset.days));
    b.classList.toggle('on', $('due').value === isoDay(d));
  });
  $('time').hidden = !$('due').value;
  if (!$('due').value) $('time').value = '';
}
document.querySelectorAll('.quick').forEach((b) => {
  b.onclick = () => {
    const d = new Date(); d.setDate(d.getDate() + Number(b.dataset.days));
    $('due').value = b.classList.contains('on') ? '' : isoDay(d);
    markQuick();
  };
});
$('due').oninput = markQuick;

// ---------- Start ----------

window.api.newTaskInfo().then((info) => {
  projects = info.projects;
  if (info.edit) {
    document.title = $('heading').textContent = 'Edit task';
    $('add').textContent = 'Save';
    $('open').hidden = false;
  }
  if (info.failed) { // couldn't read the task: offer Notion only
    $('msg').textContent = `Couldn't load this task: ${info.error}`;
    $('add').disabled = true;
    return;
  }
  if (info.error) $('msg').textContent = `Projects: ${info.error}`;
  const t = info.task;
  ownProject = t?.project || '';
  setContext(t ? t.context : info.context || '');
  if (!t) return;
  $('name').value = t.name;
  $('done').value = t.done;
  $('due').value = t.due.slice(0, 10);
  $('time').value = t.due.slice(11, 16);
  $('priority').value = t.priority;
  $('project').value = t.project;
  $('status').value = t.status;
  $('notes').value = t.notes;
  markQuick();
});
markQuick();

// ---------- Add ----------

$('f').onsubmit = async (e) => {
  e.preventDefault();
  if (!$('name').value.trim()) { $('name').focus(); $('msg').textContent = 'Give the task a name.'; return; }
  $('add').disabled = true;
  $('msg').textContent = '';
  const res = await window.api.saveTask({
    name: $('name').value, context: context(), done: $('done').value,
    due: $('due').value, time: $('time').value, priority: $('priority').value,
    project: $('project').value, status: $('status').value, notes: $('notes').value,
  });
  $('add').disabled = false;
  if (!res.ok) $('msg').textContent = res.message; // on success main closes the window
};
$('cancel').onclick = () => window.close();
$('open').onclick = () => window.api.openTaskInNotion();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.close(); });
