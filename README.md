# 01. Monitor de cron jobs

- O problema: Tarefa agendada para de rodar e ninguém percebe por dias.
- Quem paga: Times de desenvolvimento.
- Concorrente que já cobra: Healthchecks.io. Preços: https://healthchecks.io/pricing/
- Concorrente adicional: Dead Man's Snitch. Preços: https://deadsnitch.com
- Status do link: ✅ Link ativo

Fonte: `50-IDEIAS-SAAS.md` — /home/julio-cesar/Downloads/devsmafia-ideias-saas-devs-pt

---

## MVP — Monitor de Cron Jobs (Node.js + Express)

API REST simples para registrar jobs cron, receber pings e alertar quando um job não reporta dentro do intervalo esperado.

### Estrutura do projeto

```
.
├── index.js          # Entry point do servidor Express
├── routes.js         # Rotas da API (jobs e ping)
├── job-store.js      # Persistência em SQLite (arquivo `jobs.db`)
├── scheduler.js      # Verificação periódica de jobs sem ping
├── dashboard.html    # Dashboard HTML simples para visualizar status
├── Dockerfile        # Imagem Docker (Node 18 Alpine + build tools)
├── package.json      # Dependências e scripts
└── README.md         # Este arquivo
```

### Rodando localmente

```bash
# 1. Instalar dependências
npm install

# 2. Iniciar em modo desenvolvimento
npm run dev

# 3. Ou iniciar em produção
npm start
```

O servidor sobe na porta `3000` (ou `PORT` definida por variável de ambiente).

### Endpoints

| Método | Caminho | Descrição |
|--------|---------|-----------|
| `GET` | `/healthz` | Health check do serviço |
| `GET` | `/api/jobs` | Lista todos os jobs cadastrados |
| `GET` | `/api/jobs/:id` | Detalhes de um job específico |
| `POST` | `/api/jobs` | Cria um novo job |
| `POST` | `/api/jobs/:id/reactivate` | Reativa um job e inicia uma nova janela de monitoramento |
| `GET` | `/api/jobs/:id/logs` | Lista os logs/eventos do job |
| `DELETE` | `/api/jobs/:id/logs` | Apaga os logs do job (mantém o job) |
| `DELETE` | `/api/jobs/:id` | Apaga o job e todos os seus logs |
| `POST` | `/api/ping/:id` | Registra ping de um job (chamado pelo cron) |

### Criar um job

```bash
curl -X POST http://localhost:3000/api/jobs \
  -H "Content-Type: application/json" \
  -d '{"name": "backup-noturno", "intervalMinutes": 120, "notificationEmail": "dev@empresa.com"}'
```

### Ping de um job

O próprio job (via cron ou sistema externo) deve chamar:

```bash
curl -X POST http://localhost:3000/api/ping/:id
```

### Dashboard

Na raiz (`http://localhost:3000`) é possível **criar um novo cron job** pelo botão **Novo cron job** (nome, intervalo em minutos e e-mail opcional), além de **reativar** um job falho/aguardando, **ver os logs** de criação, ping, falha e reativação, **apagar os logs** de um job ou **excluir** o job (com confirmação de exclusão).

```bash
# Reativar um job manualmente
curl -X POST http://localhost:3000/api/jobs/:id/reactivate

# Ver os logs
curl http://localhost:3000/api/jobs/:id/logs

# Apagar apenas os logs (mantém o job)
curl -X DELETE http://localhost:3000/api/jobs/:id/logs

# Apagar o job e todos os seus logs
curl -X DELETE http://localhost:3000/api/jobs/:id
```

### Docker

```bash
# Build
docker build -t monitor-cron-jobs .

# Run
docker run -p 3000:3000 -e PORT=3000 monitor-cron-jobs
```

> **Nota:** o banco SQLite é armazenado em `jobs.db` dentro do container. Para persistir dados entre reinicializações, monte um volume:
> ```bash
> docker run -p 3000:3000 -v $(pwd)/jobs.db:/app/jobs.db monitor-cron-jobs
> ```

### Próximos passos (roadmap)

- [x] Persistência em banco (SQLite / PostgreSQL / Firestore) — SQLite implementado
- [x] Scheduler interno para detecção automática de jobs faltando (marca como `failing` após `interval_minutes` sem ping)
- [ ] Notificações por e-mail (Nodemailer + SendGrid/Mailgun)
- [ ] Notificações por webhook (POST para URL do cliente)
- [x] Dashboard HTML simples para visualização de status (acessível em `/`)
- [x] Ações no dashboard: reativar job, ver logs, apagar logs e excluir job
- [x] Cadastro de cron jobs pela interface (botão **Novo cron job**)
- [ ] Autenticação básica / API keys
- [ ] Plano de preços: Free (1 job) / Starter (US$5/mês) / Pro (ilimitado)

---

*Projeto criado a partir da lista "50 ideias de SaaS para devs" — veja o arquivo original em `/home/julio-cesar/Downloads/devsmafia-ideias-saas-devs-pt/50-IDEIAS-SAAS.md`.*
