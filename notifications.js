const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');
const nodemailer = require('nodemailer');

const SMTP_URL = process.env.SMTP_URL;
const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT || (process.env.SMTP_SECURE === 'true' ? 465 : 587));
const SMTP_FROM = process.env.SMTP_FROM;

const transporter = SMTP_URL
  ? nodemailer.createTransport(SMTP_URL)
  : SMTP_HOST
    ? nodemailer.createTransport({
        host: SMTP_HOST,
        port: SMTP_PORT,
        secure: process.env.SMTP_SECURE === 'true',
        auth:
          process.env.SMTP_USER && process.env.SMTP_PASS
            ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
            : undefined,
      })
    : null;

function isPublicAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b, c] = address.split('.').map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    );
  }

  if (net.isIPv6(address)) {
    const normalized = address.toLowerCase();
    return (
      (normalized.startsWith('2') || normalized.startsWith('3')) &&
      !normalized.startsWith('2001:db8:') &&
      !normalized.startsWith('2001:0:') &&
      !normalized.startsWith('2001:2:') &&
      !normalized.startsWith('2001:10:') &&
      !normalized.startsWith('2001:20:') &&
      !normalized.startsWith('2002:')
    );
  }

  return false;
}

function isValidWebhookUrl(value) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      Boolean(hostname) &&
      hostname !== 'localhost' &&
      !hostname.endsWith('.localhost') &&
      (!net.isIP(hostname) || isPublicAddress(hostname))
    );
  } catch {
    return false;
  }
}

function resolvePublicAddress(hostname) {
  return new Promise((resolve, reject) => {
    const family = net.isIP(hostname);
    const lookup = (err, addresses) => {
      if (err) return reject(err);
      if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
        return reject(new Error('Webhook deve apontar para um endereço IP público'));
      }
      resolve(addresses[0]);
    };

    if (family) {
      return lookup(null, [{ address: hostname, family }]);
    }

    dns.lookup(hostname, { all: true, verbatim: true }, lookup);
  });
}

async function postWebhook(rawUrl, payload) {
  if (!isValidWebhookUrl(rawUrl)) throw new Error('URL de webhook inválida');

  const url = new URL(rawUrl);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const address = await resolvePublicAddress(hostname);
  const client = url.protocol === 'https:' ? https : http;
  const body = Buffer.from(JSON.stringify(payload));

  await new Promise((resolve, reject) => {
    const request = client.request(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': body.length,
          'user-agent': 'monitor-cron-jobs/1.0',
        },
        lookup: (_hostname, _options, callback) =>
          callback(null, address.address, address.family),
        timeout: 5000,
      },
      (response) => {
        response.resume();
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`Webhook respondeu com HTTP ${response.statusCode}`));
        } else {
          resolve();
        }
      }
    );

    request.on('timeout', () => request.destroy(new Error('Tempo limite do webhook excedido')));
    request.on('error', reject);
    request.end(body);
  });
}

async function sendFailureNotifications(job) {
  const payload = {
    event: 'job.failing',
    occurredAt: new Date().toISOString(),
    job: {
      id: job.id,
      name: job.name,
      status: job.status,
      intervalMinutes: job.intervalMinutes,
      graceMinutes: job.graceMinutes,
      lastPing: job.lastPing,
    },
  };
  const deliveries = [];

  if (job.notificationEmail) {
    deliveries.push((async () => {
      if (!transporter || !SMTP_FROM) {
        return { channel: 'email', error: 'Configure SMTP_URL ou SMTP_HOST e SMTP_FROM' };
      }
      try {
        await transporter.sendMail({
          from: SMTP_FROM,
          to: job.notificationEmail,
          subject: `Cron job falhando: ${job.name}`,
          text: `O job "${job.name}" não enviou ping dentro do intervalo esperado.\nÚltimo ping: ${job.lastPing || 'nenhum'}`,
        });
        return { channel: 'email' };
      } catch (error) {
        return { channel: 'email', error: error.message };
      }
    })());
  }

  if (job.notificationWebhook) {
    deliveries.push((async () => {
      try {
        await postWebhook(job.notificationWebhook, payload);
        return { channel: 'webhook' };
      } catch (error) {
        return { channel: 'webhook', error: error.message };
      }
    })());
  }

  return Promise.all(deliveries);
}

module.exports = { isValidWebhookUrl, sendFailureNotifications };
