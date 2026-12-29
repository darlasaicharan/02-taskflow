# RE:WIND — PARTICIPANT SUBMISSION REPORT

## The Hackathon You Didn't Build

> **Submission note:** Replace every `TEAM CONFIRMATION REQUIRED` placeholder before submitting. Manual browser verification and Git submission are still pending according to the latest project audit. Do not mark those items complete until performed.

---

## 1. Team Details

| Field | Details |
|---|---|
| Team name | **TEAM CONFIRMATION REQUIRED** |
| Team ID | **TEAM CONFIRMATION REQUIRED** |
| Assigned track / project | Track 02 — TaskFlow – Fix the task board |
| Participant names | **TEAM CONFIRMATION REQUIRED** |
| Submission time | **TEAM CONFIRMATION REQUIRED** |

## 2. Codebase Understanding

### Purpose

TaskFlow is a lightweight team Kanban task-board web application. It organizes tasks across three workflow columns: **To do** (`todo`), **In progress** (`doing`), and **Done** (`done`). Users can create, view, edit, move, search, and delete tasks. Task data persists to a local JSON file across server restarts.

### Main features

- View tasks grouped by workflow column, with live per-column counts.
- Create tasks with a required title (maximum 120 characters), optional assignee (maximum 40 characters), priority (`low`, `normal`, `high`), and optional due date (`YYYY-MM-DD`).
- Edit task details and move tasks between workflow columns.
- Delete tasks.
- Search case-insensitively by task title or assignee.
- Show high-priority styling and overdue indicators for unfinished tasks.
- Display temporary toast notifications.
- Persist task changes to disk across server restarts.

### Technologies and architecture

- **Runtime:** Node.js `>=18` (the audit environment used Node.js `v24.20.0`).
- **Backend:** Express `^4.21.2`, providing REST API endpoints and static asset serving.
- **Storage:** Local JSON file at `data/tasks.json`, initialized from `data/seed.json` when the runtime file is absent.
- **Frontend:** Vanilla HTML5, CSS3, and JavaScript (ES2022); no frontend framework, bundler, or build step.
- **Testing:** Node.js built-in `node:test` and `node:assert/strict`.

### Important files and components

| File | Responsibility |
|---|---|
| `server.js` | Express entry point, middleware registration, `/api/health`, error handling, database initialization, and static assets |
| `src/db.js` | JSON file storage layer: initialization, reads, serialized mutations, and atomic writes |
| `src/routes/tasks.js` | Task REST routes, input validation, task search, ID generation, and CRUD operations |
| `public/index.html` | Frontend markup, task form, search, board columns, and toast container |
| `public/app.js` | Frontend state, API requests, rendering, event delegation, XSS escaping, overdue calculation, and race-safe search |
| `public/style.css` | Application styling, board grid, toast positioning, and responsive layout |
| `data/seed.json` | Seed data containing 24 tasks; preserved unchanged |
| `data/tasks.json` | Runtime task data generated from the seed file; must not be committed |
| `tests/regression.test.js` | 14 automated regression and end-to-end tests |
| `package.json` | Project scripts and dependencies |
| `START_HERE.md` | Organizer-provided project instructions; preserved unchanged |

### How the components work together

The browser frontend in `public/app.js` communicates with the Express backend using `fetch()` through an API helper. It calls `GET /api/tasks` (optionally with a search query), `POST /api/tasks`, `PATCH /api/tasks/:id`, and `DELETE /api/tasks/:id`.

`server.js` registers JSON body-parsing middleware before mounting the tasks router. The router in `src/routes/tasks.js` validates request data and performs CRUD operations through `src/db.js`.

The storage module reads and writes `data/tasks.json`. Mutations are serialized through a promise queue to prevent concurrent requests from overwriting one another. Updates are written to a temporary file and then renamed over the data file to avoid exposing partially written JSON.

### Run commands

```bash
npm install
npm start
npm test
npm run reset
```

