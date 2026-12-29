'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const express = require('express');

const APP_ROOT = process.env.APP_ROOT
  ? path.resolve(process.env.APP_ROOT)
  : path.resolve(__dirname, '..');

const SEED_FILE = path.join(APP_ROOT, 'data', 'seed.json');

function makeTempDataFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-test-'));
  const file = path.join(dir, 'tasks.json');
  fs.copyFileSync(SEED_FILE, file);
  return { dir, file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function httpRequest(port, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const start = Date.now();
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
          resolve({ status: res.statusCode, ms: Date.now() - start, text: chunks, json });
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
    // Use port 0 so parallel/repeated runs never collide on 4102.
    const port = 4300 + Math.floor(Math.random() * 500);
    const child = spawn(process.execPath, [path.join(APP_ROOT, 'server.js')], {
      env: { ...process.env, PORT: String(port), DATA_FILE: dataFile },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Server failed to start within 5s. stderr: ${stderr}`));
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

function loadAppInVm({ fetchImpl, DateClass, initialTasks = [], aliasFormId = false }) {
  const html = fs.readFileSync(path.join(APP_ROOT, 'public', 'index.html'), 'utf8');
  const script = fs.readFileSync(path.join(APP_ROOT, 'public', 'app.js'), 'utf8');

  const formMatch = html.match(/<form[^>]*\bid="([^"]+)"/);
  const realFormId = formMatch ? formMatch[1] : null;

  const listeners = new Map();
  const makeEl = (id) => ({
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    reset() {},
    append() {},
    addEventListener(type, fn) {
      const key = `${id}:${type}`;
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push(fn);
    },
  });

  const elements = new Map();
  const register = (selector, el) => elements.set(selector, el);
  if (realFormId) register(`#${realFormId}`, makeEl(`#${realFormId}`));
  if (aliasFormId && realFormId !== 'task-form') register('#task-form', makeEl('#task-form'));
  register('#search', makeEl('#search'));
  register('#board', makeEl('#board'));
  register('#form-msg', makeEl('#form-msg'));
  register('#toasts', makeEl('#toasts'));
  for (const status of ['todo', 'doing', 'done']) {
    register(`[data-list="${status}"]`, makeEl(`[data-list="${status}"]`));
    register(`[data-count="${status}"]`, makeEl(`[data-count="${status}"]`));
  }

  const defaultFetch = async () => ({
    status: 200,
    ok: true,
    json: async () => ({ tasks: initialTasks }),
  });

  const sandbox = {
    document: {
      querySelector: (sel) => elements.get(sel) || null,
      createElement: () => ({ className: '', textContent: '', remove() {} }),
    },
    fetch: fetchImpl || defaultFetch,
    encodeURIComponent,
    setTimeout: () => 0,
    FormData: class FormData { entries() { return [][Symbol.iterator](); } },
    Date: DateClass || Date,
    AbortController: typeof AbortController === 'function' ? AbortController : undefined,
    console,
  };

  vm.runInNewContext(script, sandbox, { filename: path.join(APP_ROOT, 'public', 'app.js') });
  return { sandbox, elements, listeners, realFormId };
}

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await new Promise((r) => setImmediate(r));
  }
}

// ---------- A. BACKEND ----------

test('BUG-01: POST /api/tasks parses JSON request bodies', async () => {
  const tmp = makeTempDataFile();
  const srv = await startServer(tmp.file);
  try {
    const res = await httpRequest(srv.port, 'POST', '/api/tasks', {
      title: 'Regression API task',
      assignee: 'Alex',
      priority: 'high',
      due: '2027-01-15',
    });
    assert.equal(res.status, 201, `Expected 201 but got ${res.status}: ${res.text}`);
    assert.equal(res.json.task.title, 'Regression API task');
    assert.equal(res.json.task.assignee, 'Alex');
    assert.equal(res.json.task.priority, 'high');
    assert.equal(res.json.task.due, '2027-01-15');
    assert.equal(res.json.task.status, 'todo');
  } finally {
    await srv.stop();
    tmp.cleanup();
  }
});

test('BUG-02: PATCH /api/tasks/:id updates task status', async () => {
  const tmp = makeTempDataFile();
  const srv = await startServer(tmp.file);
  try {
    const patch = await httpRequest(srv.port, 'PATCH', '/api/tasks/1', { status: 'doing' });
    assert.equal(patch.status, 200, `Expected 200 on PATCH /api/tasks/1, got ${patch.status}`);
    assert.equal(patch.json.task.status, 'doing');

    const list = await httpRequest(srv.port, 'GET', '/api/tasks');
    const updated = list.json.tasks.find((t) => t.id === 1);
    assert.equal(updated.status, 'doing');
  } finally {
    await srv.stop();
    tmp.cleanup();
  }
});

test('BUG-03: GET /api/tasks?q=r responds without artificial sleep delay', async () => {
  const tmp = makeTempDataFile();
  const srv = await startServer(tmp.file);
  try {
    const res = await httpRequest(srv.port, 'GET', '/api/tasks?q=r');
    assert.equal(res.status, 200);
    assert.ok(res.json.tasks.length > 0);
    assert.ok(res.ms < 400, `Expected fast search (<400ms), got ${res.ms}ms`);
  } finally {
    await srv.stop();
    tmp.cleanup();
  }
});

// ---------- B. FRONTEND JAVASCRIPT ----------

test('BUG-04: Frontend starts without uncaught errors and matches form ID', async () => {
  const fetchedUrls = [];
  const { elements } = loadAppInVm({
    fetchImpl: async (url) => {
      fetchedUrls.push(url);
      return { status: 200, ok: true, json: async () => ({ tasks: [] }) };
    },
  });
  await flushMicrotasks();
  assert.ok(fetchedUrls.includes('/api/tasks'), `Expected initial fetch('/api/tasks'), got ${JSON.stringify(fetchedUrls)}`);
  assert.ok(elements.get('[data-list="todo"]').innerHTML.includes('Nothing here'));
});

test('BUG-05: render() filters tasks strictly by status without mutating them', async () => {
  const initialTasks = [
    { id: 1, title: 'Task Todo', status: 'todo', priority: 'low', assignee: 'A', due: null },
    { id: 2, title: 'Task Doing', status: 'doing', priority: 'normal', assignee: 'B', due: null },
    { id: 3, title: 'Task Done', status: 'done', priority: 'high', assignee: 'C', due: null },
  ];
  const { sandbox, elements } = loadAppInVm({ initialTasks, aliasFormId: true });
  await flushMicrotasks();

  assert.equal(elements.get('[data-count="todo"]').textContent, 1);
  assert.equal(elements.get('[data-count="doing"]').textContent, 1);
  assert.equal(elements.get('[data-count="done"]').textContent, 1);

  assert.ok(elements.get('[data-list="todo"]').innerHTML.includes('Task Todo'));
  assert.ok(!elements.get('[data-list="todo"]').innerHTML.includes('Task Doing'));
  assert.ok(elements.get('[data-list="doing"]').innerHTML.includes('Task Doing'));
  assert.ok(elements.get('[data-list="done"]').innerHTML.includes('Task Done'));

  // Re-evaluate directly in the vm context to inspect state.
  const statuses = vm.runInContext('state.tasks.map((t) => t.status)', sandbox);
  assert.deepEqual(Array.from(statuses), ['todo', 'doing', 'done']);
});

test('BUG-06: Board click listener is registered once across multiple renders', async () => {
  const fetchCalls = [];
  const initialTasks = [
    { id: 1, title: 'Delete me once', status: 'todo', priority: 'normal', assignee: null, due: null },
  ];
  const { sandbox, listeners } = loadAppInVm({
    initialTasks,
    aliasFormId: true,
    fetchImpl: async (url, opts = {}) => {
      fetchCalls.push({ url, method: opts.method || 'GET' });
      if (opts.method === 'DELETE') return { status: 204, ok: true, json: async () => null };
      return { status: 200, ok: true, json: async () => ({ tasks: initialTasks }) };
    },
  });
  await flushMicrotasks();

  sandbox.render();
  sandbox.render();
  sandbox.render();

  const clickHandlers = listeners.get('#board:click') || [];
  assert.equal(clickHandlers.length, 1, `Expected 1 click listener, found ${clickHandlers.length}`);

  const event = {
    target: {
      closest(selector) {
        if (selector === 'button[data-action]') {
          return {
            dataset: { action: 'delete' },
            closest: () => ({ dataset: { id: '1' } }),
          };
        }
        return null;
      },
    },
  };
  for (const handler of clickHandlers) handler(event);
  await flushMicrotasks();

  const deleteCalls = fetchCalls.filter((c) => c.method === 'DELETE');
  assert.equal(deleteCalls.length, 1, `Expected 1 DELETE request, got ${deleteCalls.length}`);
});

test('BUG-07: Task titles and assignees are escaped to prevent stored XSS', async () => {
  const initialTasks = [
    {
      id: 1,
      title: '<img src=x onerror="window.__xss=1">',
      assignee: '<script>evil()</script>',
      status: 'todo',
      priority: 'high',
      due: null,
    },
  ];
  const { elements } = loadAppInVm({ initialTasks, aliasFormId: true });
  await flushMicrotasks();

  const html = elements.get('[data-list="todo"]').innerHTML;
  assert.ok(!html.includes('<img'), `Unescaped <img> found in HTML: ${html}`);
  assert.ok(!html.includes('<script'), `Unescaped <script> found in HTML: ${html}`);
  assert.ok(html.includes('&lt;img'), 'Expected escaped title HTML entities');
  assert.ok(html.includes('&lt;script'), 'Expected escaped assignee HTML entities');
});

test('BUG-08: isOverdue() uses local calendar date instead of UTC date', async () => {
  function makeFakeDate({ isoUtc, localYear, localMonthZeroBased, localDate }) {
    return class FakeDate {
      toISOString() { return isoUtc; }
      getFullYear() { return localYear; }
      getMonth() { return localMonthZeroBased; }
      getDate() { return localDate; }
    };
  }

  // Case 1: IST 01:00 on 2026-12-29 (UTC is still 2026-12-28 19:30)
  const ist = loadAppInVm({
    aliasFormId: true,
    DateClass: makeFakeDate({
      isoUtc: '2026-12-28T19:30:00.000Z',
      localYear: 2026,
      localMonthZeroBased: 11,
      localDate: 29,
    }),
  });
  await flushMicrotasks();
  assert.equal(ist.sandbox.isOverdue({ due: '2026-12-28', status: 'todo' }), true);
  assert.equal(ist.sandbox.isOverdue({ due: '2026-12-29', status: 'todo' }), false);
  assert.equal(ist.sandbox.isOverdue({ due: '2026-12-28', status: 'done' }), false);

  // Case 2: EST 20:00 on 2026-12-29 (UTC is already 2026-12-30 01:00)
  const est = loadAppInVm({
    aliasFormId: true,
    DateClass: makeFakeDate({
      isoUtc: '2026-12-30T01:00:00.000Z',
      localYear: 2026,
      localMonthZeroBased: 11,
      localDate: 29,
    }),
  });
  await flushMicrotasks();
  assert.equal(est.sandbox.isOverdue({ due: '2026-12-29', status: 'todo' }), false);
  assert.equal(est.sandbox.isOverdue({ due: '2026-12-28', status: 'todo' }), true);
});

test('BUG-09: Stale out-of-order search responses do not overwrite newer results', async () => {
  const deferred = new Map();
  const makeResponse = (tasks) => ({
    status: 200,
    ok: true,
    json: async () => ({ tasks }),
  });

  const { sandbox } = loadAppInVm({
    aliasFormId: true,
    fetchImpl: (url) => new Promise((resolve) => {
      deferred.set(url, () => resolve(url));
    }).then((resolvedUrl) => {
      if (resolvedUrl === '/api/tasks?q=ravi') {
        return makeResponse([{ id: 1, title: 'Ravi match', status: 'todo', priority: 'low', assignee: 'Ravi', due: null }]);
      }
      if (resolvedUrl === '/api/tasks?q=r') {
        return makeResponse([
          { id: 1, title: 'Ravi match', status: 'todo', priority: 'low', assignee: 'Ravi', due: null },
          { id: 2, title: 'Stale broad match', status: 'todo', priority: 'low', assignee: 'Omar', due: null },
        ]);
      }
      return makeResponse([]);
    }),
  });

  // Resolve initial load first
  deferred.get('/api/tasks')();
  await flushMicrotasks();

  // Trigger broad query first, then narrower query
  const pBroad = sandbox.load('r').catch(() => {});
  const pNarrow = sandbox.load('ravi').catch(() => {});

  // Newer response arrives first
  deferred.get('/api/tasks?q=ravi')();
  await pNarrow;
  await flushMicrotasks();

  // Older broad response arrives second and MUST be ignored
  deferred.get('/api/tasks?q=r')();
  await pBroad;
  await flushMicrotasks();

  const titles = Array.from(vm.runInContext('state.tasks.map((t) => t.title)', sandbox));
  assert.deepEqual(titles, ['Ravi match']);
});

// ---------- C. CSS ----------

test('BUG-10: .toast-stack does not block pointer events on the interface', () => {
  const css = fs.readFileSync(path.join(APP_ROOT, 'public', 'style.css'), 'utf8');
  const match = css.match(/\.toast-stack\s*\{([^}]*)\}/);
  assert.ok(match, 'Expected .toast-stack rule in public/style.css');
  const body = match[1];
  assert.match(body, /pointer-events\s*:\s*none\b/, `Expected pointer-events: none in .toast-stack { ${body} }`);
});

