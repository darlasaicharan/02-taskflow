'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const APP_ROOT = path.resolve(__dirname, '..');
const SEED_FILE = path.join(APP_ROOT, 'data', 'seed.json');

function makeTempDataFile(customTasks) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-enh-'));
  const file = path.join(dir, 'tasks.json');
  if (customTasks) {
    fs.writeFileSync(file, JSON.stringify(customTasks, null, 2));
  } else {
    fs.copyFileSync(SEED_FILE, file);
  }
  return { dir, file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function httpRequest(port, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : {},
      },
      (res) => {
        let chunks = '';
        res.on('data', (chunk) => { chunks += chunk; });
        res.on('end', () => {
          let json = null;
          try { json = chunks ? JSON.parse(chunks) : null; } catch {}
          resolve({ status: res.statusCode, text: chunks, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function startServer(dataFile) {
  return new Promise((resolve, reject) => {
    const port = 4800 + Math.floor(Math.random() * 400);
    const child = spawn(process.execPath, [path.join(APP_ROOT, 'server.js')], {
      env: { ...process.env, PORT: String(port), DATA_FILE: dataFile },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Server failed to start. stderr: ${stderr}`));
    }, 5000);
    child.stdout.on('data', (buf) => {
      if (buf.toString().includes('listening')) {
        clearTimeout(timer);
        resolve({
          port,
          stop: () => new Promise((done) => {
            child.once('exit', () => done());
            child.kill();
          }),
        });
      }
    });
    child.stderr.on('data', (buf) => { stderr += buf.toString(); });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

function loadApp({ initialTasks = [], DateClass } = {}) {
  const script = fs.readFileSync(path.join(APP_ROOT, 'public', 'app.js'), 'utf8');
  const elements = new Map();
  const makeEl = () => ({
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    classList: { add() {}, remove() {}, toggle() {} },
    className: '',
    reset() {},
    focus() {},
    append() {},
    addEventListener() {},
    elements: {},
  });
  for (const sel of [
    '#taskForm', '#search', '#board', '#form-msg', '#toasts', '#calGrid',
    '#calSelectedTitle', '#calSelectedCount', '#calSelectedList', '#calMonth', '#calYear',
    '#filterPriority', '#filterStatus', '#filterAssignee', '#filterDue', '#filterDueDate',
    '#filterSummary', '#clearFilters',
    '[data-list="todo"]', '[data-list="doing"]', '[data-list="done"]',
    '[data-count="todo"]', '[data-count="doing"]', '[data-count="done"]',
  ]) {
    elements.set(sel, makeEl());
  }
  const sandbox = {
    document: {
      querySelector: (sel) => elements.get(sel) || null,
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => ({ className: '', textContent: '', remove() {} }),
    },
    fetch: async () => ({ status: 200, ok: true, json: async () => ({ tasks: initialTasks }) }),
    encodeURIComponent,
    setTimeout: () => 0,
    FormData: class FormData { entries() { return [][Symbol.iterator](); } },
    Date: DateClass || Date,
    AbortController: typeof AbortController === 'function' ? AbortController : undefined,
    console,
  };
  vm.runInNewContext(script, sandbox, { filename: 'public/app.js' });
  return { sandbox, elements };
}

test('ENH-01: Consistent priority color variables & badges exist in CSS', () => {
  const css = fs.readFileSync(path.join(APP_ROOT, 'public', 'style.css'), 'utf8');
  assert.match(css, /--prio-low-bg:\s*#e7f6ec/);
  assert.match(css, /--prio-low-fg:\s*#1b6535/);
  assert.match(css, /--prio-low-bar:\s*#2d8a4e/);
  assert.match(css, /--prio-norm-bg:\s*#e8f1fc/);
  assert.match(css, /--prio-norm-fg:\s*#1c4e8a/);
  assert.match(css, /--prio-norm-bar:\s*#2f6fc0/);
  assert.match(css, /--prio-high-bg:\s*#fdecec/);
  assert.match(css, /--prio-high-fg:\s*#9c251d/);
  assert.match(css, /--prio-high-bar:\s*#c93b31/);
  assert.match(css, /--today-bg:/);
  assert.match(css, /--overdue-bg:/);
  assert.match(css, /\.card\.priority-low\b/);
  assert.match(css, /\.card\.priority-normal\b/);
  assert.match(css, /\.card\.priority-high\b/);
  assert.match(css, /\.cal-chip\.priority-low\b/);
  assert.match(css, /\.cal-chip\.priority-normal\b/);
  assert.match(css, /\.cal-chip\.priority-high\b/);
});

test('ENH-02: Backend supports description, strict date validation, ID parsing, and legacy defaults', async () => {
  // Seed with a legacy task lacking priority, due, description
  const tmp = makeTempDataFile([
    { id: 1, title: 'Legacy task', status: 'todo' },
  ]);
  let srv = await startServer(tmp.file);
  try {
    // Legacy defaults applied on read
    const list = await httpRequest(srv.port, 'GET', '/api/tasks');
    assert.equal(list.status, 200);
    assert.equal(list.json.tasks[0].priority, 'normal');
    assert.equal(list.json.tasks[0].due, null);
    assert.equal(list.json.tasks[0].assignee, null);
    assert.equal(list.json.tasks[0].description, '');

    // Reject impossible calendar date & bad IDs & non-string assignee
    assert.equal((await httpRequest(srv.port, 'POST', '/api/tasks', { title: 'Bad date', due: '2026-02-31' })).status, 400);
    assert.equal((await httpRequest(srv.port, 'PATCH', '/api/tasks/abc', { status: 'doing' })).status, 400);
    assert.equal((await httpRequest(srv.port, 'DELETE', '/api/tasks/abc')).status, 400);
    assert.equal((await httpRequest(srv.port, 'POST', '/api/tasks', { title: 'Bad assignee', assignee: { name: 'X' } })).status, 400);

    // Empty due string accepted as null; omitted priority defaults to normal
    const created = await httpRequest(srv.port, 'POST', '/api/tasks', {
      title: 'Enhanced task',
      description: 'Detailed notes for demo',
      assignee: 'Priya',
      priority: 'high',
      status: 'doing',
      due: '2027-01-05',
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.task.description, 'Detailed notes for demo');
    assert.equal(created.json.task.priority, 'high');
    assert.equal(created.json.task.status, 'doing');

    const emptyDue = await httpRequest(srv.port, 'POST', '/api/tasks', { title: 'No due', due: '' });
    assert.equal(emptyDue.status, 201);
    assert.equal(emptyDue.json.task.due, null);
    assert.equal(emptyDue.json.task.priority, 'normal');

    // Search matches description and combined filters work
    const byDesc = await httpRequest(srv.port, 'GET', '/api/tasks?q=detailed%20notes');
    assert.equal(byDesc.json.tasks.length, 1);
    const combined = await httpRequest(srv.port, 'GET', '/api/tasks?priority=high&status=doing&assignee=priya&due=2027-01-05');
    assert.equal(combined.json.tasks.length, 1);
    assert.equal(combined.json.tasks[0].title, 'Enhanced task');

    // Persistence across server restart
    await srv.stop();
    srv = await startServer(tmp.file);
    const after = await httpRequest(srv.port, 'GET', '/api/tasks');
    const saved = after.json.tasks.find((t) => t.title === 'Enhanced task');
    assert.ok(saved);
    assert.equal(saved.description, 'Detailed notes for demo');
    assert.equal(saved.due, '2027-01-05');
  } finally {
    await srv.stop();
    tmp.cleanup();
  }
});

test('ENH-03: Due Today, Overdue, Upcoming, and Done badges use local calendar date', () => {
  class FakeDate {
    constructor(y, m, d) {
      this._y = y !== undefined ? y : 2026;
      this._m = m !== undefined ? m : 11;
      this._d = d !== undefined ? d : 29;
    }
    getFullYear() { return this._y; }
    getMonth() { return this._m; }
    getDate() { return this._d; }
    getDay() { return 2; }
    toISOString() { return '2026-12-28T19:30:00.000Z'; }
  }
  const { sandbox } = loadApp({ DateClass: FakeDate });

  assert.equal(sandbox.isDueToday({ due: '2026-12-29', status: 'todo' }), true);
  assert.equal(sandbox.isDueToday({ due: '2026-12-29', status: 'done' }), false);
  assert.equal(sandbox.isOverdue({ due: '2026-12-28', status: 'todo' }), true);
  assert.equal(sandbox.isOverdue({ due: '2026-12-28', status: 'done' }), false);

  assert.match(sandbox.dueBadgeHtml({ due: '2026-12-29', status: 'todo' }), /Due Today/);
  assert.match(sandbox.dueBadgeHtml({ due: '2026-12-28', status: 'todo' }), /Overdue/);
  assert.match(sandbox.dueBadgeHtml({ due: '2027-01-05', status: 'todo' }), /Due Jan 5, 2027/);
  assert.equal(sandbox.dueBadgeHtml({ due: null, status: 'todo' }), '');
});

test('ENH-04: Multi-condition filters combine accurately (priority + status + due today)', () => {
  class FakeDate {
    constructor(y, m, d) {
      this._y = y !== undefined ? y : 2026;
      this._m = m !== undefined ? m : 11;
      this._d = d !== undefined ? d : 29;
    }
    getFullYear() { return this._y; }
    getMonth() { return this._m; }
    getDate() { return this._d; }
    getDay() { return 2; }
  }
  const { sandbox } = loadApp({ DateClass: FakeDate });
  vm.runInContext(`
    state.tasks = [
      { id: 1, title: 'Match', priority: 'high', status: 'doing', assignee: 'Ravi', due: '2026-12-29', description: '' },
      { id: 2, title: 'Wrong prio', priority: 'low', status: 'doing', assignee: 'Ravi', due: '2026-12-29', description: '' },
      { id: 3, title: 'Wrong status', priority: 'high', status: 'todo', assignee: 'Ravi', due: '2026-12-29', description: '' },
      { id: 4, title: 'Wrong date', priority: 'high', status: 'doing', assignee: 'Ravi', due: '2026-12-30', description: '' },
    ];
    state.filters = { priority: 'high', status: 'doing', assignee: 'Ravi', due: 'today', dueDate: '' };
  `, sandbox);
  const filtered = Array.from(vm.runInContext('getFilteredTasks().map((t) => t.title)', sandbox));
  assert.deepEqual(filtered, ['Match']);
});

test('ENH-05: Calendar renders real tasks on due dates, escapes XSS, and shows empty state', () => {
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(2026, 11, 29, 12, 0, 0);
      else super(...args);
    }
  }
  const { sandbox, elements } = loadApp({ DateClass: FixedDate });
  vm.runInContext(`
    state.tasks = [
      { id: 1, title: '<b>Release</b>', priority: 'high', status: 'todo', assignee: 'Mei', due: '2026-12-29', description: '' },
      { id: 2, title: 'Review', priority: 'low', status: 'doing', assignee: null, due: '2026-12-29', description: 'Notes' },
    ];
    state.calendar = { year: 2026, month: 11, selectedDate: '2026-12-29' };
    renderCalendar();
  `, sandbox);

  const gridHtml = elements.get('#calGrid').innerHTML;
  assert.ok(gridHtml.includes('data-date="2026-12-29"'));
  assert.ok(gridHtml.includes('cal-chip priority-high'));
  assert.ok(gridHtml.includes('cal-chip priority-low'));
  assert.ok(!gridHtml.includes('<b>Release</b>'), 'Calendar chip must escape HTML');
  assert.ok(gridHtml.includes('&lt;b&gt;Release&lt;/b&gt;'));
  assert.equal(elements.get('#calSelectedCount').textContent, '2');

  // Empty date panel state
  vm.runInContext(`
    state.calendar.selectedDate = '2026-12-31';
    renderCalendar();
  `, sandbox);
  assert.equal(elements.get('#calSelectedCount').textContent, '0');
  assert.match(elements.get('#calSelectedList').innerHTML, /No tasks scheduled for this date/);
});

test('ENH-06: Client validateTaskPayload enforces required fields and calendar dates', () => {
  const { sandbox } = loadApp();
  assert.ok(sandbox.validateTaskPayload({ title: '   ' }).error);
  assert.ok(sandbox.validateTaskPayload({ title: 'Ok', due: '2026-02-31' }).error);
  const ok = sandbox.validateTaskPayload({ title: 'Valid', description: '  Hi  ', priority: '', status: 'todo', due: '' });
  assert.equal(ok.error, undefined);
  assert.equal(ok.payload.priority, 'normal');
  assert.equal(ok.payload.description, 'Hi');
  assert.equal(ok.payload.due, null);
});
