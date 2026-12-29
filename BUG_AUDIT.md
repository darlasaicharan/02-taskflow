# TaskFlow — Systematic Bug Audit (`BUG_AUDIT.md`)

Audit date: 2026-12-29  
Target: `02-taskflow` (`server.js`, `src/db.js`, `src/routes/tasks.js`, `public/index.html`, `public/app.js`, `public/style.css`, `package.json`, `data/seed.json`)  
Status: **Read-only audit complete. No source files, `START_HERE.md`, or `data/seed.json` were modified.**

---

## Verification Scope & Notes

| Check | Status | Method |
|---|---|---|
| Startup & `GET /api/health` | Verified (200 `{"ok":true}`) | Live HTTP (`http://localhost:4102`) |
| `GET /api/tasks` & ID distribution | Verified (24 tasks, IDs 1–6 & 8–25, missing `7`) | Live HTTP |
| `POST /api/tasks` | Verified (fails with 400 due to missing JSON parser) | Live HTTP |
| `PATCH /api/tasks/:id` & `/task/:id` | Verified (404 on `/:id`; 200 no-op on `/task/:id`) | Live HTTP + isolated Express mount |
| `DELETE /api/tasks/:id` & restart persistence | Verified (204, persisted across restart) | Isolated `server.js` child process on temp `DATA_FILE` |
| Search latency & response ordering | Verified (1513ms for `"r"` vs 383ms for `"ravi"`) | Live HTTP |
| Concurrent `db.mutate()` & parallel `POST` | Verified (19/20 lost updates; 8/10 parallel POSTs lost) | Isolated Node script on temp `DATA_FILE` |
| Duplicate ID generation | Verified (new task gets `id: 25`, colliding with existing `id: 25`) | Isolated Express mount on temp `DATA_FILE` |
| `app.js` load crash, XSS, filter bug, duplicate listeners | Verified | Node `vm` simulation against real `public/app.js` & `public/index.html` |
| `isOverdue()` timezone boundary | Verified | Simulated IST (`+05:30`) & EST (`-05:00`) timestamps |
| Live Chrome visual / console / mobile viewport inspection | **Blocked** | Browser subagent could not connect to Chrome (`DevToolsActivePort` ENOENT — remote debugging disabled). CSS bugs confirmed via direct stylesheet inspection and viewport math. |

> After running live HTTP probes, `npm run reset` was executed to restore `data/tasks.json` back to the exact contents of `data/seed.json`.

---

## Summary of the 13 Confirmed Bugs

| # | Severity | Category | File & Line(s) | Summary |
|---|---|---|---|---|
| 1 | Critical | Backend | `server.js:10-11` | `express.json()` registered after `/api/tasks` router |
| 2 | High | Backend | `src/routes/tasks.js:72` | `PATCH` route path `/task/:id` mismatches frontend `/api/tasks/:id` |
| 3 | Medium | Backend | `src/routes/tasks.js:44-45` | Artificial inverse-length `sleep()` delay on search queries |
| 4 | Critical | Frontend JS | `public/index.html:21`, `public/app.js:26-27` | Form ID mismatch (`#taskForm` vs `#task-form`) crashes app on load |
| 5 | Critical | Frontend JS | `public/app.js:92` | Assignment `=` instead of `===` in status filter mutates all tasks to `done` |
| 6 | High | Frontend JS | `public/app.js:97` | Click listener attached inside `render()` causes duplicate handlers |
| 7 | High | Frontend JS | `public/app.js:53, 55` | Stored XSS via unescaped `innerHTML` interpolation |
| 8 | Medium | Frontend JS | `public/app.js:45` | `isOverdue()` compares against UTC date instead of local date |
| 9 | High | Frontend JS | `public/app.js:109-119` | Search race condition: stale responses overwrite newer results |
| 10 | Critical | CSS | `public/style.css:48` | `.toast-stack` covers viewport (`inset: 0; z-index: 40`) without `pointer-events: none` |
| 11 | High | CSS | `public/style.css:35, 51-54` | Hardcoded `repeat(3, 340px)` board overflows desktop (<1380px) and mobile |
| 12 | High | Data Consistency | `src/routes/tasks.js:57` | `id: tasks.length + 1` collides with existing IDs (gap at ID 7 in seed, and after deletes) |
| 13 | High | Data Consistency | `src/db.js:20-29` | Unlocked/non-atomic `mutate()` and `writeAll()` cause lost updates under concurrency |

---

