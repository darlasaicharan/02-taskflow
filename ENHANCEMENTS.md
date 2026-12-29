# TaskFlow — Professional UI Enhancement Guide (`ENHANCEMENTS.md`)

This document describes the UI, calendar, priority, due-date, filtering, and backend validation enhancements added on top of the 13-bug-fixed TaskFlow codebase (without replacing the JSON storage layer or adding any dependencies).

## 1. Consistent Priority Color System

All priority indicators share a single CSS variable palette defined in `public/style.css`:

| Priority | Stripe / Dot | Badge Background | Badge Text | Default |
|---|---|---|---|---|
| **Low** | `#2d8a4e` (Green) | `#e7f6ec` | `#1b6535` | — |
| **Normal** | `#2f6fc0` (Blue) | `#e8f1fc` | `#1c4e8a` | Yes |
| **High** | `#c93b31` (Red) | `#fdecec` | `#9c251d` | — |

Applied consistently across:
- Left vertical stripes on task cards and selected-date drawer items
- Priority pill badges on cards, legend, and drawer items
- Priority `<select>` dropdowns in the filter bar, Add Task form, and Edit Task modal (with live color indicator dot)
- Calendar date chips

## 2. Interactive Monthly Calendar

- Accessible via the **Board | Calendar** navigation toggle in the header.
- Uses **real task data** from `/api/tasks` (no static demo data).
- Supports **Previous Month**, **Next Month**, **Today**, direct **Month** selector, and **Year** input (`1970–2100`).
- Highlights **today's local date** and the **selected date**.
- Stacks multiple tasks per day with priority-colored chips (`+N more` overflow indicator when more than 3 tasks fall on a date).
- **Interactions:**
  - Click a **task chip** (or panel card) to open the **Edit Task Modal**.
  - Click any **date cell** to show that date's scheduled tasks (with clear empty state) in the side panel and enable **"+ Add task for this date"** (switches to the composer with that due date pre-filled).
- Creating, editing (changing due date/priority/status), or deleting a task updates both Board and Calendar immediately.
- Adapts cleanly on desktop, tablet, and mobile (compact task-count badges replace chips under `520px` so the 7-column grid never overflows horizontally).

## 3. Due Date Indicators (Local Calendar Date)

All comparisons use local `getFullYear()`, `getMonth() + 1`, and `getDate()` — avoiding UTC `toISOString()` shifts and UTC parsing of `YYYY-MM-DD`:

- **Overdue** (`due < localToday && status !== 'done'`): Red warning badge (`Overdue · <Mon D>`). Never shown on completed tasks.
- **Due Today** (`due === localToday && status !== 'done'`): Distinct amber/orange badge (`Due Today`). Never confused with priority red/blue/green.
- **Upcoming** (or completed task with due date): Neutral badge formatted as `Due Jan 5` (includes year when outside current year, e.g., `Due Jan 5, 2027`).
- **No due date**: No date badge rendered.

## 4. Enhanced Add Task & Edit Task Forms

- **Add Task form** (`#taskForm`): Title (required, max 120), Description (optional, max 1000), Assignee (optional, max 40), Priority (defaults to `normal`), Status (defaults to `todo`), Due date (`<input type="date">`).
- **Edit Task modal** (`#editModal`): Preserves all existing task fields, supports Escape/backdrop close, inline validation, Delete button, and Save Changes.
- Both forms validate required fields and calendar dates client- and server-side, disable submit while saving (`Saving…`) to prevent duplicate submissions, and display toast feedback on success or error.

## 5. Combined Search & Multi-Condition Filtering

The filter bar works seamlessly with `#search` (matches title, description, and assignee) across both **Board** and **Calendar**:
- **Priority** (`low`, `normal`, `high`)
- **Status** (`todo`, `doing`, `done`)
- **Assignee** (populated dynamically from real tasks + `Unassigned`)
- **Due** (`Due today`, `Overdue`, `Upcoming`, `No due date`)
- **Specific date** (`YYYY-MM-DD`)
- **Clear filters** button and live `Showing X of Y tasks` summary

All filters compose using logical AND (e.g., *High priority + In progress + Due today*).

## 6. Updated Task Data Structure & Backend Integration

Existing `data/seed.json` and JSON file storage (`src/db.js`) remain unchanged. `src/routes/tasks.js` adds safe backward-compatible normalization on read/response:

```json
{
  "id": 26,
  "title": "Example task",
  "description": "",
  "status": "todo",
  "priority": "normal",
  "assignee": null,
  "due": "2027-01-05",
  "createdAt": "2026-12-29T07:20:00.000Z",
  "updatedAt": "2026-12-29T07:21:00.000Z"
}
```

Backend improvements:
- Validates optional `description` (string, max 1000 chars) and rejects non-string `assignee`.
- Validates calendar roll-over on `due` dates (rejects `"2026-02-31"` with `400`; accepts `""` as `null`).
- Returns `400 Invalid task ID` on non-numeric or non-positive `:id` values.
- Defaults missing `priority` → `'normal'`, `status` → `'todo'`, `due` → `null`, `assignee` → `null`, `description` → `''` without mutating `data/seed.json`.
- Keeps `?q=...` search (now also matching `description`) and adds optional `?priority=`, `?status=`, `?assignee=`, and `?due=` query parameters.

## 7. Files Modified / Added

- **Modified:** `src/routes/tasks.js`, `public/index.html`, `public/style.css`, `public/app.js`, `package.json`
- **Added:** `tests/enhancements.test.js`, `ENHANCEMENTS.md`
- **Preserved unchanged:** `data/seed.json`, `START_HERE.md`, `tests/regression.test.js`, `REPORT.md`, `src/db.js`, `server.js`

## 8. Test Results

Command: `npm test` (`node --test tests/regression.test.js tests/enhancements.test.js`)

```text
ℹ tests 20
ℹ suites 0
ℹ pass 20
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3436.0035
```

- All 14 original regression tests (`BUG-01`..`BUG-13` + `E2E`) continue to pass unchanged.
- All 6 new enhancement tests (`ENH-01`..`ENH-06`) pass (CSS color system, backend description/validation/legacy defaults/restart persistence, local due-date badges, multi-condition filters, calendar rendering/XSS/empty state, client validation).
- Live HTTP checks on `http://localhost:4102` confirmed `/api/health`, `/api/tasks` normalization, `400` on `2026-02-31` and `DELETE /api/tasks/abc`, combined `?priority=high&status=done` filtering, and `200` on `/`, `/app.js`, and `/style.css`.
- **Remaining manual check:** Visual click-through inspection in a live desktop/mobile browser (Chrome remote debugging is not enabled in this environment).
