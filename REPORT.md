# RE:WIND 2026 — Project Report

**Team / Solo name:** TECH TITANS (Puram Charan Reddy, Laxmi Garimella, Lanka Kruthik, Darla Sai Charan)  
**Project / Track:** Track 02 — TaskFlow – Fix the task board  
**Repository URL:** https://github.com/darlasaicharan/02-taskflow

---

## 1. Problem Understanding

TaskFlow is a lightweight Kanban board web app (Node.js/Express backend, local JSON file storage, vanilla HTML/CSS/JS frontend) for managing tasks across **To do**, **In progress**, and **Done** columns with search, priorities, due-date warnings, toast notifications, and persistence across restarts. Across the backend, frontend, CSS, and data layer, 13 intentional defects broke task creation/updates, slowed and raced search, crashed the board on load, duplicated cards and listeners, allowed stored XSS, miscomputed overdue dates, blocked all clicks with an invisible overlay, overflowed desktop/mobile layouts, collided task IDs, and lost concurrent writes.

---

## 2. Bug Fixes

### Bug 01 — Express JSON middleware registered after `/api/tasks` router
- **Problem:** `POST /api/tasks` always failed with `400 {"error":"Title required (max 120 characters)"}` and `PATCH` ignored request body fields instead of creating or updating tasks.
- **Root cause:** `app.use('/api/tasks', ...)` was mounted before `app.use(express.json({ limit: '20kb' }))` in `server.js` (original lines 10–11), so `req.body` was `undefined` in all task routes.
- **Fix:** Moved `app.use(express.json({ limit: '20kb' }))` above `app.use('/api/tasks', require('./src/routes/tasks'))` (`server.js:10-11`).
- **Verification:** Ran `tests/regression.test.js` (`BUG-01: POST /api/tasks parses JSON request bodies`) via `npm test`. Before: failed (`400 !== 201`). After: passed (`201`, submitted fields returned and persisted).

### Bug 02 — Mismatched `PATCH` route path
- **Problem:** Moving or editing a task via `PATCH /api/tasks/:id` returned `404 Cannot PATCH /api/tasks/1` instead of updating the task.
- **Root cause:** `src/routes/tasks.js` (original line 72) registered `router.patch('/task/:id', ...)` while the frontend (`public/app.js:88`, original line 69) sends `PATCH /api/tasks/${task.id}` (matching `DELETE /:id`).
- **Fix:** Changed the route definition to `router.patch('/:id', ...)` (`src/routes/tasks.js:69`).
- **Verification:** Ran `BUG-02: PATCH /api/tasks/:id updates task status` via `npm test` and live `PATCH` smoke test across `doing` → `done` → `doing`. Before: failed (`404 !== 200`). After: passed (`200`, updated status persisted).

### Bug 03 — Artificial inverse-length delay in task search
- **Problem:** Short search queries were very slow (`q=r` took ~1.5 s) instead of filtering the small JSON array immediately, degrading UX and exposing the frontend search race condition.
- **Root cause:** `GET /api/tasks` ran `await sleep(Math.max(80, Math.round(1500 / q.length)))` in `src/routes/tasks.js` (original lines 7 and 44–45).
- **Fix:** Removed the unused `sleep` helper and the `await sleep(...)` call from `router.get('/')` (`src/routes/tasks.js:38-47`).
- **Verification:** Ran `BUG-03: GET /api/tasks?q=r responds without artificial sleep delay` via `npm test` and timed live queries. Before: failed (`1532ms >= 400ms`). After: passed (live `q=r` responded in `4ms`).

### Bug 04 — Frontend task form ID mismatch
- **Problem:** Opening the app threw an uncaught `TypeError` and stopped script execution before `load()` ran, leaving the board completely empty instead of displaying tasks.
- **Root cause:** `public/index.html:21` defines `<form id="taskForm">`, while `public/app.js` (original lines 26–27) queried `$('#task-form')`, returning `null` and crashing on `addEventListener`.
- **Fix:** Updated the selector in `public/app.js:26` to `const form = $('#taskForm');` to match the HTML without altering markup.
- **Verification:** Ran `BUG-04: Frontend starts without uncaught errors and matches form ID` via `npm test` (loads real form ID from `public/index.html` into Node `vm`). Before: failed (`TypeError: Cannot read properties of null (reading 'addEventListener')`). After: passed (zero errors, initial `fetch('/api/tasks')` ran).