## A. Backend Bugs

### BUG-01 — `express.json()` registered after `/api/tasks` router
- **Severity:** Critical
- **Category:** Backend
- **Location:** `server.js:10-11`
- **Expected behaviour:** JSON request bodies sent to `POST /api/tasks` and `PATCH /api/tasks/:id` are parsed into `req.body` before reaching route handlers.
- **Actual behaviour:** `req.body` is `undefined` inside every `/api/tasks` route.
  - `POST /api/tasks` fails with `400 {"error":"Title required (max 120 characters)"}`.
  - `PATCH /api/tasks/task/:id` silently applies no changes (only updating `updatedAt`).
- **Reproduction steps:**
  1. Start the server (`npm start`).
  2. Send `POST http://localhost:4102/api/tasks` with `Content-Type: application/json` and body `{"title":"Probe task","priority":"high"}`.
     - **Observed:** `400 {"error":"Title required (max 120 characters)"}`.
  3. Send `PATCH http://localhost:4102/api/tasks/task/1` with body `{"status":"doing"}`.
     - **Observed:** `200`, returned task still has `"status":"todo"` with a new `"updatedAt"` field.
- **Root cause:** `app.use('/api/tasks', require('./src/routes/tasks'))` (line 10) is mounted before `app.use(express.json({ limit: '20kb' }))` (line 11). Express executes middleware in registration order.
- **Recommended fix:** Move `app.use(express.json({ limit: '20kb' }));` above `app.use('/api/tasks', require('./src/routes/tasks'));`.
- **Test case:** Send `POST /api/tasks` with valid JSON payload; assert HTTP `201` and persisted fields match the submitted body. Send `PATCH /api/tasks/:id` with `{ status: 'doing' }`; assert returned task has `status === 'doing'`.

---

### BUG-02 — Mismatched `PATCH` route path (`/task/:id` instead of `/:id`)
- **Severity:** High
- **Category:** Backend
- **Location:** `src/routes/tasks.js:72` (consumer: `public/app.js:69`)
- **Expected behaviour:** Moving or updating a task via `PATCH /api/tasks/:id` updates the task and returns `200 { task }`.
- **Actual behaviour:** `PATCH /api/tasks/1` returns `404 Cannot PATCH /api/tasks/1` because the router only matches `/task/:id`.
- **Reproduction steps:**
  1. Send `PATCH http://localhost:4102/api/tasks/1` with body `{"status":"doing"}`.
     - **Observed:** `404` HTML error (`<pre>Cannot PATCH /api/tasks/1</pre>`).
  2. Send `PATCH http://localhost:4102/api/tasks/task/1` with the same body (on an isolated router with `express.json()` mounted first).
     - **Observed:** `200 OK`.
- **Root cause:** Route is defined as `router.patch('/task/:id', ...)` instead of `router.patch('/:id', ...)`, inconsistent with `router.delete('/:id', ...)` on line 86 and the frontend fetch call in `public/app.js:69` (`api('/api/tasks/${task.id}', { method: 'PATCH', ... })`).
- **Recommended fix:** Change line 72 from `router.patch('/task/:id', ...)` to `router.patch('/:id', ...)`.
- **Test case:** Call `PATCH /api/tasks/1` with `{ status: 'doing' }`; assert `200` and `task.status === 'doing'`, and verify persistence on `GET /api/tasks`.

---

### BUG-03 — Artificial inverse-length delay in search endpoint
- **Severity:** Medium
- **Category:** Backend
- **Location:** `src/routes/tasks.js:7, 44-45`
- **Expected behaviour:** Filtering ~24 in-memory JSON tasks returns immediately (a few milliseconds) regardless of query length.
- **Actual behaviour:** Shorter search queries are artificially delayed inversely proportional to length:
  - `q="r"` (len 1): **1513 ms** (21 matches)
  - `q="ra"` (len 2): **772 ms** (6 matches)
  - `q="rav"` (len 3): **513 ms** (4 matches)
  - `q="ravi"` (len 4): **383 ms** (4 matches)
  - `q="review login"` (len 12): **133 ms** (1 match)
- **Reproduction steps:**
  1. Time `GET /api/tasks?q=r` vs `GET /api/tasks?q=ravi`.
  2. Observe shorter queries consistently take ~1500 ms / `q.length`.
