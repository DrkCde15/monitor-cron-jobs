const jobStore = require('./job-store');

const CHECK_INTERVAL_MS = parseInt(process.env.SCHEDULER_INTERVAL_MS, 10) || 60 * 1000; // 1 minuto

async function checkJobs() {
  try {
    const jobs = await jobStore.list();
    const now = new Date();

    for (const job of jobs) {
      if (!job.lastPing) continue; // nunca pingou, aguarda primeiro ping

      const lastPing = new Date(job.lastPing);
      const diffMinutes = (now - lastPing) / (1000 * 60);

      if (diffMinutes > job.intervalMinutes && job.status !== 'failing') {
        await jobStore.updateStatus(job.id, 'failing');
        console.log(
          `[${now.toISOString()}] Job "${job.name}" (${job.id}) marcado como FAILING — último ping há ${Math.round(diffMinutes)}min (intervalo: ${job.intervalMinutes}min)`
        );
      }
    }
  } catch (err) {
    console.error('[Scheduler] Erro ao verificar jobs:', err.message);
  }
}

function start() {
  console.log(`[Scheduler] Iniciado — verificação a cada ${CHECK_INTERVAL_MS / 1000}s`);
  setInterval(checkJobs, CHECK_INTERVAL_MS);
  // Executa uma verificação imediata ao iniciar
  checkJobs();
}

module.exports = { start, checkJobs };
