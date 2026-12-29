const STATUSES = ['todo', 'doing', 'done'];
const PRIORITIES = ['low', 'normal', 'high'];
const LABELS = { todo: 'To do', doing: 'In progress', done: 'Done' };
const PRIORITY_LABELS = { low: 'Low', normal: 'Normal', high: 'High' };
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const state = {
  tasks: [],
  query: '',
  view: 'board',
  filters: {
    priority: '',
    status: '',
    assignee: '',
    due: '',
    dueDate: '',
  },
  calendar: {
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
    selectedDate: localToday(),
  },
  editingId: null,
};

const $ = (sel) => document.querySelector(sel);

function pad2(n) {
  return String(n).padStart(2, '0');
}

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function formatDateKey(year, monthZeroBased, day) {
  return `${year}-${pad2(monthZeroBased + 1)}-${pad2(day)}`;
}

function isValidDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function formatShortDate(dateStr) {
  if (!isValidDateString(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const currentYear = new Date().getFullYear();
  return y === currentYear
    ? `${MONTHS_SHORT[m - 1]} ${d}`
    : `${MONTHS_SHORT[m - 1]} ${d}, ${y}`;
}

function formatFullDate(dateStr) {
  if (!isValidDateString(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${WEEKDAYS_SHORT[dt.getDay()]}, ${MONTHS_SHORT[m - 1]} ${d}, ${y}`;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json' },
    body: options.body && JSON.stringify(options.body),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toast(text, type = 'info') {
  const stack = $('#toasts');
  if (!stack) return;
  const node = document.createElement('div');
  node.className = type === 'error' ? 'toast is-error' : 'toast';
  node.textContent = text;
  stack.append(node);
  setTimeout(() => node.remove(), 2600);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function safePriority(value) {
  return PRIORITIES.includes(value) ? value : 'normal';
}

function isOverdue(task) {
  if (!task.due || task.status === 'done') return false;
  const today = localToday();
  return task.due < today;
}

function isDueToday(task) {
  if (!task.due || task.status === 'done') return false;
  return task.due === localToday();
}

function dueBadgeHtml(task) {
  if (!task.due) return '';
  const due = escapeHtml(task.due);
  if (isOverdue(task)) {
    return `<span class="due-badge is-overdue overdue" title="Due ${due}">Overdue · ${escapeHtml(formatShortDate(task.due))}</span>`;
  }
  if (isDueToday(task)) {
    return `<span class="due-badge is-today due-today" title="Due ${due}">Due Today</span>`;
  }
  return `<span class="due-badge" title="Due ${due}">Due ${escapeHtml(formatShortDate(task.due))}</span>`;
}

function syncPriorityControl(selectEl, dotEl) {
  if (!selectEl) return;
  const prio = safePriority(selectEl.value || 'normal');
  selectEl.classList.remove('is-low', 'is-normal', 'is-high');
  if (selectEl.value) selectEl.classList.add(`is-${prio}`);
  if (dotEl) {
    dotEl.className = `prio-dot priority-${prio}`;
  }
}

function hasActiveFilters() {
  const f = state.filters;
  return Boolean(state.query || f.priority || f.status || f.assignee || f.due || f.dueDate);
}

function matchesTaskFilters(task) {
  const f = state.filters;
  if (f.priority && safePriority(task.priority) !== f.priority) return false;
  if (f.status && task.status !== f.status) return false;
  if (f.assignee) {
    if (f.assignee === '__unassigned__') {
      if (task.assignee) return false;
    } else if ((task.assignee || '').toLowerCase() !== f.assignee.toLowerCase()) {
      return false;
    }
  }
  if (f.dueDate && task.due !== f.dueDate) return false;
  if (f.due) {
    const today = localToday();
    if (f.due === 'today' && !isDueToday(task)) return false;
    if (f.due === 'overdue' && !isOverdue(task)) return false;
    if (f.due === 'upcoming' && (!task.due || task.due <= today || task.status === 'done')) return false;
    if (f.due === 'none' && task.due) return false;
  }
  return true;
}

function getFilteredTasks() {
  return state.tasks.filter(matchesTaskFilters);
}

function validateTaskPayload(data) {
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (!title) return { error: 'Title is required.' };
  if (title.length > 120) return { error: 'Title must be 120 characters or fewer.' };

  const description = typeof data.description === 'string' ? data.description.trim() : '';
  if (description.length > 1000) return { error: 'Description must be 1000 characters or fewer.' };

  const assignee = typeof data.assignee === 'string' ? data.assignee.trim().slice(0, 40) : '';
  const priority = safePriority(data.priority || 'normal');
  const status = STATUSES.includes(data.status) ? data.status : 'todo';
  const dueRaw = typeof data.due === 'string' ? data.due.trim() : '';
  if (dueRaw && !isValidDateString(dueRaw)) {
    return { error: 'Please enter a valid due date (YYYY-MM-DD).' };
  }

  return {
    payload: {
      title,
      description,
      assignee: assignee || null,
      priority,
      status,
      due: dueRaw || null,
    },
  };
}

// ---------- CREATE FORM ----------

const form = $('#taskForm');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = $('#submitBtn');
  const msgEl = $('#form-msg');
  if (submitBtn && submitBtn.disabled) return;

  const raw = Object.fromEntries(new FormData(form).entries());
  const { payload, error } = validateTaskPayload(raw);
  if (error) {
    if (msgEl) msgEl.textContent = error;
    return;
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving…';
  }
  try {
    const { task } = await api('/api/tasks', { method: 'POST', body: payload });
    state.tasks.push(task);
    form.reset();
    if (form.elements && form.elements.priority) form.elements.priority.value = 'normal';
    syncPriorityControl($('#formPriority'), $('#formPriorityDot'));
    if (msgEl) msgEl.textContent = '';
    if (task.due) state.calendar.selectedDate = task.due;
    render();
    const visibleNow = matchesTaskFilters(task) && (!state.query ||
      task.title.toLowerCase().includes(state.query.toLowerCase()) ||
      (task.assignee || '').toLowerCase().includes(state.query.toLowerCase()) ||
      (task.description || '').toLowerCase().includes(state.query.toLowerCase()));
    toast(visibleNow ? `Added "${task.title}"` : `Added "${task.title}" (hidden by active filter)`);
  } catch (err) {
    if (msgEl) msgEl.textContent = err.message;
    toast(err.message, 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Add task';
    }
  }
});

const formPrioritySelect = $('#formPriority');
if (formPrioritySelect) {
  syncPriorityControl(formPrioritySelect, $('#formPriorityDot'));
  formPrioritySelect.addEventListener('change', () => syncPriorityControl(formPrioritySelect, $('#formPriorityDot')));
}

// ---------- BOARD RENDER ----------

function cardHtml(task) {
  const index = STATUSES.indexOf(task.status);
  const prio = safePriority(task.priority);
  const title = escapeHtml(task.title);
  const description = task.description ? escapeHtml(task.description) : '';
  const assignee = escapeHtml(task.assignee || 'Unassigned');
  const id = escapeHtml(task.id);
  const prioLabel = escapeHtml(PRIORITY_LABELS[prio]);
  return `
    <li class="card priority-${prio}" data-id="${id}">
      <div class="card-top">
        <span class="prio-badge priority-${prio}">${prioLabel}</span>
        ${dueBadgeHtml(task)}
      </div>
      <p class="title">${title}</p>
      ${description ? `<p class="desc">${description}</p>` : ''}
      <p class="meta">
        <span class="assignee">${assignee}</span>
      </p>
      <div class="actions">
        <button type="button" data-action="back" aria-label="Move back" ${index === 0 ? 'disabled' : ''}>&larr;</button>
        <button type="button" data-action="forward" aria-label="Move forward" ${index === STATUSES.length - 1 ? 'disabled' : ''}>&rarr;</button>
        <button type="button" data-action="edit" aria-label="Edit task">Edit</button>
        <button type="button" data-action="delete" class="danger" aria-label="Delete task">Delete</button>
      </div>
    </li>`;
}

async function move(task, step) {
  const next = STATUSES[STATUSES.indexOf(task.status) + step];
  if (!next) return;
  try {
    const { task: updated } = await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: { status: next } });
    Object.assign(task, updated);
    render();
    toast(`Moved to ${LABELS[next]}`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function remove(task) {
  try {
    await api(`/api/tasks/${task.id}`, { method: 'DELETE' });
    state.tasks = state.tasks.filter((t) => t !== task);
    if (state.editingId === task.id) closeEditModal();
    render();
    toast(`Deleted "${task.title}"`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function updateAssigneeFilterOptions() {
  const select = $('#filterAssignee');
  if (!select) return;
  const current = state.filters.assignee;
  const namesSet = new Set(state.tasks.map((t) => t.assignee).filter(Boolean));
  if (current && current !== '__unassigned__') namesSet.add(current);
  const names = Array.from(namesSet).sort((a, b) => a.localeCompare(b));
  const options = ['<option value="">All assignees</option>', '<option value="__unassigned__">Unassigned</option>']
    .concat(names.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`));
  select.innerHTML = options.join('');
  select.value = current;
}

function updateFilterSummary(filteredCount) {
  const summary = $('#filterSummary');
  if (summary) {
    const total = state.tasks.length;
    summary.textContent = hasActiveFilters()
      ? `Showing ${filteredCount} of ${total} task${total === 1 ? '' : 's'}`
      : `${total} task${total === 1 ? '' : 's'}`;
  }
  const clearBtn = $('#clearFilters');
  if (clearBtn) clearBtn.hidden = !hasActiveFilters();
}

function render() {
  const filtered = getFilteredTasks();
  for (const status of STATUSES) {
    const list = document.querySelector(`[data-list="${status}"]`);
    const items = filtered.filter((t) => t.status === status);
    if (list) {
      list.innerHTML = items.map(cardHtml).join('') || `<li class="empty">${hasActiveFilters() ? 'No matching tasks' : 'Nothing here'}</li>`;
    }
    const countEl = document.querySelector(`[data-count="${status}"]`);
    if (countEl) countEl.textContent = items.length;
  }
  updateAssigneeFilterOptions();
  updateFilterSummary(filtered.length);
  renderCalendar(filtered);
}

$('#board').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const card = button.closest('.card');
  if (!card) return;
  const id = Number(card.dataset.id);
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return;
  if (button.dataset.action === 'forward') move(task, 1);
  if (button.dataset.action === 'back') move(task, -1);
  if (button.dataset.action === 'edit') openEditModal(task);
  if (button.dataset.action === 'delete') remove(task);
});