The application listens on `http://localhost:4102` by default (or the port specified by `process.env.PORT`). `npm run reset` restores `data/tasks.json` from `data/seed.json`.

## 3. Defects Identified and Fixed

The following entries cover the 13 assigned defects. Current line references refer to the final code as reported by the project audit; original buggy locations are included where available.

### Defect Entry 01 — BUG-01

- **Defect ID / reference:** BUG-01
- **Severity:** Critical
- **File and line:** `server.js:10–11` (original buggy registration order: `server.js:10–11`)
- **A. Symptom:** Valid `POST /api/tasks` requests returned HTTP 400 with a title-required validation error. PATCH requests could not access the submitted JSON fields.
- **B. Root cause:** The tasks router was mounted before `express.json()`. Express runs middleware in registration order, so the route handlers received an undefined `req.body`.
- **C. Fix:** Registered `app.use(express.json({ limit: '20kb' }))` before mounting `/api/tasks`, ensuring JSON request bodies are parsed before reaching the route handlers.
- **D. Verification:** Automated test `BUG-01: POST /api/tasks parses JSON request bodies`; live POST smoke test returned HTTP 201 and persisted the submitted fields.
- **E. Evidence:** Before-fix log reported expected 201 but received 400. After-fix test passed (`tests/regression.test.js:153`).

### Defect Entry 02 — BUG-02

- **Defect ID / reference:** BUG-02
- **Severity:** High
- **File and line:** `src/routes/tasks.js:69` (original buggy line: `src/routes/tasks.js:72`; frontend caller: `public/app.js:88`)
- **A. Symptom:** Updating or moving a task through `PATCH /api/tasks/:id` returned 404.
- **B. Root cause:** The router used `/task/:id`, which produced `/api/tasks/task/:id` and did not match the URL called by the frontend.
- **C. Fix:** Changed the route to `router.patch('/:id', ...)`, matching the frontend URL and the route structure used by DELETE.
- **D. Verification:** Automated test `BUG-02: PATCH /api/tasks/:id updates task status`; live smoke test successfully moved a task through `doing`, `done`, and `doing`, and edited its title. The endpoint returned HTTP 200.
- **E. Evidence:** Before-fix test expected 200 but received 404. After-fix test passed (`tests/regression.test.js:175`).

### Defect Entry 03 — BUG-03

- **Defect ID / reference:** BUG-03
- **Severity:** Medium
- **File and line:** `src/routes/tasks.js:4–6, 42–44` (original delay/helper at `src/routes/tasks.js:7, 44–45`, removed)
- **A. Symptom:** Search responses were artificially slow. The query `r` took approximately 1,513 ms in the live audit; shorter queries were slower than longer queries.
- **B. Root cause:** The GET search route awaited an artificial delay calculated as `Math.max(80, Math.round(1500 / q.length))`, despite searching a small in-memory array.
- **C. Fix:** Removed the `sleep` helper and the artificial delay from the GET route.
- **D. Verification:** Automated test `BUG-03: GET /api/tasks?q=r responds without artificial sleep delay`; live timings were approximately 4 ms (`r`), 3 ms (`ra`), 4 ms (`rav`), and 3 ms (`ravi`).
- **E. Evidence:** Before-fix test recorded 1,532 ms. After-fix test passed (`tests/regression.test.js:192`). The test duration includes child-server startup; live query timings are recorded separately.

### Defect Entry 04 — BUG-04

- **Defect ID / reference:** BUG-04
- **Severity:** Critical
- **File and line:** `public/app.js:26`, `public/index.html:21` (original mismatch in `public/app.js:26–27`)
- **A. Symptom:** The frontend threw an uncaught TypeError during startup. The board remained empty because later initialization and fetch logic did not run.
- **B. Root cause:** The HTML form ID was `taskForm`, while JavaScript queried `#task-form`. The selector returned `null`, and calling `addEventListener()` on it crashed the script.
- **C. Fix:** Updated the JavaScript selector to `$('#taskForm')` so it matches the HTML ID.
- **D. Verification:** Automated Node VM test `BUG-04: Frontend starts without uncaught errors and matches form ID` checked the real HTML form ID and verified that initialization proceeded and the initial fetch ran.
- **E. Evidence:** Before-fix log recorded `Cannot read properties of null (reading 'addEventListener')`. After-fix test passed (`tests/regression.test.js:208`).

