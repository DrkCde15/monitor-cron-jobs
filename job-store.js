const { v4: uuidv4 } = require('uuid');

let jobs = [];

function list() {
  return jobs.map((j) => ({
    id: j.id,
    name: j.name,
    status: j.status,
    intervalMinutes: j.intervalMinutes,
    lastPing: j.lastPing,
    createdAt: j.createdAt,
  }));
}

function get(id) {
  return jobs.find((j) => j.id === id);
}

function create(data) {
  const job = {
    id: uuidv4(),
    name: data.name,
    intervalMinutes: data.intervalMinutes || 60,
    notificationEmail: data.notificationEmail || null,
    status: 'waiting',
    lastPing: null,
    createdAt: data.createdAt,
  };
  jobs.push(job);
  return job;
}

function ping(id) {
  const job = get(id);
  if (!job) return null;

  job.lastPing = new Date().toISOString();
  job.status = 'ok';
  return job;
}

module.exports = { list, get, create, ping };