- **Root cause:** Line 45 executes `await sleep(Math.max(80, Math.round(1500 / q.length)))` with a misleading comment claiming broad queries miss a warm cache and scan an index (no cache or index exists). This causes sluggish search UX and makes the frontend race condition (BUG-09) deterministic.
- **Recommended fix:** Remove the artificial `sleep()` call (and unused `sleep` helper on line 7). *Note: fix BUG-09 on the frontend independently so out-of-order responses are still safe over slow networks.*
- **Test case:** Measure `GET /api/tasks?q=r`; assert response returns in `< 100 ms` with correct filtered matches.

---

## B. Frontend JavaScript Bugs

### BUG-04 — Form ID mismatch crashes `app.js` on startup
- **Severity:** Critical
- **Category:** Frontend JS
- **Location:** `public/index.html:21` and `public/app.js:26-27`
- **Expected behaviour:** `app.js` binds the submit handler to the "New task" form, attaches search listeners, and calls `load()` to populate the board.
- **Actual behaviour:** `$('#task-form')` returns `null`. Line 27 throws an uncaught `TypeError: Cannot read properties of null (reading 'addEventListener')`, halting script execution before `load()` or the search handler is ever reached. The board renders completely empty (0 cards, all counts `0`).
- **Reproduction steps:**
  1. Load `http://localhost:4102` (confirmed via Node `vm` against real `public/index.html` and `public/app.js`).
  2. Observed error: `TypeError: Cannot read properties of null (reading 'addEventListener')` at `public/app.js:27`.
- **Root cause:** HTML defines `<form id="taskForm">` (`public/index.html:21`, camelCase), while JS queries `$('#task-form')` (`public/app.js:26`, kebab-case).
- **Recommended fix:** Align the IDs (e.g., change `public/app.js:26` to `$('#taskForm')` or `public/index.html:21` to `id="task-form"`).
- **Test case:** Load the page and assert zero uncaught errors, `#taskForm` (or `#task-form`) submit handler is attached, and initial tasks render.

---

### BUG-05 — Assignment (`=`) instead of equality (`===`) in status filter
- **Severity:** Critical
- **Category:** Frontend JS
- **Location:** `public/app.js:92`
- **Expected behaviour:** Each column displays only tasks matching its status (`todo`, `doing`, or `done`), with accurate per-column counts.
- **Actual behaviour:** Every column displays **all tasks** and shows the total task count (e.g. `todo: 3, doing: 3, done: 3` for 3 sample tasks). After `render()` completes, **every task in `state.tasks` has been mutated to `status: 'done'`** (`['done', 'done', 'done']`), breaking subsequent move actions.
- **Reproduction steps:**
  1. Run `render()` with 3 tasks (one `todo`, one `doing`, one `done`).
  2. Observe each column receives all 3 tasks and all tasks end up with `task.status === 'done'`.
- **Root cause:** Line 92 uses single `=` (`state.tasks.filter((t) => t.status = status)`), which assigns the non-empty truthy string `status` to `t.status` on every task during each iteration (`'todo'`, then `'doing'`, then `'done'`).
- **Recommended fix:** Change `=` to strict equality `===`:
  ```js
  const items = state.tasks.filter((t) => t.status === status);
  ```
- **Test case:** Render tasks across all three statuses; assert each column contains only matching tasks, counts match per-column totals, and original `task.status` values are unchanged.

---

### BUG-06 — Click event listener attached inside `render()`
- **Severity:** High
- **Category:** Frontend JS
- **Location:** `public/app.js:97-106`
- **Expected behaviour:** One delegated `click` listener is registered on `#board` once on startup so clicking Move or Delete executes the action exactly once.
- **Actual behaviour:** Every call to `render()` attaches an additional `click` listener to `#board`. After 4 renders, 4 click listeners are registered (confirmed in `vm` simulation: `1` after 1st render, `4` after 4 renders). A single click on Forward/Back/Delete fires `N` duplicate API calls:
  - Clicking Forward once can jump a task across multiple columns.
  - Clicking Delete once fires multiple `DELETE` requests, resulting in spurious `404 Task not found` error toasts.
- **Reproduction steps:**
  1. Load the board (1 listener), trigger 3 re-renders (add/move/search/delete).
  2. Click a card's Delete or Forward button once and observe `N` duplicate HTTP requests.
- **Root cause:** `$('#board').addEventListener('click', ...)` is placed inside the `render()` function body instead of at top-level initialization.
- **Recommended fix:** Move the `$('#board').addEventListener('click', ...)` block outside `render()` so it runs once on initialization.
- **Test case:** Trigger 4 renders, click Delete/Forward once, and assert exactly 1 `DELETE`/`PATCH` request is sent.