// ---------- CALENDAR VIEW ----------

function buildTasksByDate(tasks) {
  const map = new Map();
  for (const task of tasks) {
    if (!task.due) continue;
    if (!map.has(task.due)) map.set(task.due, []);
    map.get(task.due).push(task);
  }
  return map;
}

function renderCalendar(filteredTasks = getFilteredTasks()) {
  const grid = $('#calGrid');
  if (!grid) return;

  const { year, month, selectedDate } = state.calendar;
  const monthSelect = $('#calMonth');
  const yearInput = $('#calYear');
  if (monthSelect) monthSelect.value = String(month);
  if (yearInput) yearInput.value = String(year);

  const today = localToday();
  const tasksByDate = buildTasksByDate(filteredTasks);
  const firstOfMonth = new Date(year, month, 1);
  const startDayOfWeek = firstOfMonth.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrevMonth = new Date(year, month, 0).getDate();

  const totalCells = Math.ceil((startDayOfWeek + daysInMonth) / 7) * 7;
  const cells = [];

  for (let i = 0; i < totalCells; i++) {
    let cellYear = year;
    let cellMonth = month;
    let dayNum;
    let isOutside = false;

    if (i < startDayOfWeek) {
      dayNum = daysInPrevMonth - startDayOfWeek + i + 1;
      cellMonth = month - 1;
      isOutside = true;
    } else if (i >= startDayOfWeek + daysInMonth) {
      dayNum = i - (startDayOfWeek + daysInMonth) + 1;
      cellMonth = month + 1;
      isOutside = true;
    } else {
      dayNum = i - startDayOfWeek + 1;
    }

    if (cellMonth < 0) {
      cellMonth = 11;
      cellYear -= 1;
    } else if (cellMonth > 11) {
      cellMonth = 0;
      cellYear += 1;
    }

    const dateKey = formatDateKey(cellYear, cellMonth, dayNum);
    const dayTasks = tasksByDate.get(dateKey) || [];
    const classes = ['cal-cell'];
    if (isOutside) classes.push('is-outside');
    if (dateKey === today) classes.push('is-today');
    if (dateKey === selectedDate) classes.push('is-selected');

    const visibleChips = dayTasks.slice(0, 3).map((t) => {
      const prio = safePriority(t.priority);
      return `<button type="button" class="cal-chip priority-${prio}" data-cal-task="${escapeHtml(t.id)}" title="${escapeHtml(t.title)} (${escapeHtml(PRIORITY_LABELS[prio])})">${escapeHtml(t.title)}</button>`;
    }).join('');
    const more = dayTasks.length > 3 ? `<span class="cal-more">+${dayTasks.length - 3} more</span>` : '';

    cells.push(`
      <div class="${classes.join(' ')}" role="gridcell" data-date="${dateKey}" aria-label="${escapeHtml(formatFullDate(dateKey))}, ${dayTasks.length} tasks">
        <div class="cal-day-row">
          <span class="cal-day-num">${dayNum}</span>
          ${dayTasks.length ? `<span class="cal-cell-count">${dayTasks.length}</span>` : ''}
        </div>
        <div class="cal-chips">${visibleChips}${more}</div>
      </div>`);
  }

  grid.innerHTML = cells.join('');
  renderSelectedDatePanel(tasksByDate.get(selectedDate) || [], selectedDate);
}

