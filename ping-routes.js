const express = require('express');
const jobStore = require('./job-store');

const router = express.Router();

router.post('/:id', async (req, res) => {
  try {
    const job = await jobStore.ping(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job não encontrado' });
    return res.json({ ok: true, message: 'Ping registrado' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

module.exports = router;
