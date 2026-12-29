const fs = require('fs/promises');
const path = require('path');

const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'tasks.json');
const SEED_FILE = path.join(__dirname, '..', 'data', 'seed.json');

async function init() {
  try {
    await fs.access(DATA_FILE);
  } catch {
    await fs.copyFile(SEED_FILE, DATA_FILE);
  }
}

async function readAll() {
  const raw = await fs.readFile(DATA_FILE, 'utf8');
  return JSON.parse(raw);
}

let mutationQueue = Promise.resolve();

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function renameWithRetry(src, dest) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      if (!RETRYABLE_RENAME_CODES.has(err.code) || attempt === 5) throw err;
      await wait(15 * (2 ** attempt));
    }
  }
}

async function writeAll(serialized) {
  const dir = path.dirname(DATA_FILE);
  const tmpFile = path.join(
    dir,
    `.${path.basename(DATA_FILE)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  );
  await fs.writeFile(tmpFile, serialized, 'utf8');
  try {
    await renameWithRetry(tmpFile, DATA_FILE);
  } catch (err) {
    await fs.unlink(tmpFile).catch(() => {});
    throw err;
  }
}

function mutate(fn) {
  const run = mutationQueue.then(async () => {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const tasks = JSON.parse(raw);
    const before = JSON.stringify(tasks, null, 2);
    const result = await fn(tasks);
    const after = JSON.stringify(tasks, null, 2);
    if (after !== before) await writeAll(after);
    return result;
  });
  // Keep the queue healthy even if one mutation rejects.
  mutationQueue = run.catch(() => {});
  return run;
}

module.exports = { init, readAll, mutate };
