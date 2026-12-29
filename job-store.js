const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { v4: uuidv4 } = require('uuid');

// Banco SQLite em arquivo local (jobs.db na raiz do projeto)
const db = new sqlite3.Database(path.join(__dirname, 'jobs.db'));

// Cria a tabela se não existir
db.serialize(() => {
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

  await run(
    `INSERT INTO jobs (id, name, interval_minutes, notification_email, status, last_ping, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [job.id, job.name, job.intervalMinutes, job.notificationEmail, job.status, job.lastPing, job.createdAt]
  );

  return job;
}

async function updateStatus(id, status) {
  await run(`UPDATE jobs SET status = ? WHERE id = ?`, [status, id]);
  return { id, status };
}

async function ping(id) {
  const job = await getJob(id);
  if (!job) return null;

  await run(
    `UPDATE jobs SET last_ping = ?, status = 'ok' WHERE id = ?`,
    [new Date().toISOString(), id]
  );

  return { ...job, status: 'ok', lastPing: new Date().toISOString() };
}

// Fecha o banco ao encerrar o processo
process.on('exit', () => db.close());

module.exports = { list, get: getJob, create, ping, updateStatus };