---

### BUG-07 — Stored XSS via unescaped `innerHTML` interpolation
- **Severity:** High (Security)
- **Category:** Frontend JS
- **Location:** `public/app.js:53, 55` (injected at `public/app.js:93`)
- **Expected behaviour:** Task titles and assignees containing HTML or script characters are rendered safely as plain text.
- **Actual behaviour:** `${task.title}` and `${task.assignee || 'Unassigned'}` are interpolated directly into an HTML template string passed to `list.innerHTML`. Verified via `vm` simulation:
  - Title `<img src=x onerror=alert(1)>` renders verbatim as executable HTML inside `innerHTML`.
  - Assignee `<b>Evil</b>` renders verbatim as raw HTML inside `innerHTML`.
- **Reproduction steps:**
  1. Create or load a task with title `<img src=x onerror=alert(1)>` or assignee `<b>Evil</b>`.
  2. Render the board and inspect the card's `innerHTML`.
- **Root cause:** Lack of HTML escaping (or DOM construction via `textContent`) in `cardHtml(task)`.
- **Recommended fix:** Either build card elements using `document.createElement` + `textContent`, or escape all interpolated values (`&`, `<`, `>`, `"`, `'`) with an `escapeHtml()` helper (including `priority`, `due`, and `id`).
- **Test case:** Render a task with title `<img src=x onerror="window.__xss=1">` and assignee `<b>Eve</b>`; assert literal text is displayed and no `<img>` or `<b>` element is created inside the card.

---

### BUG-08 — `isOverdue()` compares due date against UTC date instead of local date
- **Severity:** Medium
- **Category:** Frontend JS
- **Location:** `public/app.js:45`
- **Expected behaviour:** A task due before the user's **local** calendar date (and not `done`) is marked overdue; a task due **today** locally is not overdue.
- **Actual behaviour:** `new Date().toISOString().slice(0, 10)` returns the **UTC** date string, causing wrong overdue flags around midnight in non-UTC timezones. Confirmed via timestamp simulation:
  - **IST (`+05:30`) at `01:00` on `2026-12-29` (`2026-12-28T19:30Z`):** app uses `2026-12-28`, so a task due `2026-12-28` is wrongly marked **not overdue** (`false`, expected `true`).
  - **EST (`-05:00`) at `20:00` on `2026-12-29` (`2026-12-30T01:00Z`):** app uses `2026-12-30`, so a task due `2026-12-29` (today!) is wrongly marked **overdue** (`true`, expected `false`).
- **Reproduction steps:**
  1. Set clock/timezone to a local time where UTC date differs from local date (e.g. `00:00–05:29 IST` or `19:00–23:59 EST`).
  2. Check `isOverdue({ due: yesterdayLocal, status: 'todo' })` or `isOverdue({ due: todayLocal, status: 'todo' })`.
- **Root cause:** `toISOString()` always converts to UTC before slicing `YYYY-MM-DD`.
- **Recommended fix:** Compute today's date from local date parts:
  ```js
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  ```
- **Test case:** Mock `Date` at `2026-12-28T19:30:00.000Z` in UTC+5:30 and `2026-12-30T01:00:00.000Z` in UTC-5:00; assert overdue checks match the local calendar date.

---

### BUG-09 — Search `load()` race condition (stale responses overwrite newer results)
- **Severity:** High
- **Category:** Frontend JS
- **Location:** `public/app.js:109-119`
- **Expected behaviour:** When typing rapidly or clearing the search box, the board always displays results matching the latest query in `#search`.
- **Actual behaviour:** Every `input` event fires an unguarded, non-abortable `fetch`. Out-of-order responses overwrite `state.tasks` unconditionally. Confirmed via live parallel requests for typing `r` → `ra` → `rav` → `ravi`:
  - Completion order: `ravi` (397 ms, 4 matches) → `rav` (515 ms, 4 matches) → `ra` (764 ms, 6 matches) → `r` (1513 ms, 21 matches).
  - The board settles showing all **21** results for `"r"` even though the input says `"ravi"`. Similarly, clearing the input returns immediately and is then overwritten 1.5 s later by the earlier `"r"` response.
- **Reproduction steps:**
  1. Type `"ravi"` quickly into `#search` (or type `"r"` then immediately backspace).
  2. Observe the board briefly shows 4 tasks, then reverts to 21 tasks matching `"r"`.
