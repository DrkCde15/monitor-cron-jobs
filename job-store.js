const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { v4: uuidv4 } = require('uuid');

// Banco SQLite em arquivo local (jobs.db na raiz do projeto)
const db = new sqlite3.Database(path.join(__dirname, 'jobs.db'));

// Cria as tabelas se não existirem
db.serialize(() => {
  db.run(`PRAGMA foreign_keys = ON`);
  db.run(`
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
  db.run(`
    CREATE TABLE IF NOT EXISTS job_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  db.run(
    `CREATE INDEX IF NOT EXISTS idx_job_logs_job_created
     ON job_logs (job_id, created_at DESC)`
  );
});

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
    lastPing: row.last_ping,
    createdAt: row.created_at,
    notificationEmail: row.notification_email,
  };
}

async function list() {
  const rows = await all('SELECT * FROM jobs ORDER BY created_at DESC');
  return rows.map(toJob);
}

async function getJob(id) {
  const row = await get('SELECT * FROM jobs WHERE id = ?', [id]);
  return toJob(row);
}

async function create(data) {
  const job = {
    id: uuidv4(),
    name: data.name,
    intervalMinutes: data.intervalMinutes || 60,
    notificationEmail: data.notificationEmail || null,
    status: 'waiting',
    lastPing: null,
    createdAt: new Date().toISOString(),
  };

  await withTransaction(async () => {
    await run(
      `INSERT INTO jobs (id, name, interval_minutes, notification_email, status, last_ping, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [job.id, job.name, job.intervalMinutes, job.notificationEmail, job.status, job.lastPing, job.createdAt]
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

async function listLogs(id, limit = 100) {
  const job = await getJob(id);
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

async function reactivate(id) {
  const current = await getJob(id);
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

  return { job: await getJob(id), reactivated: true };
}

async function remove(id) {
  const current = await getJob(id);
  if (!current) return false;

  await withTransaction(async () => {
    await run(`DELETE FROM job_logs WHERE job_id = ?`, [id]);
    await run(`DELETE FROM jobs WHERE id = ?`, [id]);
  });

  return true;
}

async function clearLogs(id) {
  const current = await getJob(id);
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

// Fecha o banco ao encerrar o processo
process.on('exit', () => db.close());

const ready = Promise.resolve();

module.exports = {
  ready,
  list,
  get: getJob,
  create,
  ping,
  updateStatus,
  listLogs,
  reactivate,
  remove,
  clearLogs,
};
