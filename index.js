require('dotenv').config();

const express = require('express');
const path = require('path');
const jobStore = require('./job-store');
const authRoutes = require('./auth-routes');
const routes = require('./routes');
const pingRoutes = require('./ping-routes');
const { start: startScheduler } = require('./scheduler');
const { requireAuth, requireCsrf } = require('./auth');

const app = express();
const PORT = process.env.PORT || 3000;
const publicDirectory = path.join(__dirname, 'public');

app.use(express.json({ limit: '16kb' }));
app.use('/api/auth', authRoutes);
app.use('/api/ping', pingRoutes);
app.use('/api', requireAuth, requireCsrf, routes);
app.use(express.static(publicDirectory));

app.get('/', (req, res) => {
  res.sendFile(path.join(publicDirectory, 'dashboard.html'));
});

app.get('/healthz', (req, res) => {
  res.json({ status: 'ok', service: 'monitor-cron-jobs' });
});

app.use((err, req, res, next) => {
  console.error(`[HTTP] ${req.method} ${req.path}:`, err);
  if (res.headersSent) return next(err);
  return res.status(500).json({ error: 'Erro interno do servidor.' });
});

jobStore.ready
  .then(() => {
    const server = app.listen(PORT, () => {
      console.log(`Monitor de cron jobs rodando em: http://localhost:${PORT}`);
      startScheduler();
    });
    server.on('error', (err) => {
      console.error(`Não foi possível iniciar o servidor na porta ${PORT}:`, err.message);
      process.exit(1);
    });
  })
  .catch((err) => {
    console.error('Erro ao inicializar o monitor:', err);
    process.exit(1);
  });

module.exports = app;