- **Root cause:** `load()` lacks a request sequence token and/or `AbortController` to cancel or discard superseded requests.
- **Recommended fix:** Track a monotonically increasing request ID (`const id = ++latestRequestId;`) and ignore any response where `id !== latestRequestId`, and/or abort the previous request with `AbortController`. Also consider minor debouncing on `input`.
- **Test case:** Simulate an earlier search request resolving after a later search request; assert `state.tasks` and rendered cards reflect only the latest query.

---

## C. CSS and Responsive Design Bugs

### BUG-10 — `.toast-stack` covers entire viewport and blocks all clicks
- **Severity:** Critical
- **Category:** CSS
- **Location:** `public/style.css:48`
- **Expected behaviour:** The toast container floats cleanly in the bottom-right corner without blocking pointer interactions on the rest of the page.
- **Actual behaviour:** Because `.toast-stack` uses `position: fixed; inset: 0; z-index: 40;` without `pointer-events: none;`, the invisible container overlays 100% of the viewport above the header, form, and board—intercepting every click and touch event even when empty.
- **Reproduction steps:**
  1. Inspect `public/style.css:48` (or test `document.elementFromPoint(...)` in DevTools on any control).
  2. Observe `#toasts` sits across `(0, 0)` to `(100vw, 100vh)` at `z-index: 40`.
- **Root cause:** Full-screen `inset: 0` positioning combined with default `pointer-events: auto`.
- **Recommended fix:** Add `pointer-events: none;` to `.toast-stack` (and set `pointer-events: auto;` on `.toast` only if interactive), and/or position it in the corner (`right: 16px; bottom: 16px;` instead of `inset: 0`).
- **Test case:** Verify in a browser that `document.elementFromPoint` over `#search`, the submit button, and card action buttons resolves to those controls, not `#toasts`.

---

### BUG-11 — Fixed `.board` grid widths overflow desktop and break mobile layout
- **Severity:** High
- **Category:** CSS / Responsive Design
- **Location:** `public/style.css:35` and `public/style.css:51-54`
- **Expected behaviour:** The 3 columns fit within standard desktop viewports without horizontal scrolling and stack cleanly on mobile (`<= 860px`).
- **Actual behaviour:**
  - `.board` defines `grid-template-columns: repeat(3, 340px); gap: 16px;` → minimum board width alone is `1052px`.
  - With the `260px` composer, `20px` gap, and `48px` horizontal padding, total minimum width is **`1380px`** — overflowing a standard `1280px` laptop screen by `100px`.
  - The `@media (max-width: 860px)` block only stacks `.layout` and resizes `.composer`; it never adjusts `.board`, so on a `375px` mobile screen the board overflows horizontally by **`725px`**.
- **Reproduction steps:**
  1. Check computed width at `1280x720` and `375x812` viewports.
  2. Compare `document.documentElement.scrollWidth` vs `window.innerWidth`.
- **Root cause:** Hardcoded pixel column widths (`340px`) instead of flexible `minmax(0, 1fr)` tracks and missing `.board` rule in the mobile media query.
- **Recommended fix:**
  - Desktop: use `grid-template-columns: repeat(3, minmax(0, 1fr)); min-width: 0;` on `.board`.
  - Mobile (`@media (max-width: 860px)`): add `.board { width: 100%; grid-template-columns: 1fr; }` (and optionally tighten padding).
- **Test case:** Load at `1280x720` and `375x812`; assert `document.documentElement.scrollWidth <= window.innerWidth` at both sizes and columns stack vertically on mobile.

---

## D. Data Consistency Bugs

### BUG-12 — Duplicate ID generation using `tasks.length + 1`
- **Severity:** High
- **Category:** Data Consistency / Backend
- **Location:** `src/routes/tasks.js:57` (exposed immediately by `data/seed.json`, which omits ID `7`)
- **Expected behaviour:** Every newly created task receives a unique ID strictly greater than all existing task IDs.
- **Actual behaviour:**
  - `data/seed.json` has **24 tasks** with IDs `1–6` and `8–25` (gap at `7`).
  - Creating a new task assigns `id: tasks.length + 1 = 25`, colliding directly with existing task **`"Prepare demo dataset"` (`id: 25`)**.
  - Verified on isolated Express mount: after `POST`, two tasks exist with `id === 25`.
  - Deleting task `1` (length becomes 23) and creating a new task assigns `id: 24`, colliding with existing task **`"Clean up error logs"` (`id: 24`)**.
  - Duplicate IDs break `PATCH`/`DELETE` (`find`/`findIndex` always hit only the first matching record).
