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
├── auth.js           # Senhas, sessões e proteção CSRF
├── auth-routes.js    # Cadastro, login e logout
├── routes.js         # Rotas autenticadas de jobs
├── ping-routes.js    # Endpoint público de ping com UUID secreto
├── notifications.js  # Entrega de alertas por SMTP e webhook
├── job-store.js      # Persistência em SQLite (arquivo `jobs.db`)
├── scheduler.js      # Verificação periódica de jobs sem ping
├── public/
│   ├── dashboard.html # Dashboard para visualizar e gerenciar jobs
│   ├── cadastro.html  # Cadastro de conta
│   ├── login.html     # Login
│   ├── auth.css       # Estilos das páginas de acesso
│   └── auth.js        # Fluxo de cadastro e login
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

### Contas e acesso

O dashboard oferece cadastro aberto por e-mail e senha (mínimo de 12 caracteres). Cada conta acessa apenas os próprios jobs. As senhas são armazenadas com scrypt e a sessão usa um cookie HttpOnly com validade de sete dias. Em produção, publique o serviço por HTTPS para que o cookie seja seguro. Não há confirmação de e-mail nem recuperação de senha nesta versão.

O primeiro cadastro após a atualização recebe os jobs antigos que ainda não pertencem a uma conta. Os pings dos cron jobs não exigem sessão: o UUID do job é a credencial secreta do ping, por isso mantenha o comando gerado privado.

Endpoints de conta: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` e `POST /api/auth/logout`. A API de gerenciamento de jobs exige uma sessão autenticada.

### Notificações

Os alertas são enviados uma vez quando o scheduler muda o status de um job para `failing`. Configure SMTP para e-mail; SendGrid e Mailgun funcionam pelas credenciais SMTP deles. Use `SMTP_URL` **ou** `SMTP_HOST`, com `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` e `SMTP_FROM`. Exemplo com SMTP genérico:

```bash
SMTP_HOST="smtp.exemplo.com" \
SMTP_PORT=587 \
SMTP_USER="usuario" \
SMTP_PASS="senha" \
SMTP_FROM="Monitor de Cron Jobs <alertas@exemplo.com>" \
npm start
```

Informe o destinatário de e-mail e, opcionalmente, uma URL de webhook ao criar o job no dashboard ou pela API. O webhook recebe um `POST` JSON com `event: "job.failing"` e os dados básicos do job. URLs locais e endereços IP privados são bloqueados na hora do envio. Falhas de entrega aparecem nos logs do job e no log do servidor.

### Endpoints

| Método | Caminho | Descrição |
|--------|---------|-----------|
| `GET` | `/healthz` | Health check do serviço |
| `POST` | `/api/auth/register` | Cria uma conta e inicia a sessão |
| `POST` | `/api/auth/login` | Inicia uma sessão |
| `GET` | `/api/auth/me` | Consulta a sessão atual |
| `POST` | `/api/auth/logout` | Encerra a sessão |
| `GET` | `/api/jobs` | Lista os jobs da conta autenticada |
| `GET` | `/api/jobs/:id` | Detalhes de um job específico |
| `POST` | `/api/jobs` | Cria um novo job |
| `POST` | `/api/jobs/:id/reactivate` | Reativa um job e inicia uma nova janela de monitoramento |
| `GET` | `/api/jobs/:id/logs` | Lista os logs/eventos do job |
| `DELETE` | `/api/jobs/:id/logs` | Apaga os logs do job (mantém o job) |
| `DELETE` | `/api/jobs/:id` | Apaga o job e todos os seus logs |
| `POST` | `/api/ping/:id` | Registra ping usando o UUID secreto do job |

### Usar a API de gerenciamento

```bash
curl -i -c cookies.txt -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "dev@empresa.com", "password": "sua-senha-de-12-caracteres"}'
```

Use o cookie recebido e o `csrfToken` do JSON de resposta nas operações que alteram dados:

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/jobs \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: SEU_CSRF_TOKEN" \
  -d '{"name": "backup-noturno", "intervalMinutes": 120, "notificationEmail": "dev@empresa.com"}'
```

O próprio cron pode chamar o ping sem login, usando o UUID secreto fornecido ao criar o job:

```bash
curl -X POST http://localhost:3000/api/ping/UUID_DO_JOB
```

### Dashboard

As páginas de acesso estão disponíveis em `/cadastro.html` e `/login.html`. A raiz (`http://localhost:3000`) e `/dashboard.html` abrem o dashboard; usuários sem sessão são encaminhados para o login. Após entrar, é possível **criar um novo cron job** pelo botão **Novo cron job** (nome, descrição opcional, intervalo com unidade minutos/horas/dias/semanas, tolerância opcional, e-mail e webhook opcionais), além de **reativar** um job falho/aguardando, **ver os logs** de criação, ping, falha e notificações, **apagar os logs** de um job ou **excluir** o job (com confirmação de exclusão). A tela inclui busca por nome/ID e filtro por status. Ao criar, o dashboard mostra o comando de ping.

```bash
# Defina estes valores após autenticar pela API de gerenciamento
COOKIE_JAR=cookies.txt
CSRF_TOKEN=SEU_CSRF_TOKEN

# Reativar um job manualmente
curl -b "$COOKIE_JAR" -H "X-CSRF-Token: $CSRF_TOKEN" \
  -X POST http://localhost:3000/api/jobs/:id/reactivate

# Ver os logs
curl -b "$COOKIE_JAR" http://localhost:3000/api/jobs/:id/logs

# Apagar apenas os logs (mantém o job)
curl -b "$COOKIE_JAR" -H "X-CSRF-Token: $CSRF_TOKEN" \
  -X DELETE http://localhost:3000/api/jobs/:id/logs

# Apagar o job e todos os seus logs
curl -b "$COOKIE_JAR" -H "X-CSRF-Token: $CSRF_TOKEN" \
  -X DELETE http://localhost:3000/api/jobs/:id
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
- [x] Scheduler interno para detecção automática de jobs faltando (marca como `failing` após `interval_minutes + grace_minutes` sem ping)
- [x] Notificações por e-mail (Nodemailer + SMTP, compatível com SendGrid/Mailgun)
- [x] Notificações por webhook (POST JSON para URL pública do cliente)
- [x] Contas individuais, sessões seguras e isolamento de jobs por usuário
- [x] Dashboard HTML simples para visualização de status (acessível em `/`)
- [x] Ações no dashboard: reativar job, ver logs, apagar logs e excluir job
- [x] Cadastro de cron jobs pela interface (botão **Novo cron job**)
- [ ] Plano de preços: Free (1 job) / Starter (US$5/mês) / Pro (ilimitado)

---

*Projeto criado a partir da lista "50 ideias de SaaS para devs" — veja o arquivo original em `/home/julio-cesar/Downloads/devsmafia-ideias-saas-devs-pt/50-IDEIAS-SAAS.md`.*
