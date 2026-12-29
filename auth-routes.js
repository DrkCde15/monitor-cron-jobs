const express = require('express');
const jobStore = require('./job-store');
const {
  createLoginSession,
  destroyLoginSession,
  findSession,
  hashPassword,
  requireAuth,
  requireCsrf,
  verifyPassword,
} = require('./auth');

const router = express.Router();
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const DUMMY_PASSWORD_HASH = `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`;
const attempts = new Map();

function rateLimitAuth(req, res, next) {
  const now = Date.now();
  const ip = req.ip;
  const current = attempts.get(ip);
  const entry = !current || current.resetAt <= now
    ? { count: 0, resetAt: now + ATTEMPT_WINDOW_MS }
    : current;

  if (entry.count >= MAX_ATTEMPTS) {
    res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
    return res.status(429).json({ error: 'Muitas tentativas. Aguarde antes de tentar novamente.' });
  }

  entry.count += 1;
  attempts.set(ip, entry);
  if (attempts.size > 10000) {
    for (const [key, value] of attempts) {
      if (value.resetAt <= now) attempts.delete(key);
    }
  }
  return next();
}

router.get('/me', async (req, res, next) => {
  try {
    const session = await findSession(req);
    if (!session) return res.json({ authenticated: false });
    return res.json({
      authenticated: true,
      user: { id: session.userId, email: session.email },
      csrfToken: session.csrfToken,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/register', rateLimitAuth, async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
      return res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
    }
    if (password.length < 12 || password.length > 256) {
      return res.status(400).json({ error: 'A senha deve ter entre 12 e 256 caracteres.' });
    }

    let user;
    try {
      user = await jobStore.createUser({ email, passwordHash: await hashPassword(password) });
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT' || error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
      }
      throw error;
    }

    await jobStore.adoptUnownedJobs(user.id);
    const sessionUser = await createLoginSession(res, user);
    attempts.delete(req.ip);
    return res.status(201).json({
      authenticated: true,
      user: { id: sessionUser.id, email: sessionUser.email },
      csrfToken: sessionUser.csrfToken,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/login', rateLimitAuth, async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password || password.length > 256) {
      return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    }

    const user = await jobStore.getUserByEmail(email);
    const validPassword = await verifyPassword(password, user?.passwordHash || DUMMY_PASSWORD_HASH);
    if (!user || !validPassword) {
      return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    }

    const sessionUser = await createLoginSession(res, user);
    attempts.delete(req.ip);
    return res.json({
      authenticated: true,
      user: { id: sessionUser.id, email: sessionUser.email },
      csrfToken: sessionUser.csrfToken,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/logout', requireAuth, requireCsrf, async (req, res, next) => {
  try {
    await destroyLoginSession(req, res);
    return res.json({ authenticated: false });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