test('BUG-11: .board uses flexible desktop columns and stacks on mobile', () => {
  const css = fs.readFileSync(path.join(APP_ROOT, 'public', 'style.css'), 'utf8');
  const boardMatch = css.match(/\.board\s*\{([^}]*)\}/);
  assert.ok(boardMatch, 'Expected .board rule in public/style.css');
  assert.ok(!/340px/.test(boardMatch[1]), `Expected no fixed 340px column width in .board { ${boardMatch[1]} }`);
  assert.match(boardMatch[1], /fr\b/, 'Expected flexible fr units for desktop board columns');

  const mediaMatch = css.match(/@media\s*\(\s*max-width\s*:\s*860px\s*\)\s*\{([\s\S]*)\}/);
  assert.ok(mediaMatch, 'Expected @media (max-width: 860px) block');
  assert.match(mediaMatch[1], /\.board\s*\{[^}]*grid-template-columns\s*:\s*1fr\b/, 'Expected .board single-column stack on mobile');
});

// ---------- D. DATA CONSISTENCY ----------

test('BUG-12: New task IDs use max existing ID + 1 (no collisions with seed gap or deletions)', async () => {
  const tmp = makeTempDataFile();
  const dbPath = path.join(APP_ROOT, 'src', 'db.js');
  const routerPath = path.join(APP_ROOT, 'src', 'routes', 'tasks.js');
  const prevDataFile = process.env.DATA_FILE;
  process.env.DATA_FILE = tmp.file;
  delete require.cache[require.resolve(dbPath)];
  delete require.cache[require.resolve(routerPath)];

  const app = express();
  app.use(express.json());
  app.use('/api/tasks', require(routerPath));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const port = server.address().port;
    const c1 = await httpRequest(port, 'POST', '/api/tasks', { title: 'After seed gap' });
    assert.equal(c1.status, 201);
    assert.equal(c1.json.task.id, 26, `Expected id 26 (seed max 25 + 1), got ${c1.json.task.id}`);

    const del = await httpRequest(port, 'DELETE', '/api/tasks/1');
    assert.equal(del.status, 204);

    const c2 = await httpRequest(port, 'POST', '/api/tasks', { title: 'After delete' });
    assert.equal(c2.status, 201);
    assert.equal(c2.json.task.id, 27, `Expected id 27 after delete, got ${c2.json.task.id}`);

    const all = await httpRequest(port, 'GET', '/api/tasks');
    const ids = all.json.tasks.map((t) => t.id);
    assert.equal(new Set(ids).size, ids.length, 'Expected all task IDs to be unique');
  } finally {
    await new Promise((r) => server.close(r));
    if (prevDataFile === undefined) delete process.env.DATA_FILE;
    else process.env.DATA_FILE = prevDataFile;
    tmp.cleanup();
  }
});

