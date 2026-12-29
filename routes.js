const express = require('express');
const { v4: uuidv4 } = require('uuid');
const jobStore = require('./job-store');

const router = express.Router();

// GET /api/jobs - lista todos os jobs
router.get('/jobs', (req, res) => {
  res.json(jobStore.list());
});

// GET /api/jobs/:id - detalhes de um job
router.get('/jobs/:id', (req, res) => {
  const job = jobStore.get(req.params.id);
  if (!job) {
    return res.status(404).json({ error: 'Job não encontrado' });
  }
  res.json(job);
});

// POST /api/jobs - cria um novo job
router.post('/jobs', (req, res) => {
  const { name, intervalMinutes = 60, notificationEmail } = req.body;

  if (!name || typeof name !== 'string') {
    return res.status(400).json({ error: 'Campo "name" é obrigatório' });
  }

  const job = jobStore.create({
    name,
    intervalMinutes,
    notificationEmail,
    status: 'waiting',
    createdAt: new Date().toISOString(),
  });

  res.status(201).json(job);
});

// POST /api/ping/:id - ping de um job (chamado pelo cron)
router.post('/ping/:id', (req, res) => {
  const job = jobStore.ping(req.params.id);
  if (!job) {
    return res.status(404).json({ error: 'Job não encontrado' });
  }
  res.json({ ok: true, message: 'Ping registrado', job });
});

module.exports = router;
