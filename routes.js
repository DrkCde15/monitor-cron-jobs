const express = require('express');
const jobStore = require('./job-store');

const router = express.Router();

// GET /api/jobs - lista todos os jobs
router.get('/jobs', async (req, res) => {
  try {
    const jobs = await jobStore.list();
    res.json(jobs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/jobs/:id - detalhes de um job
router.get('/jobs/:id', async (req, res) => {
  try {
    const job = await jobStore.get(req.params.id);
    if (!job) {
      return res.status(404).json({ error: 'Job não encontrado' });
    }
    res.json(job);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/jobs - cria um novo job
router.post('/jobs', async (req, res) => {
  try {
    const { name, intervalMinutes = 60, notificationEmail } = req.body;

    if (!name || typeof name !== 'string') {
      return res.status(400).json({ error: 'Campo "name" é obrigatório' });
    }

    const job = await jobStore.create({
      name,
      intervalMinutes,
      notificationEmail,
      status: 'waiting',
      createdAt: new Date().toISOString(),
    });

    res.status(201).json(job);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ping/:id - ping de um job (chamado pelo cron)
router.post('/ping/:id', async (req, res) => {
  try {
    const job = await jobStore.ping(req.params.id);
    if (!job) {
      return res.status(404).json({ error: 'Job não encontrado' });
    }
    res.json({ ok: true, message: 'Ping registrado', job });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
