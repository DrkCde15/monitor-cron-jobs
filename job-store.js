const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { v4: uuidv4 } = require('uuid');

// Banco SQLite em arquivo local; JOB_DB_PATH permite definir um volume dedicado.
const db = new sqlite3.Database(process.env.JOB_DB_PATH || path.join(__dirname, 'jobs.db'));

// Helpers para tornar callbacks em Promises
const run = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });

const get = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });

const all = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });

const ready = (async () => {
  await run('PRAGMA foreign_keys = ON');
  await run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  await run(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      interval_minutes INTEGER NOT NULL DEFAULT 60,
      notification_email TEXT,
      status TEXT NOT NULL DEFAULT 'waiting',
      last_ping TEXT,
      created_at TEXT NOT NULL
    )
  `);

  const columns = await all('PRAGMA table_info(jobs)');
  const existing = new Set(columns.map((column) => column.name));
  const migrations = [
    ['description', 'ALTER TABLE jobs ADD COLUMN description TEXT'],
    ['grace_minutes', 'ALTER TABLE jobs ADD COLUMN grace_minutes INTEGER NOT NULL DEFAULT 0'],
    ['notification_webhook', 'ALTER TABLE jobs ADD COLUMN notification_webhook TEXT'],
    ['owner_id', 'ALTER TABLE jobs ADD COLUMN owner_id TEXT REFERENCES users(id)'],
  ].filter(([column]) => !existing.has(column));
  for (const [, sql] of migrations) await run(sql);

  await run(`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      csrf_token TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
  `);
  await run(`
    CREATE TABLE IF NOT EXISTS job_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  await run(
    `CREATE INDEX IF NOT EXISTS idx_job_logs_job_created
     ON job_logs (job_id, created_at DESC)`
  );
  await run(
    `CREATE INDEX IF NOT EXISTS idx_jobs_owner_created
     ON jobs (owner_id, created_at DESC)`
  );
})();

const withTransaction = (fn) =>
  new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run('BEGIN IMMEDIATE TRANSACTION', (beginErr) => {
        if (beginErr) return reject(beginErr);

        Promise.resolve()
          .then(fn)
          .then(() =>
            db.run('COMMIT', (commitErr) =>
              commitErr ? reject(commitErr) : resolve()
            )
          )
          .catch((txErr) => {
            db.run('ROLLBACK', () => reject(txErr));
          });
      });
    });
  });

async function insertLog({ jobId, event, message, createdAt = new Date().toISOString() }) {
  await run(
    `INSERT INTO job_logs (job_id, event, message, created_at)
     VALUES (?, ?, ?, ?)`,
    [jobId, event, message, createdAt]
  );
}

function toLog(row) {
  if (!row) return null;
  return {
    id: row.id,
    jobId: row.job_id,
    event: row.event,
    message: row.message,
    createdAt: row.created_at,
  };
}

function toJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    intervalMinutes: row.interval_minutes,
    graceMinutes: row.grace_minutes || 0,
    lastPing: row.last_ping,
    createdAt: row.created_at,
    notificationEmail: row.notification_email,
    notificationWebhook: row.notification_webhook,
    description: row.description,
  };
}

async function list(ownerId) {
  const rows = await all(
    'SELECT * FROM jobs WHERE owner_id = ? ORDER BY created_at DESC',
    [ownerId]
  );
  return rows.map(toJob);
}

async function listAll() {
  const rows = await all('SELECT * FROM jobs ORDER BY created_at DESC');
  return rows.map(toJob);
}

async function getJob(id, ownerId) {
  const row = ownerId
    ? await get('SELECT * FROM jobs WHERE id = ? AND owner_id = ?', [id, ownerId])
    : await get('SELECT * FROM jobs WHERE id = ?', [id]);
  return toJob(row);
}