test('BUG-13: Concurrent db.mutate() calls are serialized without lost updates', async () => {
  const tmp = makeTempDataFile();
  const dbPath = path.join(APP_ROOT, 'src', 'db.js');
  const prevDataFile = process.env.DATA_FILE;
  process.env.DATA_FILE = tmp.file;
  delete require.cache[require.resolve(dbPath)];
  const db = require(dbPath);

  try {
    const initial = await db.readAll();
    const count = 20;
    await Promise.all(
      Array.from({ length: count }, (_, i) =>
        db.mutate(async (tasks) => {
          // Force an async yield so unserialized mutate() deterministically overlaps.
          await Promise.resolve();
          tasks.push({
            id: 1000 + i,
            title: `Concurrent ${i}`,
            status: 'todo',
            priority: 'normal',
            assignee: null,
            due: null,
          });
        })
      )
    );

    const after = await db.readAll();
    assert.equal(
      after.length,
      initial.length + count,
      `Expected ${initial.length + count} tasks, got ${after.length} (${initial.length + count - after.length} lost)`
    );
    for (let i = 0; i < count; i++) {
      assert.ok(after.some((t) => t.id === 1000 + i), `Missing concurrent task ${1000 + i}`);
    }

    const leftovers = fs.readdirSync(tmp.dir).filter((f) => f.endsWith('.tmp'));
    assert.deepEqual(leftovers, [], 'Expected no leftover temp files after atomic writes');
  } finally {
    if (prevDataFile === undefined) delete process.env.DATA_FILE;
    else process.env.DATA_FILE = prevDataFile;
    tmp.cleanup();
  }
});