function renderSelectedDatePanel(dayTasks, dateKey) {
  const titleEl = $('#calSelectedTitle');
  const countEl = $('#calSelectedCount');
  const listEl = $('#calSelectedList');
  if (titleEl) titleEl.textContent = formatFullDate(dateKey);
  if (countEl) countEl.textContent = String(dayTasks.length);
  if (!listEl) return;

  if (!dayTasks.length) {
    listEl.innerHTML = '<li class="empty">No tasks scheduled for this date.</li>';
    return;
  }

  listEl.innerHTML = dayTasks.map((t) => {
    const prio = safePriority(t.priority);
    return `
      <li class="cal-task-item priority-${prio}" data-panel-task="${escapeHtml(t.id)}">
        <div class="card-top">
          <span class="prio-badge priority-${prio}">${escapeHtml(PRIORITY_LABELS[prio])}</span>
          <span class="status-pill">${escapeHtml(LABELS[t.status] || t.status)}</span>
          ${dueBadgeHtml(t)}
        </div>
        <p class="cal-task-item-title">${escapeHtml(t.title)}</p>
        ${t.description ? `<p class="cal-task-item-desc">${escapeHtml(t.description)}</p>` : ''}
        <div class="cal-task-item-meta">
          <span>${escapeHtml(t.assignee || 'Unassigned')}</span>
        </div>
      </li>`;
  }).join('');
}

