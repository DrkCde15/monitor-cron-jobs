const express = require('express');
const routes = require('./routes');
const { start: startScheduler } = require('./scheduler');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use('/api', routes);

app.get('/healthz', (req, res) => {
  res.json({ status: 'ok', service: 'monitor-cron-jobs' });
});

app.listen(PORT, () => {
  console.log(`Monitor de cron jobs rodando em: http://localhost:${PORT}`);
  startScheduler();
});

module.exports = app;
