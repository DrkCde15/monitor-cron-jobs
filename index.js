const express = require('express');
const path = require('path');
const jobStore = require('./job-store');
const routes = require('./routes');
const { start: startScheduler } = require('./scheduler');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use('/api', routes);

// Dashboard HTML simples
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'dashboard.html'));
});

app.get('/healthz', (req, res) => {
  res.json({ status: 'ok', service: 'monitor-cron-jobs' });
});

jobStore.ready
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Monitor de cron jobs rodando em: http://localhost:${PORT}`);
      startScheduler();
    });
  })
  .catch((err) => {
    console.error('Erro ao inicializar o monitor:', err);
    process.exit(1);
  });

module.exports = app;
