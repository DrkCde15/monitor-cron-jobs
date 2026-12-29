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

// GET /api/jobs/:id/logs - histórico de eventos do job
router.get('/jobs/:id/logs', async (req, res) => {
  try {
    const logs = await jobStore.listLogs(req.params.id, req.query.limit);
    if (!logs) {
      return res.status(404).json({ error: 'Job não encontrado' });
    }
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/jobs/:id/reactivate - reativa um job falho/aguardando
router.post('/jobs/:id/reactivate', async (req, res) => {
  try {
    const result = await jobStore.reactivate(req.params.id);
    if (!result) {
      return res.status(404).json({ error: 'Job não encontrado' });
    }
    res.json({
      ok: true,
      reactivated: result.reactivated,
      message: result.reactivated
        ? 'Job reativado; nova janela de monitoramento iniciada'
        : 'Job já estava ativo',
      job: result.job,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/jobs/:id/logs - apaga os logs do job (mantém o job)
router.delete('/jobs/:id/logs', async (req, res) => {
  try {
    const result = await jobStore.clearLogs(req.params.id);
    if (!result) {
      return res.status(404).json({ error: 'Job não encontrado' });
    }
    res.json({
      ok: true,
      deleted: result.deleted,
      message: 'Logs apagados',
      job: result.job,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/jobs/:id - apaga o job e todos os seus logs
router.delete('/jobs/:id', async (req, res) => {
  try {
    const deleted = await jobStore.remove(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Job não encontrado' });
    }
    res.json({ ok: true, message: 'Job e logs apagados' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