function switchView(view) {
  state.view = view === 'calendar' ? 'calendar' : 'board';
  const boardView = $('#boardView');
  const calView = $('#calendarView');
  if (boardView) boardView.hidden = state.view !== 'board';
  if (calView) calView.hidden = state.view !== 'calendar';
  document.querySelectorAll('.nav-tab').forEach((tab) => {
    const active = tab.dataset.view === state.view;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-pressed', String(active));
  });
  if (state.view === 'calendar') renderCalendar();
}

function shiftMonth(delta) {
  let { year, month } = state.calendar;
  month += delta;
  if (month < 0) { month = 11; year -= 1; }
  if (month > 11) { month = 0; year += 1; }
  state.calendar.year = year;
  state.calendar.month = month;
  renderCalendar();
}

const calPrev = $('#calPrev');
if (calPrev) calPrev.addEventListener('click', () => shiftMonth(-1));
const calNext = $('#calNext');
if (calNext) calNext.addEventListener('click', () => shiftMonth(1));
const calToday = $('#calToday');
if (calToday) {
  calToday.addEventListener('click', () => {
    const now = new Date();
    state.calendar.year = now.getFullYear();
    state.calendar.month = now.getMonth();
    state.calendar.selectedDate = localToday();
    renderCalendar();
  });
}
const calMonth = $('#calMonth');
if (calMonth) {
  calMonth.addEventListener('change', (e) => {
    state.calendar.month = Number(e.target.value);
    renderCalendar();
  });
}
const calYear = $('#calYear');
if (calYear) {
  calYear.addEventListener('change', (e) => {
    const yr = Number(e.target.value);
    if (yr >= 1970 && yr <= 2100) {
      state.calendar.year = yr;
      renderCalendar();
    }
  });
}