### Bug 05 — Assignment (`=`) instead of equality (`===`) in status filtering
- **Problem:** Every column rendered all tasks with total counts (`3/3/3` instead of `1/1/1`), and every task's status in memory was overwritten to `'done'`.
- **Root cause:** `render()` in `public/app.js` (original line 92) wrote `state.tasks.filter((t) => t.status = status)`, assigning a truthy string instead of comparing statuses.
- **Fix:** Replaced `=` with strict equality `===` (`public/app.js:110`).
- **Verification:** Ran `BUG-05: render() filters tasks strictly by status without mutating them` via `npm test`. Before: failed (`3 !== 1`). After: passed (counts `1/1/1`, isolated columns, original statuses preserved as `['todo', 'doing', 'done']`).

### Bug 06 — Duplicate board click listeners attached inside `render()`
- **Problem:** Clicking Move or Delete once triggered multiple duplicate actions and API calls (growing by one per render), jumping tasks across columns or causing spurious `404` error toasts.
- **Root cause:** `$('#board').addEventListener('click', ...)` was called inside `render()` (`public/app.js`, original lines 97–106), adding another listener on every re-render.
- **Fix:** Moved the single delegated `#board` click listener outside `render()` (`public/app.js:116-125`) so it registers once on startup.
- **Verification:** Ran `BUG-06: Board click listener is registered once across multiple renders` via `npm test` (4 renders, 1 simulated delete click). Before: failed (`4 !== 1` listeners). After: passed (`1` listener, `1` `DELETE` request).

### Bug 07 — Stored XSS via unescaped `innerHTML`
- **Problem:** HTML or script tags inside task titles or assignees (e.g., `<img src=x onerror=...>`, `<script>...</script>`) were injected raw into the DOM instead of rendering as plain text.
- **Root cause:** `cardHtml()` in `public/app.js` (original lines 53 and 55) interpolated untrusted fields directly into an HTML template string passed to `list.innerHTML`.
- **Fix:** Added `escapeHtml(value)` (`public/app.js:43-51`) escaping `&`, `<`, `>`, `"`, and `'`, and applied it to all interpolated fields (`title`, `assignee`, `priority`, `id`, `due`) in `cardHtml()` (`public/app.js:62-82`). (`toast()`, `#form-msg`, and counts already use `textContent`.)
- **Verification:** Ran `BUG-07: Task titles and assignees are escaped to prevent stored XSS` via `npm test`. Before: failed (`Unescaped <img> found in HTML`). After: passed (escaped as `&lt;img` and `&lt;script`, no raw tags).

### Bug 08 — UTC date used instead of local calendar date in `isOverdue()`
- **Problem:** Overdue warnings flipped incorrectly near midnight in non-UTC timezones (e.g., IST `01:00` missed yesterday's overdue tasks; EST `20:00` flagged today's tasks as overdue).
- **Root cause:** `isOverdue()` in `public/app.js` (original line 45) used `new Date().toISOString().slice(0, 10)`, which always formats UTC date rather than local date.
- **Fix:** Built `YYYY-MM-DD` from local `getFullYear()`, `getMonth() + 1`, and `getDate()` (`public/app.js:53-60`).
- **Verification:** Ran `BUG-08: isOverdue() uses local calendar date instead of UTC date` via `npm test` with deterministic `FakeDate` values for IST (`+05:30`), EST (`-05:00`), and `done` tasks. Before: failed (`false !== true`). After: passed for all cases.

