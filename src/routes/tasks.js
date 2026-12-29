const express = require('express');
const db = require('../db');

const router = express.Router();
const STATUSES = ['todo', 'doing', 'done'];
const PRIORITIES = ['low', 'normal', 'high'];

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  err.expose = true;
  return err;
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseId(raw) {
  if (!/^\d+$/.test(String(raw))) throw badRequest('Invalid task ID');
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw badRequest('Invalid task ID');
  return id;
}

function normalizeTask(task) {
  return {
    ...task,
    status: STATUSES.includes(task.status) ? task.status : 'todo',
    priority: PRIORITIES.includes(task.priority) ? task.priority : 'normal',
    assignee: typeof task.assignee === 'string' && task.assignee.trim() ? task.assignee.trim() : null,
    due: isValidIsoDate(task.due) ? task.due : null,
    description: typeof task.description === 'string' ? task.description : '',
  };
}

function validate(input, partial = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw badRequest('Request body must be a JSON object');
  }
  const out = {};
  if (!partial || 'title' in input) {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > 120) throw badRequest('Title required (max 120 characters)');
    out.title = title;
  }
  if ('description' in input) {
    if (input.description === null || input.description === undefined) {
      out.description = '';
    } else if (typeof input.description !== 'string') {
      throw badRequest('Description must be text');
    } else {
      const desc = input.description.trim();
      if (desc.length > 1000) throw badRequest('Description max 1000 characters');
      out.description = desc;
    }
  }
  if ('assignee' in input) {
    if (input.assignee === null || input.assignee === undefined || input.assignee === '') {
      out.assignee = null;
    } else if (typeof input.assignee !== 'string') {
      throw badRequest('Assignee must be text');
    } else {
      out.assignee = input.assignee.trim().slice(0, 40) || null;
    }
  }
  if ('priority' in input) {
    const priority = input.priority === '' || input.priority === null || input.priority === undefined
      ? 'normal'
      : input.priority;
    if (!PRIORITIES.includes(priority)) throw badRequest('Unknown priority');
    out.priority = priority;
  }
  if ('status' in input) {
    if (!STATUSES.includes(input.status)) throw badRequest('Unknown status');
    out.status = input.status;
  }
  if ('due' in input) {
    if (input.due === null || input.due === undefined || input.due === '') {
      out.due = null;
    } else if (!isValidIsoDate(input.due)) {
      throw badRequest('Due date must be a valid YYYY-MM-DD date');
    } else {
      out.due = input.due;
    }
  }
  return out;
}

router.get('/', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const priority = String(req.query.priority || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim().toLowerCase();
    const assignee = req.query.assignee !== undefined ? String(req.query.assignee).trim() : '';
    const due = String(req.query.due || '').trim();

    let tasks = (await db.readAll()).map(normalizeTask);
    if (q) {
      tasks = tasks.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.assignee || '').toLowerCase().includes(q) ||
          (t.description || '').toLowerCase().includes(q)
      );
    }
    if (priority && PRIORITIES.includes(priority)) {
      tasks = tasks.filter((t) => t.priority === priority);
    }
    if (status && STATUSES.includes(status)) {
      tasks = tasks.filter((t) => t.status === status);
    }
    if (assignee) {
      tasks = assignee === '__unassigned__'
        ? tasks.filter((t) => !t.assignee)
        : tasks.filter((t) => (t.assignee || '').toLowerCase() === assignee.toLowerCase());
    }
    if (due && isValidIsoDate(due)) {
      tasks = tasks.filter((t) => t.due === due);
    }
    res.json({ tasks, query: q });
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const fields = validate(req.body || {});
    const task = await db.mutate((tasks) => {
      const created = {
        id: tasks.reduce((max, t) => Math.max(max, Number(t.id) || 0), 0) + 1,
        status: 'todo',
        priority: 'normal',
        assignee: null,
        due: null,
        description: '',
        ...fields,
        createdAt: new Date().toISOString(),
      };
      tasks.push(created);
      return created;
    });
    res.status(201).json({ task: normalizeTask(task) });
  } catch (err) { next(err); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const changes = validate(req.body || {}, true);
    const task = await db.mutate((tasks) => {
      const found = tasks.find((t) => t.id === id);
      if (found) Object.assign(found, changes, { updatedAt: new Date().toISOString() });
      return found;
    });
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json({ task: normalizeTask(task) });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const removed = await db.mutate((tasks) => {
      const index = tasks.findIndex((t) => t.id === id);
      return index === -1 ? null : tasks.splice(index, 1)[0];
    });
    if (!removed) return res.status(404).json({ error: 'Task not found' });
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
