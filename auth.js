const { createHash, randomBytes, scrypt, timingSafeEqual } = require('crypto');
const { promisify } = require('util');
const jobStore = require('./job-store');

const scryptAsync = promisify(scrypt);
const SESSION_COOKIE = 'monitor_session';
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt}$${hash.toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  const [algorithm, salt, expectedHex] = (storedHash || '').split('$');
  if (algorithm !== 'scrypt' || !salt || !/^[a-f0-9]{128}$/i.test(expectedHex || '')) {
    return false;
  }

  const actual = await scryptAsync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function readCookie(req, name) {
  const cookieHeader = req.get('cookie') || '';
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS * 1000,
  };
}

async function createLoginSession(res, user) {
  const token = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();
  await jobStore.createSession({
    tokenHash: hashToken(token),
    userId: user.id,
    csrfToken,
    expiresAt,
  });
  res.cookie(SESSION_COOKIE, token, cookieOptions());
  return { id: user.id, email: user.email, csrfToken };
}

async function findSession(req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token || token.length > 128) return null;
  return jobStore.getSession(hashToken(token));
}

async function requireAuth(req, res, next) {
  try {
    const session = await findSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Entre na sua conta para continuar.' });
    }
    req.user = { id: session.userId, email: session.email };
    req.session = session;
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const supplied = Buffer.from(req.get('x-csrf-token') || '');
  const expected = Buffer.from(req.session.csrfToken);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(403).json({ error: 'Token de segurança inválido. Atualize a página e tente novamente.' });
  }
  return next();
}

async function destroyLoginSession(req, res) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token && token.length <= 128) {
    await jobStore.deleteSession(hashToken(token));
  }
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

module.exports = {
  SESSION_COOKIE,
  createLoginSession,
  destroyLoginSession,
  findSession,
  hashPassword,
  requireAuth,
  requireCsrf,
  verifyPassword,
};