### Bug 09 — Stale search responses overwriting newer results
- **Problem:** When typing rapidly or clearing the search box, slower earlier responses arrived after faster newer ones and overwrote `state.tasks` with outdated results.
- **Root cause:** `load()` in `public/app.js` (original lines 109–119) issued unguarded, non-abortable `fetch()` calls with no ordering check.
- **Fix:** Added a monotonic `latestSearchId` counter and `AbortController` cancellation in `load()` (`public/app.js:127-148`), ignoring `AbortError` and discarding responses where `requestId !== latestSearchId`.
- **Verification:** Ran `BUG-09: Stale out-of-order search responses do not overwrite newer results` via `npm test` using manual deferred promises (`ravi` resolves before `r`). Before: failed (`['Ravi match', 'Stale broad match']`). After: passed (`['Ravi match']`).

### Bug 10 — Toast overlay blocking all pointer events
- **Problem:** The invisible toast container covered the full viewport and blocked clicks across the search bar, form, and task buttons even when no toast was shown.
- **Root cause:** `.toast-stack` in `public/style.css` (original line 48) used `position: fixed; inset: 0; ... z-index: 40;` without `pointer-events: none;`.
- **Fix:** Anchored `.toast-stack` to bottom-right (`right: 16px; bottom: 16px;`) and added `pointer-events: none;` (`public/style.css:48`).
- **Verification:** Ran CSS assertion `BUG-10: .toast-stack does not block pointer events on the interface` via `npm test`. Before: failed (missing `pointer-events: none`). After: passed. *(Manual browser hit-testing still pending — see Section 4.)*

### Bug 11 — Fixed board column widths causing desktop and mobile overflow
- **Problem:** The board overflowed `1280px` desktops (`1380px` minimum width) and `375px` mobile screens (by `725px`) instead of fitting desktop and stacking on mobile.
- **Root cause:** `.board` in `public/style.css` (original line 35) hardcoded `grid-template-columns: repeat(3, 340px);`, and `@media (max-width: 860px)` (original lines 51–54) had no `.board` override.
- **Fix:** Changed `.board` to `min-width: 0; grid-template-columns: repeat(3, minmax(0, 1fr));` (`public/style.css:35`) and added `.board { width: 100%; grid-template-columns: 1fr; }` inside `@media (max-width: 860px)` (`public/style.css:51-55`).
- **Verification:** Ran CSS assertion `BUG-11: .board uses flexible desktop columns and stacks on mobile` via `npm test`. Before: failed (fixed `340px` found). After: passed. *(Manual desktop/mobile browser visual check still pending — see Section 4.)*

### Bug 12 — Duplicate task IDs generated from `tasks.length + 1`
- **Problem:** Creating a task from `data/seed.json` (24 tasks, gap at ID `7`, max ID `25`) assigned duplicate `id: 25`, colliding with `"Prepare demo dataset"`. Deleting task `1` and creating another collided on `id: 24`.
- **Root cause:** `POST /api/tasks` in `src/routes/tasks.js` (original line 57) used `id: tasks.length + 1` instead of computing the highest existing ID.
- **Fix:** Changed ID generation to `tasks.reduce((max, t) => Math.max(max, Number(t.id) || 0), 0) + 1` (`src/routes/tasks.js:54`).
- **Verification:** Ran `BUG-12: New task IDs use max existing ID + 1 (no collisions with seed gap or deletions)` via `npm test`. Before: failed (`25 !== 26`). After: passed (`26`, then `27` after deleting ID `1`, all unique).

### Bug 13 — Unlocked / non-atomic database mutations losing updates
- **Problem:** Concurrent mutations lost updates (19/20 lost in parallel `mutate()` calls; 8/10 lost in parallel `POST` calls) and threw `SyntaxError: Unexpected end of JSON input` on overlapping reads. During live testing on Windows/OneDrive, rewriting unchanged files on `DELETE /api/tasks/9999` also triggered transient `EPERM` rename errors.
- **Root cause:** `src/db.js` (original lines 20–29) lacked a serialization queue around `readAll() → fn(tasks) → writeAll(tasks)` and overwrote `DATA_FILE` directly with non-atomic `fs.writeFile()`.
- **Fix:** Added a module-level `mutationQueue` promise chain (keeping the queue healthy on rejected callbacks), skipped writes when serialized JSON is unchanged (`after !== before`), wrote atomically via same-directory temp file + `fs.rename()` (with `.tmp` cleanup on failure), and added bounded exponential-backoff retries (`renameWithRetry`) for transient `EPERM`/`EBUSY`/`EACCES` errors (`src/db.js:20-65`).
- **Verification:** Ran `BUG-13: Concurrent db.mutate() calls are serialized without lost updates` via `npm test` (20 parallel appends) and live smoke test (10 parallel `POST`s + `DELETE /api/tasks/9999`). Before: failed (`SyntaxError: Unexpected end of JSON input`). After: passed (`44/44` tasks kept, `10/10` parallel `POST`s with unique IDs `27–36`, `DELETE /api/tasks/9999` returned `404`, `0` leftover `.tmp` files).

