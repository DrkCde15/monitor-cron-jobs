const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { after, before, test } = require('node:test');
const sqlite3 = require('sqlite3').verbose();
const { isValidWebhookUrl } = require('../notifications');

const root = path.join(__dirname, '..');
let baseUrl;
let child;
let tempDir;
let alice;
let bob;

function runSql(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (error) => (error ? reject(error) : resolve()));
  });
}

function closeDb(db) {
  return new Promise((resolve, reject) => {
    db.close((error) => (error ? reject(error) : resolve()));
  });
}

async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function register(email, password = 'a-long-test-password') {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = await response.json();
  return {
    response,
    body,
    cookie: response.headers.get('set-cookie')?.split(';')[0],
  };
}

async function accountRequest(account, route, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set('Cookie', account.cookie);
  const method = (options.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers.set('X-CSRF-Token', account.csrfToken);
  }
  return fetch(`${baseUrl}${route}`, { ...options, method, headers });
}

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cron-monitor-test-'));
  const database = new sqlite3.Database(path.join(tempDir, 'jobs.db'));
  await runSql(
    database,
    `CREATE TABLE jobs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      interval_minutes INTEGER NOT NULL DEFAULT 60,
      notification_email TEXT,
      status TEXT NOT NULL DEFAULT 'waiting',
      last_ping TEXT,
      created_at TEXT NOT NULL
    )`
  );
  await runSql(
    database,
    `INSERT INTO jobs (id, name, interval_minutes, status, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    ['existing-job', 'Legacy job', 30, 'waiting', new Date().toISOString()]
  );
  await closeDb(database);

  const port = await unusedPort();
  baseUrl = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    API_KEY: 'legacy-global-key-must-not-authenticate',
    JOB_DB_PATH: path.join(tempDir, 'jobs.db'),
    PORT: String(port),
    SCHEDULER_INTERVAL_MS: '100',
  };
  child = spawn(process.execPath, ['index.js'], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const started = Date.now();
  while (Date.now() - started < 10000) {
    if (child.exitCode !== null) throw new Error('Server exited before becoming ready');
    try {
      const response = await fetch(`${baseUrl}/api/auth/me`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill('SIGTERM');
  throw new Error('Server did not become ready in time');
});

after(async () => {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
  }
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

test('registers accounts, protects the API, and assigns legacy jobs to the first account', async () => {
  const anonymous = await fetch(`${baseUrl}/api/jobs`);
  assert.equal(anonymous.status, 401);
  const anonymousSession = await fetch(`${baseUrl}/api/auth/me`);
  assert.deepEqual(await anonymousSession.json(), { authenticated: false });

  const registered = await register('alice@example.com');
  assert.equal(registered.response.status, 201);
  alice = {
    cookie: registered.cookie,
    csrfToken: registered.body.csrfToken,
    user: registered.body.user,
  };
  assert.equal(alice.user.email, 'alice@example.com');

  const failedLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'wrong-password' }),
  });
  assert.equal(failedLogin.status, 401);
  const loggedIn = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'a-long-test-password' }),
  });
  const loginBody = await loggedIn.json();
  assert.equal(loggedIn.status, 200);
  const loginSession = {
    cookie: loggedIn.headers.get('set-cookie')?.split(';')[0],
    csrfToken: loginBody.csrfToken,
  };
  const logout = await accountRequest(loginSession, '/api/auth/logout', { method: 'POST' });
  assert.equal(logout.status, 200);
  assert.deepEqual(await (await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: loginSession.cookie },
  })).json(), { authenticated: false });

  const jobsResponse = await accountRequest(alice, '/api/jobs');
  assert.equal(jobsResponse.status, 200);
  const jobs = await jobsResponse.json();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, 'existing-job');
  assert.equal(jobs[0].graceMinutes, 0);
  assert.equal(jobs[0].notificationWebhook, null);
  assert.equal(jobs[0].description, null);

  const duplicate = await register('ALICE@example.com');
  assert.equal(duplicate.response.status, 409);

  const missingCsrf = await fetch(`${baseUrl}/api/jobs`, {
    method: 'POST',
    headers: {
      Cookie: alice.cookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name: 'csrf-check' }),
  });
  assert.equal(missingCsrf.status, 403);
});

test('isolates job records by account and keeps ping tokens usable by cron processes', async () => {
  const created = await accountRequest(alice, '/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'daily-report',
      description: 'Sends the daily report',
      intervalMinutes: 60,
      graceMinutes: 15,
      notificationEmail: 'ops@example.com',
      notificationWebhook: 'https://example.com/alerts',
    }),
  });
  assert.equal(created.status, 201);
  const job = await created.json();
  assert.equal(job.intervalMinutes, 60);
  assert.equal(job.graceMinutes, 15);
  assert.equal(job.description, 'Sends the daily report');
  assert.equal(job.notificationWebhook, 'https://example.com/alerts');
  assert.equal(Object.hasOwn(job, 'ownerId'), false);

  const registeredBob = await register('bob@example.com');
  assert.equal(registeredBob.response.status, 201);
  bob = {
    cookie: registeredBob.cookie,
    csrfToken: registeredBob.body.csrfToken,
    user: registeredBob.body.user,
  };

  const bobsJobs = await accountRequest(bob, '/api/jobs');
  assert.deepEqual(await bobsJobs.json(), []);
  const hiddenJob = await accountRequest(bob, `/api/jobs/${job.id}`);
  assert.equal(hiddenJob.status, 404);
  const hiddenLogs = await accountRequest(bob, `/api/jobs/${job.id}/logs`);
  assert.equal(hiddenLogs.status, 404);
  const cannotReactivate = await accountRequest(bob, `/api/jobs/${job.id}/reactivate`, { method: 'POST' });
  assert.equal(cannotReactivate.status, 404);
  const cannotClearLogs = await accountRequest(bob, `/api/jobs/${job.id}/logs`, { method: 'DELETE' });
  assert.equal(cannotClearLogs.status, 404);
  const cannotDelete = await accountRequest(bob, `/api/jobs/${job.id}`, { method: 'DELETE' });
  assert.equal(cannotDelete.status, 404);

  const invalidGrace = await accountRequest(alice, '/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'too-long-window', intervalMinutes: 10000, graceMinutes: 1000 }),
  });
  assert.equal(invalidGrace.status, 400);
  const localWebhook = await accountRequest(alice, '/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'local-target', notificationWebhook: 'http://127.0.0.1/hook' }),
  });
  assert.equal(localWebhook.status, 400);

  const ping = await fetch(`${baseUrl}/api/ping/${job.id}`, { method: 'POST' });
  assert.equal(ping.status, 200);
  assert.deepEqual(await ping.json(), { ok: true, message: 'Ping registrado' });
  const aliceJobs = await accountRequest(alice, '/api/jobs');
  assert.equal((await aliceJobs.json()).length, 2);
});

test('accepts public HTTP(S) webhook URLs and rejects local destinations', () => {
  assert.equal(isValidWebhookUrl('https://hooks.example.com/cron'), true);
  assert.equal(isValidWebhookUrl('https://203.0.113.8/cron'), false);
  assert.equal(isValidWebhookUrl('http://127.0.0.1/hook'), false);
  assert.equal(isValidWebhookUrl('http://[::1]/hook'), false);
  assert.equal(isValidWebhookUrl('http://localhost/hook'), false);
  assert.equal(isValidWebhookUrl('file:///etc/passwd'), false);
  assert.equal(isValidWebhookUrl('https://user:pass@example.com/hook'), false);
});

test('scheduler applies the grace period before marking a job failing', async () => {
  const response = await accountRequest(alice, '/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'grace-window', intervalMinutes: 1, graceMinutes: 1 }),
  });
  const job = await response.json();
  await fetch(`${baseUrl}/api/ping/${job.id}`, { method: 'POST' });

  const database = new sqlite3.Database(path.join(tempDir, 'jobs.db'));
  try {
    await runSql(
      database,
      'UPDATE jobs SET last_ping = ? WHERE id = ?',
      [new Date(Date.now() - 90000).toISOString(), job.id]
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    let current = await accountRequest(alice, `/api/jobs/${job.id}`);
    assert.equal((await current.json()).status, 'ok');

    await runSql(
      database,
      'UPDATE jobs SET last_ping = ? WHERE id = ?',
      [new Date(Date.now() - 180000).toISOString(), job.id]
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    current = await accountRequest(alice, `/api/jobs/${job.id}`);
    assert.equal((await current.json()).status, 'failing');
  } finally {
    await closeDb(database);
  }
});
