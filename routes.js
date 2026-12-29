const express = require('express');
const jobStore = require('./job-store');
const { isValidWebhookUrl } = require('./notifications');

const router = express.Router();

// GET /api/jobs - lista todos os jobs
router.get('/jobs', async (req, res) => {
  try {
    const jobs = await jobStore.list(req.user.id);
    res.json(jobs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/jobs/:id - detalhes de um job
router.get('/jobs/:id', async (req, res) => {
  try {
    const job = await jobStore.get(req.params.id, req.user.id);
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
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const intervalMinutes = body.intervalMinutes === undefined ? 60 : Number(body.intervalMinutes);
    const notificationEmail =
      typeof body.notificationEmail === 'string' && body.notificationEmail.trim()
        ? body.notificationEmail.trim()
        : null;
    const notificationWebhook =
      typeof body.notificationWebhook === 'string' && body.notificationWebhook.trim()
        ? body.notificationWebhook.trim()
        : null;
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const graceMinutes = body.graceMinutes === undefined ? 0 : Number(body.graceMinutes);

    if (!name) {
      return res.status(400).json({ error: 'Campo "name" é obrigatório' });
    }
    if (name.length > 100) {
      return res.status(400).json({ error: 'Campo "name" deve ter no máximo 100 caracteres' });
    }
    if (description.length > 280) {
      return res.status(400).json({ error: 'Campo "description" deve ter no máximo 280 caracteres' });
    }
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 10080) {
      return res.status(400).json({
        error: 'Campo "intervalMinutes" deve ser um número inteiro entre 1 e 10080',
      });
    }
    if (
      !Number.isInteger(graceMinutes) ||
      graceMinutes < 0 ||
      graceMinutes > 10080 ||
      intervalMinutes + graceMinutes > 10080
    ) {
      return res.status(400).json({
        error: 'Campo "graceMinutes" deve ser um inteiro a partir de 0 e intervalo + tolerância não pode passar de 10080 minutos',
      });
    }
    if (
      notificationEmail &&
      (notificationEmail.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notificationEmail))
    ) {
      return res.status(400).json({ error: 'Campo "notificationEmail" deve ser um e-mail válido' });
    }
    if (
      notificationWebhook &&
      (notificationWebhook.length > 2048 || !isValidWebhookUrl(notificationWebhook))
    ) {
      return res.status(400).json({
        error: 'Campo "notificationWebhook" deve ser uma URL HTTP ou HTTPS válida, sem usuário ou senha',
      });
    }

    const job = await jobStore.create({
      name,
      ownerId: req.user.id,
      description: description || null,
      intervalMinutes,
      graceMinutes,
      notificationEmail,
      notificationWebhook,
      status: 'waiting',
      createdAt: new Date().toISOString(),
    });

    res.status(201).json(job);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/jobs/:id/logs - histórico de eventos do job
router.get('/jobs/:id/logs', async (req, res) => {
  try {
    const logs = await jobStore.listLogs(req.params.id, req.query.limit, req.user.id);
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
    const result = await jobStore.reactivate(req.params.id, req.user.id);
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
    const result = await jobStore.clearLogs(req.params.id, req.user.id);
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
    const deleted = await jobStore.remove(req.params.id, req.user.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Job não encontrado' });
    }
    res.json({ ok: true, message: 'Job e logs apagados' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