### Defect Entry 05 — BUG-05

- **Defect ID / reference:** BUG-05
- **Severity:** Critical
- **File and line:** `public/app.js:110` (original buggy line: `public/app.js:92`)
- **A. Symptom:** Each board column displayed all tasks, and rendering changed every task's status to `done`.
- **B. Root cause:** The status filter used assignment (`t.status = status`) instead of comparison. The assignment mutated each task and returned a truthy status string, so tasks passed the filter incorrectly.
- **C. Fix:** Replaced the assignment with strict equality: `t.status === status`.
- **D. Verification:** Automated VM test used one task in each status. It verified one task per column and confirmed that the original task statuses remained unchanged.
- **E. Evidence:** Before-fix assertion reported `3 !== 1`. After-fix test passed (`tests/regression.test.js:221`).

### Defect Entry 06 — BUG-06

- **Defect ID / reference:** BUG-06
- **Severity:** High
- **File and line:** `public/app.js:116–125` (original listener at `public/app.js:97–106`, inside `render()`)
- **A. Symptom:** A single Forward, Back, or Delete click could trigger multiple actions or API requests as the board was rendered repeatedly.
- **B. Root cause:** The delegated board click listener was registered inside `render()`. Every render added another listener without removing earlier listeners.
- **C. Fix:** Moved the delegated `#board` click listener outside `render()` so it is registered once during initialization.
- **D. Verification:** Automated VM test executed four renders and simulated one delete click. It observed one registered listener and one DELETE request.
- **E. Evidence:** Before-fix test found four listeners instead of one. After-fix test passed (`tests/regression.test.js:244`).

### Defect Entry 07 — BUG-07

- **Defect ID / reference:** BUG-07
- **Severity:** High (Security)
- **File and line:** `public/app.js:43–51, 62–82` (original unsafe interpolation at `public/app.js:53, 55`)
- **A. Symptom:** HTML or script payloads placed in task titles or assignees could be inserted as markup when task cards were rendered, creating a stored cross-site scripting (XSS) risk.
- **B. Root cause:** Untrusted task fields were interpolated directly into an HTML template assigned to `innerHTML` without escaping.
- **C. Fix:** Added `escapeHtml()` to escape ampersands, angle brackets, double quotes, and single quotes. Applied it to interpolated card fields: title, assignee, priority, ID, and due date. Other noted UI output uses `textContent`.
- **D. Verification:** Automated VM test rendered XSS payloads in title and assignee fields and verified that raw `<img>` and `<script>` tags were absent and escaped text was present.
- **E. Evidence:** Before-fix test found an unescaped `<img>` tag. After-fix test passed (`tests/regression.test.js:287`).

### Defect Entry 08 — BUG-08

- **Defect ID / reference:** BUG-08
- **Severity:** Medium
- **File and line:** `public/app.js:53–60` (original buggy line: `public/app.js:45`)
- **A. Symptom:** Overdue indicators could be incorrect around midnight in time zones different from UTC.
- **B. Root cause:** `toISOString()` converts a date to UTC before extracting the date string. That UTC date can differ from the user's local calendar date.
- **C. Fix:** Constructed the comparison date using local `getFullYear()`, `getMonth() + 1`, and `getDate()` values, with zero-padding.
- **D. Verification:** Automated VM test used a deterministic fake date to simulate IST and EST boundary cases and checked that completed tasks were not marked overdue.
- **E. Evidence:** Before-fix test reported an overdue mismatch (`false !== true`). After-fix test passed (`tests/regression.test.js:308`).

### Defect Entry 09 — BUG-09

