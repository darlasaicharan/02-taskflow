# TaskFlow — Testing Report (`TESTING_REPORT.md`)

Date: 2026-12-29  
Command: `npm test` (`node --test tests/regression.test.js`)  
Node.js version: `v24.20.0` (compatible with Node.js >= 18)

---

## 1. Before-Fix vs After-Fix Automated Regression Matrix

Before-fix runs targeted an unmodified backup of the original source (`APP_ROOT=backup-original`). After-fix runs targeted the fixed workspace.

| Test Name | Before-Fix Result | After-Fix Result |
|---|---|---|
| `BUG-01: POST /api/tasks parses JSON request bodies` | FAIL (`400 !== 201`) | PASS |
| `BUG-02: PATCH /api/tasks/:id updates task status` | FAIL (`404 !== 200`) | PASS |
| `BUG-03: GET /api/tasks?q=r responds without artificial sleep delay` | FAIL (`1532ms >= 400ms`) | PASS |
| `BUG-04: Frontend starts without uncaught errors and matches form ID` | FAIL (`TypeError: Cannot read properties of null`) | PASS |
| `BUG-05: render() filters tasks strictly by status without mutating them` | FAIL (`3 !== 1`) | PASS |
| `BUG-06: Board click listener is registered once across multiple renders` | FAIL (`4 !== 1`) | PASS |
| `BUG-07: Task titles and assignees are escaped to prevent stored XSS` | FAIL (raw `<img>` in HTML) | PASS |
| `BUG-08: isOverdue() uses local calendar date instead of UTC date` | FAIL (UTC/local mismatch) | PASS |
| `BUG-09: Stale out-of-order search responses do not overwrite newer results` | FAIL (stale overwrite) | PASS |
| `BUG-10: .toast-stack does not block pointer events on the interface` | FAIL (missing `pointer-events: none`) | PASS |
| `BUG-11: .board uses flexible desktop columns and stacks on mobile` | FAIL (fixed `340px` track) | PASS |
| `BUG-12: New task IDs use max existing ID + 1 (no collisions with seed gap or deletions)` | FAIL (`25 !== 26`) | PASS |
| `BUG-13: Concurrent db.mutate() calls are serialized without lost updates` | FAIL (`SyntaxError: Unexpected end of JSON input`) | PASS |
| `E2E: Create, edit, move, search, delete, validation, and restart persistence` | FAIL (`400 !== 201`) | PASS |
| **Totals** | **0 / 14 passed** | **14 / 14 passed** |

Final `npm test` summary:
```text
ℹ tests 14
ℹ suites 0
ℹ pass 14
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3216.3972
```

---

## 2. Live Server Functional Smoke Test (`http://localhost:4102`)

| Check | Result |
|---|---|
| `GET /api/health` | `200 {"ok":true}` |
| `GET /api/tasks` (initial seed) | `24` tasks |
| Search `"r"` / `"ra"` / `"rav"` / `"ravi"` | `4ms` / `3ms` / `4ms` / `3ms` (21 / 6 / 4 / 4 matches) |
| `POST /api/tasks` (valid) | `201`, assigned `id: 26` |
| `PATCH /api/tasks/26` (`todo` → `doing` → `done` → `doing` + edit title) | `200`, all changes applied |
| Search by title (`"smoke"`) / assignee (`"maya"`) | `1` match / `1` match |
| Invalid empty title / priority / status / due format | All `400` |
| Missing task `PATCH /api/tasks/9999` & `DELETE /api/tasks/9999` | Both `404` |
| 10 parallel `POST /api/tasks` requests | `10/10` returned `201`, `10` unique IDs (`27–36`), `35` total tasks (0 lost) |
| `DELETE /api/tasks/26` | `204` |
| Static assets `/`, `/app.js`, `/style.css` | All `200` |
| Leftover `.tmp` files in `data/` | `0` |
| Server restart persistence (verified in E2E test) | Persisted created/edited/moved task across stop + restart |

---

## 3. Security & Integrity Checks

- **Stored XSS:** Neutralized via `escapeHtml()` on all interpolated values in `cardHtml()`; `toast()`, `#form-msg`, and counts use `textContent`.
- **Event listener leaks:** Delegated click handler registered once outside `render()`.
- **Data corruption / lost updates:** Promise queue serializes `mutate()`, no-op writes skipped, temp-file + `fs.rename()` with retry handles concurrent/OneDrive locks.
- **Duplicate IDs:** `max(id) + 1` prevents collisions with seed gap (`id: 7`) and after deletions.
- **Protected files:** `data/seed.json` unchanged (`True`), `START_HERE.md` unchanged (`True`).
- **Credentials / secrets:** None present in codebase.

---

## 4. Remaining Limitations / Notes

- **Live visual browser check:** Chrome remote debugging was unavailable (`DevToolsActivePort` ENOENT), so visual screenshot verification and live `elementFromPoint` testing in Chrome should be performed manually after enabling `chrome://inspect/#remote-debugging` or opening `http://localhost:4102` directly.
- **Git repository:** This workspace folder is not initialized as a Git repo (`fatal: not a git repository`). When submitting per `START_HERE.md`, copy/push into the organizer-assigned private repository and tag `final`.
- **Secondary non-core observations:** Calendar roll-over validation (e.g., rejecting `"2026-02-31"`) and filtering newly added tasks against an active search query were left unchanged to keep the diff strictly scoped to the 13 bugs.