const calGrid = $('#calGrid');
if (calGrid) {
  calGrid.addEventListener('click', (event) => {
    const chip = event.target.closest('button[data-cal-task]');
    if (chip) {
      event.stopPropagation();
      const task = state.tasks.find((t) => t.id === Number(chip.dataset.calTask));
      if (task) openEditModal(task);
      return;
    }
    const cell = event.target.closest('.cal-cell[data-date]');
    if (!cell) return;
    const dateKey = cell.dataset.date;
    state.calendar.selectedDate = dateKey;
    const [y, m] = dateKey.split('-').map(Number);
    state.calendar.year = y;
    state.calendar.month = m - 1;
    renderCalendar();
  });
}

const calSelectedList = $('#calSelectedList');
if (calSelectedList) {
  calSelectedList.addEventListener('click', (event) => {
    const item = event.target.closest('[data-panel-task]');
    if (!item) return;
    const task = state.tasks.find((t) => t.id === Number(item.dataset.panelTask));
    if (task) openEditModal(task);
  });
}

const calAddForDate = $('#calAddForDate');
if (calAddForDate) {
  calAddForDate.addEventListener('click', () => {
    const selectedDate = state.calendar.selectedDate;
    switchView('board');
    if (form.elements && form.elements.due) form.elements.due.value = selectedDate;
    if (form.elements && form.elements.title) form.elements.title.focus();
    toast(`Creating task due ${formatShortDate(selectedDate)}`);
  });
}

if (typeof document.querySelectorAll === 'function') {
  document.querySelectorAll('.nav-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchView(tab.dataset.view));
  });
}

// ---------- EDIT MODAL ----------

const editModal = $('#editModal');
const editForm = $('#editForm');
const editPrioritySelect = $('#editPriority');

function openEditModal(task) {
  if (!editModal || !editForm) return;
  state.editingId = task.id;
  editForm.elements.id.value = String(task.id);
  editForm.elements.title.value = task.title || '';
  editForm.elements.description.value = task.description || '';
  editForm.elements.assignee.value = task.assignee || '';
  editForm.elements.priority.value = safePriority(task.priority);
  editForm.elements.status.value = STATUSES.includes(task.status) ? task.status : 'todo';
  editForm.elements.due.value = task.due || '';
  syncPriorityControl(editPrioritySelect, $('#editPriorityDot'));
  const msg = $('#editMsg');
  if (msg) msg.textContent = '';
  editModal.hidden = false;
  editForm.elements.title.focus();
}