- **Defect ID / reference:** BUG-09
- **Severity:** High
- **File and line:** `public/app.js:127–148` (original unguarded search logic at `public/app.js:109–119`)
- **A. Symptom:** When users typed quickly, an older, slower search response could arrive after a newer response and replace the newer results.
- **B. Root cause:** Multiple fetch requests ran without cancellation or response-order checks. Every response updated `state.tasks` regardless of whether it represented the latest query.
- **C. Fix:** Added a monotonically increasing `latestSearchId` and `AbortController` cancellation. Superseded requests are aborted where supported, and responses with an outdated request ID are ignored.
- **D. Verification:** Automated VM test used deferred promises to resolve the newer `ravi` response first and the older `r` response second. The final state retained only the newer results.
- **E. Evidence:** Before-fix test showed stale results appended/overwriting the newer result. After-fix test passed (`tests/regression.test.js:348`).

### Defect Entry 10 — BUG-10

- **Defect ID / reference:** BUG-10
- **Severity:** Critical
- **File and line:** `public/style.css:48` (original buggy rule at `public/style.css:48`)
- **A. Symptom:** The toast container covered the viewport and could intercept mouse or touch interactions even when no toast was visible.
- **B. Root cause:** `.toast-stack` used `position: fixed` and `inset: 0` with a high z-index, but did not disable pointer events. Its full-screen box could therefore intercept input.
- **C. Fix:** Anchored the toast stack to the bottom-right using `right: 16px` and `bottom: 16px`, and added `pointer-events: none`.
- **D. Verification:** Automated CSS assertion confirmed the toast rule contains `pointer-events: none` and the updated positioning. **A live browser hit-testing check has not been completed.**
- **E. Evidence:** Before-fix test reported the missing pointer-events rule. After-fix test passed (`tests/regression.test.js:398`). Manual `elementFromPoint()` verification remains pending.

### Defect Entry 11 — BUG-11

- **Defect ID / reference:** BUG-11
- **Severity:** High
- **File and line:** `public/style.css:35, 51–55` (original fixed-width rules at `public/style.css:35, 51–54`)
- **A. Symptom:** The three fixed-width board columns caused horizontal overflow on narrower desktop and mobile viewports. The audit calculated approximately 100 px overflow at 1280 px and 725 px at 375 px.
- **B. Root cause:** The board used `repeat(3, 340px)`, forcing three fixed-width tracks. The mobile media query did not change the board to a single column.
- **C. Fix:** Changed desktop columns to `repeat(3, minmax(0, 1fr))`, added `min-width: 0`, and set the board to `grid-template-columns: 1fr` within the existing `max-width: 860px` media query.
- **D. Verification:** Automated CSS assertion confirmed flexible desktop columns and a single mobile column. **Actual browser rendering and scroll-width checks at desktop and mobile sizes have not been completed.**
- **E. Evidence:** Before-fix test found the fixed `340px` column width. After-fix test passed (`tests/regression.test.js:406`). Manual responsive browser verification remains pending.

### Defect Entry 12 — BUG-12

- **Defect ID / reference:** BUG-12
- **Severity:** High
- **File and line:** `src/routes/tasks.js:54` (original buggy line: `src/routes/tasks.js:57`)
- **A. Symptom:** New tasks could receive an ID already used by an existing task. The seed data contains 24 tasks with a maximum ID of 25 and a gap at ID 7; using the task count produced ID 25 again. Deleting a task could also cause another collision.
- **B. Root cause:** IDs were generated using `tasks.length + 1`, which assumes IDs are consecutive and never deleted.
- **C. Fix:** Generate the next ID from the maximum existing numeric ID plus one using `reduce()`.
- **D. Verification:** Automated test verified the seed maximum of 25 produces ID 26 and that deletion does not cause reuse. Live parallel POST test created 10 tasks with unique IDs 27–36.
- **E. Evidence:** Before-fix test expected 26 but received 25. After-fix test passed (`tests/regression.test.js:420`).

### Defect Entry 13 — BUG-13