// ---------- E. END-TO-END PERSISTENCE & VALIDATION ----------

test('E2E: Create, edit, move, search, delete, validation, and restart persistence', async () => {
  const tmp = makeTempDataFile();
  let srv = await startServer(tmp.file);
  try {
    // Health
    const health = await httpRequest(srv.port, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { ok: true });

    // Validation rejects bad inputs
    assert.equal((await httpRequest(srv.port, 'POST', '/api/tasks', { title: '' })).status, 400);
    assert.equal((await httpRequest(srv.port, 'POST', '/api/tasks', { title: 'Bad', priority: 'urgent' })).status, 400);
    assert.equal((await httpRequest(srv.port, 'POST', '/api/tasks', { title: 'Bad', due: 'not-a-date' })).status, 400);

    // Create -> update -> move
    const created = await httpRequest(srv.port, 'POST', '/api/tasks', {
      title: 'Persistence check',
      assignee: 'Zara',
      priority: 'high',
      due: '2027-02-14',
    });
    assert.equal(created.status, 201);
    const id = created.json.task.id;
    assert.equal(id, 26);

    const moved = await httpRequest(srv.port, 'PATCH', `/api/tasks/${id}`, {
      title: 'Persistence check updated',
      status: 'doing',
    });
    assert.equal(moved.status, 200);
    assert.equal(moved.json.task.status, 'doing');

    // Search by title & assignee
    const byTitle = await httpRequest(srv.port, 'GET', '/api/tasks?q=persistence');
    assert.equal(byTitle.json.tasks.length, 1);
    const byAssignee = await httpRequest(srv.port, 'GET', '/api/tasks?q=zara');
    assert.equal(byAssignee.json.tasks.length, 1);

    // Restart server and verify persistence
    await srv.stop();
    srv = await startServer(tmp.file);

    const afterRestart = await httpRequest(srv.port, 'GET', '/api/tasks');
    const persisted = afterRestart.json.tasks.find((t) => t.id === id);
    assert.ok(persisted, 'Expected created task to persist across restart');
    assert.equal(persisted.title, 'Persistence check updated');
    assert.equal(persisted.status, 'doing');
    assert.equal(persisted.assignee, 'Zara');

    // Delete and confirm 404 on repeat
    assert.equal((await httpRequest(srv.port, 'DELETE', `/api/tasks/${id}`)).status, 204);
    assert.equal((await httpRequest(srv.port, 'DELETE', `/api/tasks/${id}`)).status, 404);
  } finally {
    await srv.stop();
    tmp.cleanup();
  }
});