async function create(data) {
  const ownerId = data.ownerId;
  const job = {
    id: uuidv4(),
    name: data.name,
    intervalMinutes: data.intervalMinutes || 60,
    graceMinutes: data.graceMinutes || 0,
    description: data.description || null,
    notificationEmail: data.notificationEmail || null,
    notificationWebhook: data.notificationWebhook || null,
    status: 'waiting',
    lastPing: null,
    createdAt: new Date().toISOString(),
  };

  await withTransaction(async () => {
    await run(
      `INSERT INTO jobs
       (id, owner_id, name, description, interval_minutes, grace_minutes, notification_email, notification_webhook, status, last_ping, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        job.id, ownerId, job.name, job.description, job.intervalMinutes, job.graceMinutes,
        job.notificationEmail, job.notificationWebhook, job.status, job.lastPing, job.createdAt,
      ]
    );
    await insertLog({
      jobId: job.id,
      event: 'created',
      message: 'Job criado',
      createdAt: job.createdAt,
    });
  });

  return job;
}

async function updateStatus(id, status) {
  const current = await getJob(id);
  if (!current) return null;
  if (current.status === status) return current;

  const messages = {
    failing: 'Job marcado como falhando pelo scheduler',
    ok: 'Status alterado para OK',
    waiting: 'Status alterado para aguardando',
  };

  await withTransaction(async () => {
    await run(`UPDATE jobs SET status = ? WHERE id = ?`, [status, id]);
    await insertLog({
      jobId: id,
      event: status,
      message: messages[status] || `Status alterado para ${status}`,
    });
  });

  return getJob(id);
}

async function ping(id) {
  const job = await getJob(id);
  if (!job) return null;

  const now = new Date().toISOString();
  const message =
    job.status === 'failing'
      ? 'Ping registrado após falha; job reativado automaticamente'
      : job.lastPing
        ? 'Ping registrado'
        : 'Primeiro ping registrado';

  await withTransaction(async () => {
    await run(
      `UPDATE jobs SET last_ping = ?, status = 'ok' WHERE id = ?`,
      [now, id]
    );
    await insertLog({ jobId: id, event: 'ping', message, createdAt: now });
  });

  return { ...job, status: 'ok', lastPing: now };
}

async function listLogs(id, limit = 100, ownerId) {
  const job = await getJob(id, ownerId);
  if (!job) return null;

  const safeLimit = Math.min(500, Math.max(1, Number.parseInt(limit, 10) || 100));
  const rows = await all(
    `SELECT * FROM job_logs
     WHERE job_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT ?`,
    [id, safeLimit]
  );

  return rows.map(toLog);
}

async function reactivate(id, ownerId) {
  const current = await getJob(id, ownerId);
  if (!current) return null;
  if (current.status === 'ok') {
    return { job: current, reactivated: false };
  }

  const now = new Date().toISOString();
  await withTransaction(async () => {
    await run(
      `UPDATE jobs SET status = 'ok', last_ping = ? WHERE id = ?`,
      [now, id]
    );
    await insertLog({
      jobId: id,
      event: 'reactivated',
      message: `Job reativado manualmente; nova janela de ${current.intervalMinutes} min iniciada`,
      createdAt: now,
    });
  });

  return { job: await getJob(id, ownerId), reactivated: true };
}

async function remove(id, ownerId) {
  const current = await getJob(id, ownerId);
  if (!current) return false;

  await withTransaction(async () => {
    await run(`DELETE FROM job_logs WHERE job_id = ?`, [id]);
    await run(`DELETE FROM jobs WHERE id = ?`, [id]);
  });

  return true;
}

async function clearLogs(id, ownerId) {
  const current = await getJob(id, ownerId);
  if (!current) return null;

  let deleted = 0;
  await withTransaction(async () => {
    const result = await run(`DELETE FROM job_logs WHERE job_id = ?`, [id]);
    deleted = result.changes;
    await insertLog({
      jobId: id,
      event: 'logs_cleared',
      message: 'Logs apagados pelo usuário',
    });
  });

  return { job: current, deleted };
}

async function createUser({ email, passwordHash }) {
  const user = { id: uuidv4(), email, passwordHash, createdAt: new Date().toISOString() };
  await run(
    'INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)',
    [user.id, user.email, user.passwordHash, user.createdAt]
  );
  return user;
}

async function getUserByEmail(email) {
  return get(
    'SELECT id, email, password_hash AS passwordHash, created_at AS createdAt FROM users WHERE email = ? COLLATE NOCASE',
    [email]
  );
}

async function adoptUnownedJobs(ownerId) {
  await run('UPDATE jobs SET owner_id = ? WHERE owner_id IS NULL', [ownerId]);
}

async function createSession({ tokenHash, userId, csrfToken, expiresAt }) {
  await run('DELETE FROM sessions WHERE expires_at <= ?', [new Date().toISOString()]);
  await run(
    'INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)',
    [tokenHash, userId, csrfToken, expiresAt]
  );
}

async function getSession(tokenHash) {
  return get(
    `SELECT sessions.user_id AS userId, sessions.csrf_token AS csrfToken,
            users.email, sessions.expires_at AS expiresAt
     FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
    [tokenHash, new Date().toISOString()]
  );
}

async function deleteSession(tokenHash) {
  await run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
}

async function logNotificationFailure(id, channel, message) {
  await insertLog({
    jobId: id,
    event: 'notification_failed',
    message: `Falha na notificação por ${channel}: ${message}`,
  });
}

// Fecha o banco ao encerrar o processo
process.on('exit', () => db.close());

module.exports = {
  ready,
  list,
  listAll,
  get: getJob,
  create,
  ping,
  updateStatus,
  listLogs,
  reactivate,
  remove,
  clearLogs,
  logNotificationFailure,
  createUser,
  getUserByEmail,
  adoptUnownedJobs,
  createSession,
  getSession,
  deleteSession,
};