- **Defect ID / reference:** BUG-13
- **Severity:** High
- **File and line:** `src/db.js:20–65` (original unsafe mutation/write logic at `src/db.js:20–29`)
- **A. Symptom:** Concurrent mutations could overwrite one another, losing updates. Concurrent reads could also encounter partially written JSON and fail with `SyntaxError: Unexpected end of JSON input`.
- **B. Root cause:** Mutations performed an unlocked read-modify-write sequence. The storage layer wrote directly to the target JSON file, allowing concurrent writes to overlap and exposing incomplete file contents.
- **C. Fix:** Added a module-level promise queue to serialize mutations. The implementation skips disk writes when the serialized data is unchanged, writes changed data to a unique temporary file in the same directory, and atomically replaces the data file using `fs.rename()`. It also retries transient Windows/OneDrive `EPERM`, `EBUSY`, and `EACCES` rename errors with bounded exponential backoff and cleans up temporary files on errors.
- **D. Verification:** Automated test ran 20 parallel mutations and verified that all updates were retained. Live testing ran 10 parallel POST requests and confirmed 10 unique IDs, no lost updates, correct 404 handling for a missing task, and no leftover temporary files.
- **E. Evidence:** Before-fix log included `SyntaxError: Unexpected end of JSON input`. After-fix test passed (`tests/regression.test.js:460`); live smoke test reported 10/10 successful POSTs and zero leftover `.tmp` files.

## 4. Additional Defects Discovered (If Any)

### Additional runtime hardening issue fixed

During live verification of BUG-13, a transient Windows/OneDrive file-lock issue was observed. A DELETE request for a nonexistent task returned HTTP 500 because a rename operation encountered `EPERM`; the mutation also attempted an unnecessary write even though the task list had not changed.

- **Location:** `src/db.js` (reported around lines 22–35 and 56–60).
- **Issue:** Transient file-handle locks could prevent the temporary file from replacing `tasks.json`; no-op mutations could trigger needless writes.
- **Implemented fix:** Skip writes when the serialized data is unchanged and retry transient rename errors with bounded backoff.
- **Verification:** After the hardening change and server restart, missing-task PATCH and DELETE returned 404, 10/10 parallel POST requests succeeded, no temporary files remained, and the regression suite passed 14/14.
- **Counting note:** This is an additional hardening issue addressed within the BUG-13 storage fix, not a separately assigned defect.

### Other observations not fixed

The audit recorded the following observations as unimplemented or outside the assigned 13-defect scope. They must not be represented as completed fixes:

1. `src/routes/tasks.js:32` — date format validation accepts impossible calendar dates such as `2026-02-31`.
2. `src/routes/tasks.js:32` — direct API input `due: ""` is rejected, although the frontend converts an empty date to `null`.
3. `public/app.js:33` — a newly created task may appear even when it does not match the active search query.
4. `src/routes/tasks.js:72, 85` — nonnumeric task IDs return 404 rather than a more specific 400 response.
5. `src/routes/tasks.js:22` — a non-string assignee value may be coerced to a string.
6. `public/style.css:41` — low and normal priorities do not have distinct visual styling.
7. `public/style.css:20–21, 35` — the 861–1050 px range was noted as visually snug, although the audit did not report horizontal overflow.

## 5. Regression Testing

### Test suite

- **Test file:** `tests/regression.test.js` (565 lines; 14 tests).
- **Command:** `npm test`
- **Package script:** `node --test tests/regression.test.js`
- **Required setup:** Node.js `>=18` and `npm install` (Express dependency).
- **Test isolation:** The suite uses temporary directories and ephemeral ports. The audit reports that tests do not modify the project's `data/tasks.json` or `data/seed.json`.

### Testing summary