---

## 3. Testing Summary

- **Test command:** `npm test` (`node --test tests/regression.test.js tests/enhancements.test.js`)
- **Test results:**
  - **Before bug fixes** (original backup via `APP_ROOT`): **0 / 14 passed, 14 failed** (`5012.0721 ms`).
  - **After bug fixes:** **14 / 14 passed, 0 failed, 0 skipped** (`3216.3972 ms`).
  - **After UI enhancements:** **20 / 20 passed, 0 failed, 0 skipped** (`3436.0035 ms` — all 14 regression tests + 6 new enhancement tests).
- **Existing features checked:**
  - Automated E2E test (`tests/regression.test.js:509`): `GET /api/health` (`200 {"ok":true}`), validation rejecting empty title / unknown priority / bad due date (`400`), create (`201`, `id: 26`), edit + move (`200`), search by title and assignee, full server restart persistence, delete (`204`), and repeat delete (`404`).
  - Live smoke test on `http://localhost:4102` (post-fix): initial seed count (`24`), static assets (`200`), search speed (`"r"` `4ms`, `"ra"` `3ms`, `"rav"` `4ms`, `"ravi"` `3ms`), moving a task across `todo` → `doing` → `done` → `doing` with title edit, invalid inputs (`400`), missing `PATCH`/`DELETE` (`404`), and 10 parallel `POST`s (`10/10` `201`, unique IDs `27–36`, `35` total tasks, `0` `.tmp` files).
  - Live verification (post-enhancement): `/api/health` (`{"ok":true}`), legacy task normalization (`hasDescriptionDefault: true`), `400` on `2026-02-31` and `DELETE /api/tasks/abc`, combined `?priority=high&status=done` filter (`6` matches), and `200` on `/`, `/app.js`, `/style.css`.
  - Protected files verified unchanged by SHA-256 hash against the original backup (`data/seed.json` and `START_HERE.md`). `data/tasks.json` is excluded via `data/.gitignore` and not committed.

---

## 4. Remaining Issues

- **Manual browser visual pass pending:** Live Chrome inspection via DevTools was blocked in this environment (`DevToolsActivePort` not found / remote debugging disabled). Visual click-through verification of toast hit-testing (`BUG-10`), responsive layouts (`BUG-11`), calendar interaction, and the edit modal in a real browser has **not** yet been completed by automation.
- **Organizer submission check:** Ensure the final commit and `final` tag are pushed to your **organizer-assigned private repository** (not only the personal public repo created during testing).

---

## 5. Approach and Learning

I followed a red/green debugging workflow: audited every file first (`BUG_AUDIT.md`), backed up the original source and SHA-256 hashes of protected files, wrote 14 deterministic tests (`node:test` + `node:assert/strict`) that isolated each bug and confirmed all 14 failed before touching source code, then applied minimal root-cause fixes without adding dependencies. Key design choices included keeping a small `escapeHtml()` helper rather than rewriting card rendering, pairing `AbortController` with a request sequence ID so out-of-order responses can never overwrite newer state, and serializing JSON writes through a promise queue with atomic temp-file + `fs.rename()` writes. The most instructive catch came from live smoke testing inside OneDrive on Windows, where a redundant file rewrite on `DELETE /api/tasks/9999` triggered a transient `EPERM` rename error—fixed by skipping unchanged writes and adding bounded retries. AI assistance was used to audit the codebase, draft minimal fixes, enhancements, and tests, and run scripts; every change was verified independently against the unmodified backup (14/14 failing before), final `npm test` (20/20 passing after), live HTTP smoke tests, and SHA-256 checks on `data/seed.json` and `START_HERE.md`.