function closeEditModal() {
  if (!editModal) return;
  editModal.hidden = true;
  state.editingId = null;
}

if (editPrioritySelect) {
  editPrioritySelect.addEventListener('change', () => syncPriorityControl(editPrioritySelect, $('#editPriorityDot')));
}

if (editForm) {
  editForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const saveBtn = $('#saveEditBtn');
    const msg = $('#editMsg');
    if (saveBtn && saveBtn.disabled) return;

    const id = Number(editForm.elements.id.value);
    const task = state.tasks.find((t) => t.id === id);
    if (!task) return closeEditModal();

    const raw = Object.fromEntries(new FormData(editForm).entries());
    const { payload, error } = validateTaskPayload(raw);
    if (error) {
      if (msg) msg.textContent = error;
      return;
    }

    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
    }
    try {
      const { task: updated } = await api(`/api/tasks/${id}`, { method: 'PATCH', body: payload });
      Object.assign(task, updated);
      closeEditModal();
      render();
      toast(`Updated "${updated.title}"`);
    } catch (err) {
      if (msg) msg.textContent = err.message;
      toast(err.message, 'error');
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save changes';
      }
    }
  });
}

const closeEditBtn = $('#closeEditModal');
if (closeEditBtn) closeEditBtn.addEventListener('click', closeEditModal);
const cancelEditBtn = $('#cancelEditBtn');
if (cancelEditBtn) cancelEditBtn.addEventListener('click', closeEditModal);
const editDeleteBtn = $('#editDeleteBtn');
if (editDeleteBtn) {
  editDeleteBtn.addEventListener('click', () => {
    const task = state.tasks.find((t) => t.id === state.editingId);
    if (task) remove(task);
  });
}
if (editModal) {
  editModal.addEventListener('click', (event) => {
    if (event.target === editModal) closeEditModal();
  });
}
if (typeof document.addEventListener === 'function') {
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && editModal && !editModal.hidden) closeEditModal();
  });
}

// ---------- FILTERS & SEARCH ----------

function bindFilter(selector, key) {
  const el = $(selector);
  if (!el) return;
  el.addEventListener('change', () => {
    state.filters[key] = el.value;
    if (key === 'priority') syncPriorityControl(el, null);
    render();
  });
}

bindFilter('#filterPriority', 'priority');
bindFilter('#filterStatus', 'status');
bindFilter('#filterAssignee', 'assignee');
bindFilter('#filterDue', 'due');
bindFilter('#filterDueDate', 'dueDate');

const clearFiltersBtn = $('#clearFilters');
if (clearFiltersBtn) {
  clearFiltersBtn.addEventListener('click', () => {
    state.filters = { priority: '', status: '', assignee: '', due: '', dueDate: '' };
    state.query = '';
    ['#filterPriority', '#filterStatus', '#filterAssignee', '#filterDue', '#filterDueDate', '#search'].forEach((sel) => {
      const el = $(sel);
      if (el) el.value = '';
    });
    syncPriorityControl($('#filterPriority'), null);
    load('').catch((err) => toast(err.message, 'error'));
  });
}

let latestSearchId = 0;
let searchController = null;

async function load(query = '') {
  const requestId = ++latestSearchId;
  if (searchController) searchController.abort();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  searchController = controller;
  const params = query ? `?q=${encodeURIComponent(query)}` : '';
  const options = controller ? { signal: controller.signal } : {};
  try {
    const { tasks } = await api(`/api/tasks${params}`, options);
    if (requestId !== latestSearchId) return;
    state.tasks = tasks;
    render();
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    throw err;
  } finally {
    if (searchController === controller) searchController = null;
  }
}

$('#search').addEventListener('input', (event) => {
  state.query = event.target.value.trim();
  load(state.query).catch((err) => toast(err.message, 'error'));
});

load().catch((err) => toast(err.message, 'error'));