- **Reproduction steps:**
  1. With `express.json()` enabled before the router, `POST /api/tasks` with `{"title":"New task"}`.
  2. Call `GET /api/tasks` and filter for `t.id === 25` → returns both `"Prepare demo dataset"` and `"New task"`.
- **Root cause:** Line 57 computes `id: tasks.length + 1` instead of computing the maximum existing ID plus 1.
- **Recommended fix:**
  ```js
  id: tasks.reduce((max, t) => Math.max(max, Number(t.id) || 0), 0) + 1,
  ```
- **Test case:** Start from `seed.json` (max ID 25, count 24), `POST` a new task → assert `id === 26`. Delete task `1`, `POST` another task → assert `id === 27` and all IDs remain unique.

---

### BUG-13 — Non-atomic / unlocked `db.mutate()` causes lost updates under concurrency
- **Severity:** High
- **Category:** Data Consistency / Backend
- **Location:** `src/db.js:20-29`
- **Expected behaviour:** Concurrent read-modify-write operations (`POST`, `PATCH`, `DELETE`) are serialized so no updates are lost and `data/tasks.json` is never left half-written/corrupted.
- **Actual behaviour:**
  - Verified directly against `db.mutate()` with 20 parallel appends: expected `44` tasks, actual **`25` tasks** (**19 lost updates**).
  - Verified via 10 parallel `POST /api/tasks` HTTP requests: all 10 returned `201 Created` (9 received duplicate `id: 25`), expected `34` tasks on disk, actual **`26` tasks** (**8 lost updates**).
- **Reproduction steps:**
  1. Fire 10 simultaneous `POST /api/tasks` requests (or 20 simultaneous `db.mutate()` calls).
  2. Read `data/tasks.json` afterward and compare task count against expected count.
- **Root cause:** `mutate(fn)` performs an unlocked async `readAll() → fn(tasks) → writeAll(tasks)`. Overlapping calls read the same stale snapshot and overwrite each other's changes. Additionally, `writeAll()` writes directly to `DATA_FILE` with `fs.writeFile` rather than writing to a temp file and atomically renaming it (`fs.rename`).
- **Recommended fix:** Serialize `mutate()` calls through an in-process promise queue/mutex so each mutation reads the latest committed state, and make `writeAll()` atomic by writing to a temp file in the same directory and calling `fs.rename()`.
- **Test case:** Fire 10 concurrent `POST /api/tasks` requests (with `express.json()` and `maxId + 1` fix); assert all 10 return `201`, have distinct IDs `26–35`, and all 34 tasks exist on disk.

---

## Minor / Suspected Observations (Outside the 13 Core Bugs)

These were observed during the audit and are worth noting for completeness, without inflating the confirmed intentional-bug count:

1. **Impossible calendar dates accepted (`src/routes/tasks.js:33`):** The regex `/^\d{4}-\d{2}-\d{2}$/` accepted `"2026-02-31"` with HTTP `201` on the isolated router test. Consider validating calendar roll-over via `Date` UTC components.
2. **Unnecessary file write on 404 (`src/routes/tasks.js:76-80`, `89-92`):** When `PATCH` or `DELETE` does not find a task, `db.mutate()` still writes the unchanged array back to disk.
3. **Newly created task bypasses active search filter (`public/app.js:33`):** Submitting a new task pushes it straight into `state.tasks` even if it does not match `state.query`.
4. **Low/Normal priority visual distinction (`public/style.css:41`):** Only `.card.priority-high` has a visual accent bar; `low` and `normal` look identical.
5. **Non-RESTful `due: ""` rejected on API (`src/routes/tasks.js:33`):** Empty string due dates return `400` via direct API calls (the frontend converts `""` to `null` in `app.js:30`).
6. **Non-numeric `:id` returns 404 (`src/routes/tasks.js:75, 88`):** `Number(req.params.id)` becomes `NaN` rather than returning a `400` invalid ID error.
7. **Missing `npm test` script (`package.json`):** Only `start` and `reset` exist right now; `START_HERE.md` asks participants to add `tests/` and an `npm test` script for submission.
8. **Browser live-check pending:** Once Chrome remote debugging is enabled (`chrome://inspect/#remote-debugging`), re-run the browser checks to confirm console output, computed styles, hit-testing on `#toasts`, and mobile overflow visually in Chrome.
