// Notion REST client. Runs in the main process (and the test script) only;
// the token never reaches the renderer.

const API = 'https://api.notion.com/v1';
const VERSION = '2025-09-03';

const TASKS_DS = '41a3b608-4413-8116-8a47-000b45f353de';
const DEBTS_DS = '41a3b608-4413-8120-8d09-000b66d72269';
const PROJECTS_DS = '41a3b608-4413-813c-9357-000bd97e851c';

// Error with a short code the UI can turn into a friendly message.
class NotionError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One API call with retry/backoff on 429 and 5xx.
async function call(token, method, path, body) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(API + path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Notion-Version': VERSION,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new NotionError('offline', "Can't reach Notion. Check your internet connection.");
    }

    if (res.ok) return res.json();

    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < 4) {
      const after = Number(res.headers.get('retry-after'));
      await sleep(after > 0 ? after * 1000 : 1000 * 2 ** attempt);
      continue;
    }

    const err = await res.json().catch(() => ({}));
    if (res.status === 401) throw new NotionError('auth', 'Notion rejected the token. Set a new one in ⋯ → Change Notion token.');
    if (res.status === 404 || res.status === 403)
      throw new NotionError('not_shared', 'A database isn\'t shared with your integration. In Notion open it → ••• → Connections → add your integration.');
    throw new NotionError('api', `Notion error ${res.status}: ${err.message || res.statusText}`);
  }
}

// Query a data source and follow pagination.
async function queryAll(token, dsId, body) {
  const out = [];
  let cursor;
  do {
    const page = await call(token, 'POST', `/data_sources/${dsId}/query`, { ...body, page_size: 100, start_cursor: cursor });
    out.push(...page.results);
    cursor = page.has_more ? page.next_cursor : undefined;
  } while (cursor);
  return out;
}

const title = (p) => (p?.title || []).map((t) => t.plain_text).join('') || 'Untitled';
const dateOf = (p) => p?.date?.start || null;

// Sort by date ascending, items without a date last.
const byDate = (a, b) => (a.date ? 0 : 1) - (b.date ? 0 : 1) || (a.date || '').localeCompare(b.date || '');

// A Notion page from the Tasks database -> what the widget shows.
const toTask = (p) => ({
  kind: 'task',
  id: p.id,
  url: p.url,
  name: title(p.properties.Name),
  date: dateOf(p.properties.Due),
  high: p.properties.Priority?.select?.name === 'High',
  status: p.properties.Status?.status?.name || 'To do',
  context: p.properties.Context?.select?.name || null, // Work | Personal
});

async function getTasks(token) {
  const pages = await queryAll(token, TASKS_DS, {
    filter: { property: 'Done', status: { does_not_equal: 'Done' } },
    sorts: [{ property: 'Due', direction: 'ascending' }],
  });
  return pages.map(toTask).sort(byDate);
}

// Projects you can put a task in (not Done), for the New task window.
async function getProjects(token) {
  const pages = await queryAll(token, PROJECTS_DS, {
    filter: { property: 'Status', status: { does_not_equal: 'Done' } },
    sorts: [{ property: 'Name', direction: 'ascending' }],
  });
  return pages.map((p) => ({ id: p.id, name: title(p.properties.Name), context: p.properties.Context?.select?.name || null }));
}

// The Tasks properties for a form: { name, due, context, priority, notes,
// done, status, project }. due: "yyyy-mm-dd" or "yyyy-mm-ddThh:mm" (local
// time). clear: also send empty values (editing), so a cleared field clears.
function taskProperties({ name, due, context, priority, notes, done, status, project }, clear) {
  const p = { Name: { title: [{ text: { content: name } }] } };
  if (due) p.Due = { date: due.length > 10
    ? { start: `${due}:00`, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }
    : { start: due } };
  else if (clear) p.Due = { date: null };
  if (context || clear) p.Context = { select: context ? { name: context } : null };
  if (priority || clear) p.Priority = { select: priority ? { name: priority } : null };
  if (notes || clear) p.Notes = { rich_text: notes ? [{ text: { content: notes } }] : [] };
  p.Done = { status: { name: done || 'Not started' } };
  p.Status = { status: { name: status || 'Inbox' } };
  if (project || clear) p.Project = { relation: project ? [{ id: project }] : [] };
  return p;
}

// New task. Only name is required; Done and Status default to Not started and Inbox.
async function createTask(token, fields) {
  const page = await call(token, 'POST', '/pages', { parent: { type: 'data_source_id', data_source_id: TASKS_DS }, properties: taskProperties(fields, false) });
  return toTask(page);
}

// One task, for the Edit task window. due comes back as local "yyyy-mm-dd" or
// "yyyy-mm-ddThh:mm"; project as the related page's id (the first one).
async function getTask(token, id) {
  const p = await call(token, 'GET', `/pages/${id}`);
  const P = p.properties;
  let due = P.Due?.date?.start || '';
  if (due.length > 10) { const d = new Date(due); due = isNaN(d) ? due.slice(0, 16) : new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); }
  return {
    url: p.url,
    name: title(P.Name) === 'Untitled' ? '' : title(P.Name),
    context: P.Context?.select?.name || '',
    done: P.Done?.status?.name || 'Not started',
    due,
    priority: P.Priority?.select?.name || '',
    project: P.Project?.relation?.[0]?.id || '',
    status: P.Status?.status?.name || 'Inbox',
    notes: (P.Notes?.rich_text || []).map((t) => t.plain_text).join(''),
    hasMoreProjects: (P.Project?.relation || []).length > 1,
  };
}

// Save the Edit task window. (A task with several projects keeps them unless
// the project was changed.)
async function updateTask(token, id, fields, keepProjects) {
  const properties = taskProperties(fields, true);
  if (keepProjects) delete properties.Project;
  return toTask(await call(token, 'PATCH', `/pages/${id}`, { properties }));
}

async function getDebts(token) {
  const pages = await queryAll(token, DEBTS_DS, {
    filter: {
      and: [
        { or: [
          { property: 'Type', select: { equals: 'Owed to me' } },
          { property: 'Type', select: { equals: 'I owe' } },
        ] },
        { property: 'Saldada', checkbox: { equals: false } },
        { property: 'Name', title: { does_not_contain: 'Kaizen' } },
      ],
    },
    sorts: [{ property: 'Due date', direction: 'ascending' }],
  });
  return pages
    .map((p) => ({
      kind: 'debt',
      id: p.id,
      url: p.url,
      name: title(p.properties.Name),
      date: dateOf(p.properties['Due date']),
      type: p.properties.Type?.select?.name, // "Owed to me" | "I owe"
      amount: Math.abs(p.properties.Balance?.formula?.number ?? 0),
    }))
    .sort(byDate);
}

// Tick a task: Done = Done, Status = Done.
const completeTask = (token, id) =>
  call(token, 'PATCH', `/pages/${id}`, { properties: { Done: { status: { name: 'Done' } }, Status: { status: { name: 'Done' } } } });

// Undo: Done = Not started, Status back to what it was.
const reopenTask = (token, id, status) =>
  call(token, 'PATCH', `/pages/${id}`, { properties: { Done: { status: { name: 'Not started' } }, Status: { status: { name: status } } } });

// Cheap call to check a token is valid (returns the integration's bot user).
const checkToken = (token) => call(token, 'GET', '/users/me');

module.exports = { getTasks, getDebts, getProjects, createTask, getTask, updateTask, completeTask, reopenTask, checkToken, NotionError };