---

## 6. Enhancements Implemented (Post-Fix UI & Validation Upgrades)

Full details are documented in [ENHANCEMENTS.md](ENHANCEMENTS.md). All enhancements reuse the existing Express API and JSON file storage with **zero new dependencies**.

- **Consistent Priority Color System (`public/style.css`):** Unified `:root` palette applied across card left stripes, priority pill badges, filter/form/edit dropdowns, live indicator dots, calendar chips, and the selected-date panel:
  - **Low:** Green (`#2d8a4e` stripe / `#e7f6ec` background / `#1b6535` text)
  - **Normal (default):** Blue (`#2f6fc0` stripe / `#e8f1fc` background / `#1c4e8a` text)
  - **High:** Red (`#c93b31` stripe / `#fdecec` background / `#9c251d` text)
- **Interactive Monthly Calendar (`public/index.html`, `public/app.js`, `public/style.css`):**
  - **Board | Calendar** navigation toggle in the header using real task data from `/api/tasks`.
  - **Previous Month**, **Next Month**, **Today**, direct **Month** selector, and **Year** input (`1970–2100`).
  - Highlights today's local date and selected date, stacks priority-colored task chips (`+N more` overflow), opens the **Edit Task Modal** when clicking any task chip, and displays a **Selected Date Panel** with empty state and **"+ Add task for this date"** shortcut.
  - Stays synced across create, edit, move, and delete operations and collapses chips into compact count badges below `520px` for horizontal-overflow-free mobile use.
- **Local Due-Date Indicators (`public/app.js`):**
  - **Due Today:** Distinct amber/orange badge (`Due Today`), hidden on completed tasks.
  - **Overdue:** Red warning badge (`Overdue · <Mon D>`), never shown on `done` tasks.
  - **Upcoming:** Formatted as `Due Jan 5` (adds year for other years).
  - **No due date:** No misleading date badge rendered.
  - All date checks use local `getFullYear()`, `getMonth() + 1`, and `getDate()` (no UTC `toISOString()` shifts).
- **Enhanced Add & Edit Task Forms (`public/index.html`, `public/app.js`):**
  - Added optional **Description** (`max 1000` chars) and **Status** fields alongside Title, Assignee, Priority (default `normal`), and Due Date picker in both `#taskForm` and the new `#editModal` (Escape/backdrop close, inline Delete, live priority dot).
  - Validates required fields and real calendar dates, disables submit (`Saving…`) while saving to prevent duplicates, notifies if a newly added task is hidden by an active filter, and displays success/error toasts (including on delete).
- **Search & Multi-Condition Filtering (`public/index.html`, `public/app.js`):**
  - Combined AND filters for **Priority**, **Status**, **Assignee** (dynamically populated + `Unassigned`, preserved across empty searches), **Due** (`Due today`, `Overdue`, `Upcoming`, `No due date`), and **Specific date**, working together with `#search` (matches title, description, and assignee) across both Board and Calendar.
  - Includes **Clear filters** button and live `Showing X of Y tasks` summary.
- **Backward-Compatible Backend Validation & Defaults (`src/routes/tasks.js`):**
  - Added `description` support and safe read normalization for older tasks missing `priority`, `due`, `assignee`, or `description`.
  - Rejects impossible calendar dates (e.g., `2026-02-31` → `400`), accepts `due: ""` as `null`, rejects non-string `assignee` (`400`), returns `400` on invalid/non-numeric `:id`, and supports optional `?priority=`, `?status=`, `?assignee=`, and `?due=` query filters.
- **New Automated Tests (`tests/enhancements.test.js`):**
  - `ENH-01`..`ENH-06` verify CSS priority/due-date tokens, backend description/validation/legacy defaults/restart persistence, local due-date badges, multi-condition filters, calendar rendering/XSS/empty state, and client validation.