| Test / feature | Result | Notes |
|---|---|---|
| JSON body parsing | PASS | POST returns 201 with submitted JSON fields |
| PATCH endpoint | PASS | PATCH `/api/tasks/:id` updates task fields |
| Search performance | PASS | Artificial delay removed; live query timings approximately 3–4 ms |
| Frontend startup and form ID | PASS | No startup TypeError; HTML and JavaScript form IDs match |
| Status filtering | PASS | Correct per-column filtering; task statuses are not mutated |
| Event listener registration | PASS | One delegated listener remains after repeated renders |
| XSS protection | PASS | Untrusted title and assignee values are HTML-escaped |
| Local date handling | PASS | Overdue calculation uses local calendar date |
| Search race condition | PASS | Older out-of-order response does not replace newer results |
| Toast pointer events | PASS (CSS assertion) | Rule includes `pointer-events: none`; browser hit-testing pending |
| Responsive board layout | PASS (CSS assertion) | Flexible desktop tracks and one-column mobile rule; browser visual check pending |
| Unique task IDs | PASS | Uses maximum existing ID plus one |
| Concurrent DB mutations | PASS | Parallel mutations retain updates and leave no temporary files |
| End-to-end lifecycle and persistence | PASS | Create, edit, move, search, validation, delete, and restart persistence |

### Test execution results

The recorded final `npm test` run reported:

```text
> taskflow@1.3.0 test
> node --test tests/regression.test.js

✔ BUG-01: POST /api/tasks parses JSON request bodies
✔ BUG-02: PATCH /api/tasks/:id updates task status
✔ BUG-03: GET /api/tasks?q=r responds without artificial sleep delay
✔ BUG-04: Frontend starts without uncaught errors and matches form ID
✔ BUG-05: render() filters tasks strictly by status without mutating them
✔ BUG-06: Board click listener is registered once across multiple renders
✔ BUG-07: Task titles and assignees are escaped to prevent stored XSS
✔ BUG-08: isOverdue() uses local calendar date instead of UTC date
✔ BUG-09: Stale out-of-order search responses do not overwrite newer results
✔ BUG-10: .toast-stack does not block pointer events on the interface
✔ BUG-11: .board uses flexible desktop columns and stacks on mobile
✔ BUG-12: New task IDs use max existing ID + 1
✔ BUG-13: Concurrent db.mutate() calls are serialized without lost updates
✔ E2E: Create, edit, move, search, delete, validation, and restart persistence

ℹ tests 14
ℹ pass 14
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3216.3972
```

**Before-fix comparison:** The preserved before-fix test log reports 14 tests, 0 passed, and 14 failed (duration approximately 5012 ms). The audit reports that each test was arranged to fail for its corresponding defect.

### Existing features re-tested

The live smoke test against `http://localhost:4102` reported:

- `/api/health` returned HTTP 200 with `{"ok":true}`.
- `/`, `/app.js`, and `/style.css` returned HTTP 200.
- Initial seed dataset contained 24 tasks.
- Search queries `r`, `ra`, `rav`, and `ravi` completed in approximately 4, 3, 4, and 3 ms.
- Task creation returned 201; editing and moving tasks worked; title and assignee search returned matching results; deletion returned 204.
- Invalid title, priority, status, and due-date format inputs returned 400.
- Missing-task PATCH and DELETE requests returned 404.
- Ten parallel POST requests returned 10 successful responses with unique IDs 27–36.
- Restart persistence was covered by the end-to-end automated test.

## 6. Challenges and Decisions

### Concurrent JSON file mutations

The original read-modify-write flow was unsafe under concurrent requests. A module-level promise queue was selected to serialize mutations without introducing an external database or dependency. Rejections are isolated so a failed mutation does not permanently block the queue.

### Atomic writes on Windows/OneDrive

Writing directly to the JSON file risked exposing partially written content. The implementation now writes to a unique temporary file in the same directory and renames it over the data file. Live testing revealed transient Windows/OneDrive `EPERM`, `EBUSY`, and `EACCES` rename locks, so bounded exponential-backoff retries and no-op write skipping were added.

### Stored XSS prevention

A focused `escapeHtml()` helper was selected to escape all interpolated task-card values. This retained the existing template structure while preventing untrusted task fields from being interpreted as HTML.

