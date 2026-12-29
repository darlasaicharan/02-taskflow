# TaskFlow — Debugging Log (`DEBUGGING_LOG.md`)

Date: 2026-12-29

## Phase 1 — Discovery & Audit
1. Installed dependencies (`npm install`) and started the baseline server on `http://localhost:4102`.
2. Audited every application file: `server.js`, `src/db.js`, `src/routes/tasks.js`, `public/index.html`, `public/app.js`, `public/style.css`, `package.json`, `data/seed.json`, `START_HERE.md`.
3. Confirmed all 13 intentional bugs via live HTTP probes, isolated Node scripts, Node `vm` frontend simulations, and CSS analysis. Recorded full findings in `BUG_AUDIT.md`.
4. Noted that Chrome remote debugging (`DevToolsActivePort`) was unavailable in this environment, so live visual browser inspection was deferred while all logic/API/concurrency/DOM checks ran deterministically.

## Phase 2 — Backup & Regression Tests (Red Phase)
1. Recorded SHA-256 hashes of protected files `data/seed.json` and `START_HERE.md` and backed up the original unmodified source to scratch storage.
2. Checked Git status (`fatal: not a git repository` — noted for submission) and verified `data/.gitignore` already excludes `tasks.json`.
3. Created `tests/regression.test.js` using Node's built-in `node:test` and `node:assert/strict` (13 bug-specific regression tests + 1 end-to-end persistence/validation test).
4. Added `"test": "node --test tests/regression.test.js"` to `package.json`.
5. Ran `npm test` against the unmodified backup (`APP_ROOT=backup-original`) with `aliasFormId` isolation for BUG-05 through BUG-09 so every test failed specifically for its own root cause.
6. Result: **0/14 passed, 14/14 failed**, including catching a real `SyntaxError: Unexpected end of JSON input` race in `src/db.js` (BUG-13).

## Phase 3 — Root-Cause Fixes (Green Phase)
1. `server.js`: moved `express.json({ limit: '20kb' })` above `/api/tasks` router (BUG-01).
2. `src/routes/tasks.js`: fixed `PATCH` path to `/:id` (BUG-02), removed `sleep` helper and search delay (BUG-03), changed ID generation to `max(id) + 1` (BUG-12).
3. `public/app.js`: aligned form selector `#taskForm` (BUG-04), replaced `=` with `===` in status filter (BUG-05), moved `#board` click listener outside `render()` (BUG-06), added `escapeHtml()` for all card interpolations (BUG-07), switched `isOverdue()` to local date parts (BUG-08), added `latestSearchId` + `AbortController` in `load()` (BUG-09).
4. `public/style.css`: anchored `.toast-stack` bottom-right with `pointer-events: none` (BUG-10), switched `.board` to `repeat(3, minmax(0, 1fr))` with `min-width: 0` and added single-column mobile rule inside `@media (max-width: 860px)` (BUG-11).
5. `src/db.js`: serialized `mutate()` with a promise queue and implemented atomic temp-file + `fs.rename()` writes (BUG-13).

## Phase 4 — Extra Catch During Live Verification (Windows/OneDrive `EPERM`)
1. Fixed a minor context typo in `tests/regression.test.js` (`{ ...sandbox }` -> `sandbox` on BUG-05).
2. Restarted the live server and ran an end-to-end smoke script against `http://localhost:4102`.
3. **Caught a subtle real-world issue:** `DELETE /api/tasks/9999` returned `500` instead of `404` because `mutate()` rewrote `tasks.json` even when nothing changed, colliding with a transient OneDrive/Windows file lock (`EPERM: operation not permitted, rename`).
4. Hardened `src/db.js` to:
   - Skip `writeAll()` when the serialized JSON is unchanged (eliminates redundant writes on 404/no-op).
   - Retry `fs.rename()` with short exponential backoff on transient `EPERM`/`EBUSY`/`EACCES` errors.
5. Restarted the server and re-ran both `npm test` and the full live smoke script: **14/14 tests passed**, `DELETE /api/tasks/9999` returned `404`, and 10 parallel `POST` requests returned 10 unique IDs (`27–36`) with 0 lost updates and 0 leftover `.tmp` files.

## Phase 5 — Final Integrity Check
1. Ran `npm run reset` so `data/tasks.json` matches the clean seed board.
2. Verified SHA-256 hashes of `data/seed.json` and `START_HERE.md` match the original backups byte-for-byte.
3. Confirmed zero leftover `.tmp` files in `data/`.