### Search response ordering

A monotonically increasing request ID and `AbortController` were combined. Cancellation reduces unnecessary work, while the request-ID check ensures that an older response cannot overwrite the latest results even if it resolves after cancellation.

### Frontend event handling

The delegated board click listener was moved out of `render()` and registered once. This avoids accumulating event handlers after repeated renders.

### Responsive layout

Fixed-width grid tracks were replaced with flexible `minmax(0, 1fr)` tracks for desktop. The existing mobile breakpoint now switches the board to one column. A browser-based visual check remains outstanding.

### Approaches deferred

The project audit records calendar rollover validation, search debouncing, filtering a newly created task against an active search query, and returning 400 for nonnumeric task IDs as deferred or unimplemented. These are not claimed as completed fixes.

## 7. Final Summary

- **Total assigned defects fixed:** 13 of 13 (`BUG-01` through `BUG-13`).
- **Additional defects discovered and fixed:** One runtime hardening issue related to transient Windows/OneDrive rename locks and redundant no-op writes, addressed as part of BUG-13.
- **Main improvements:** Restored JSON body parsing and PATCH routing; removed artificial search latency; corrected frontend startup, filtering, and event handling; mitigated stored XSS; corrected local overdue-date calculation; prevented stale search results; restored toast interaction and responsive layout rules; generated unique task IDs; and serialized and hardened JSON persistence.
- **Known issues remaining:** Manual desktop/mobile browser visual inspection has not been verified. Several minor edge-case observations listed in Section 4 remain unimplemented. The project has not yet been placed in the organizer-assigned Git repository, committed, pushed, or tagged.
- **Team contribution summary:** **TEAM CONFIRMATION REQUIRED**.

## 8. Submission Checklist

| Checklist item | Current status | Notes |
|---|---|---|
| Report saved as `REPORT.md` | Draft prepared | Review placeholders and save in the final submission folder |
| Every defect has an explanation | YES, based on audit | All 13 entries include symptom, root cause, file/line, fix, and verification |
| Regression tests included | YES, per audit | `tests/regression.test.js` contains 14 tests |
| Test execution instructions included | YES | Run `npm install`, then `npm test` |
| Final code files included | Reported YES | Confirm final copy in the organizer repository |
| `data/tasks.json` excluded | NOT YET VERIFIED BY GIT | It is listed in `data/.gitignore`, but no Git repository was present during the audit |
| `data/seed.json` unchanged | YES, hash verified | SHA-256 recorded by audit: `B232B3FE01177E351DEB6AE16C41047316FE7FE89D3B81E2045E652983004B7F` |
| `START_HERE.md` unchanged | YES, hash verified | SHA-256 recorded by audit: `13A2CB994F0BBE26B1C51640F24B2E075BEFD69DD4E985D6F92D7E34A604EAEF` |
| Manual desktop/mobile browser check | PENDING | Verify board, toast click-through, and responsive layout in Chrome |
| Organizer-assigned Git repository | NO / PENDING | Project folder was not a Git repository at the time of audit |
| Final code committed and pushed | NO / PENDING | Complete after copying to or cloning the assigned repository |
| Required `final` tag created and pushed | NO / PENDING | Follow organizer instructions after commit and push |

### Submission commands (after entering the organizer-assigned repository)

First inspect the repository and confirm the correct files are staged. Ensure `data/tasks.json` is excluded. Then, following the organizer's instructions, commit and push the final code and create/push the required tag:

```bash
git status
git add .
git status
git commit -m "Fix TaskFlow defects and add regression tests"
git push origin HEAD
git tag -a final -m "submission"
git push origin final
```

Do not run `git add .` until you have confirmed that `data/tasks.json`, `node_modules/`, and temporary files are ignored or excluded.

---

## Declaration

We confirm that the information in this report accurately represents the work completed by our team during RE:WIND.

**Team representative:** TEAM CONFIRMATION REQUIRED

**Date:** TEAM CONFIRMATION REQUIRED
