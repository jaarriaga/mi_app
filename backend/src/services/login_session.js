import { randomBytes, randomInt, createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GestopagoError } from './gestopago_error.js';
import { createLoginMailer } from './login_mail.js';
import { dataPath } from './data_path.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const minute = 60000;
export function loginSessionStore() {
  const directory = dataPath('.');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = `${directory}/login-sessions.json`;
  let records;
  try {
    records = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    if (!Array.isArray(records)) throw Error('Invalid sessions');
  } catch { records = null; }
  return { records, save() {
    writeFileSync(`${file}.tmp`, JSON.stringify(records), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  } };
}

export function createLoginSessions({ store = loginSessionStore(), sendCode = createLoginMailer(), now = Date.now } = {}) {
  const challenges = new Map(), limits = new Map();
  function ready() { if (!store.records) throw new GestopagoError(503, 'LOGIN_STORAGE_FAILED'); }
  function prune() {
    for (const [id, item] of challenges) if (item.expiresAt <= now()) challenges.delete(id);
    for (const [key, item] of limits) if (item.until <= now()) limits.delete(key);
    if (store.records) {
      for (let i = store.records.length - 1; i >= 0; i--) {
        if (!Number.isFinite(store.records[i].expiresAt) || store.records[i].expiresAt <= now()) store.records.splice(i, 1);
      }
    }
  }
  function limit(key, maximum, duration) {
    const current = limits.get(key);
    if (current && current.until > now()) {
      if (current.count >= maximum) throw new GestopagoError(429, 'LOGIN_RATE_LIMIT');
      current.count++;
    } else {
      if (limits.size >= 10000) throw new GestopagoError(429, 'LOGIN_RATE_LIMIT');
      limits.set(key, { count: 1, until: now() + duration });
    }
  }
  return {
    async start({ email, userId }, ip, appAccount = null) {
      ready(); prune();
      if (typeof email !== 'string' || email.length > 254 || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email) ||
          !Number.isSafeInteger(userId) || userId < 1) throw new GestopagoError(400, 'LOGIN_INVALID_REQUEST');
      email = email.toLowerCase();
      const subject = digest(email);
      limit(`ip:${ip}`, 10, 10 * minute);
      limit(`cooldown:${subject}`, 1, minute);
      limit(`mail:${subject}`, 3, 10 * minute);
      if (challenges.size >= 1000) throw new GestopagoError(429, 'LOGIN_RATE_LIMIT');
      const challengeId = randomBytes(32).toString('hex');
      const code = randomInt(1000000).toString().padStart(6, '0');
      const identity = appAccount?.accountSubject || subject;
      const item = { userId, email, subject:identity, codeHash: digest(`${challengeId}:${code}`), attempts: 0,
        expiresAt: now() + 5 * minute, sending: true, appAccount };
      // Invalidar el desafío anterior de ese correo, también durante envíos simultáneos.
      for (const [id, previous] of challenges) if (previous.subject === identity) challenges.delete(id);
      challenges.set(challengeId, item);
      try { await sendCode(email, code); }
      catch (error) {
        challenges.delete(challengeId);
        throw error instanceof GestopagoError ? error : new GestopagoError(502, 'LOGIN_MAIL_FAILED');
      }
      item.sending = false;
      return { challengeId, expiresAt: new Date(item.expiresAt).toISOString() };
    },
    verify({ challengeId, code }, ip) {
      ready(); prune(); limit(`verify:${ip}`, 30, minute);
      if (typeof challengeId !== 'string' || !/^[a-f0-9]{64}$/.test(challengeId) ||
          typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new GestopagoError(400, 'LOGIN_INVALID_CODE');
      const item = challenges.get(challengeId);
      if (!item || item.sending) throw new GestopagoError(401, 'LOGIN_INVALID_CODE');
      if (!timingSafeEqual(Buffer.from(item.codeHash, 'hex'), Buffer.from(digest(`${challengeId}:${code}`), 'hex'))) {
        if (++item.attempts >= 5) challenges.delete(challengeId);
        throw new GestopagoError(401, 'LOGIN_INVALID_CODE');
      }
      challenges.delete(challengeId);
      if (store.records.length >= 10000) throw new GestopagoError(503, 'LOGIN_STORAGE_FAILED');
      const token = `sga_${randomBytes(32).toString('hex')}`;
      const expiresAt = now() + 12 * 60 * minute;
      // El correo verificado es la identidad; el ID SQLite solo vincula esta instalación.
      // El servidor nunca otorga permisos de administrador a partir de un rol del cliente.
      store.records.push({ tokenHash: digest(token), userId: item.userId, subject: item.subject,
        role: 'usuario', scopes: ['catalog:read', 'digital:purchase', ...(item.appAccount ? ['app:access'] : [])],
        ...(item.appAccount ? item.appAccount : {}), authenticatedAt:now(), expiresAt });
      store.save();
      return { token, userId: item.userId, email: item.email, scope: 'catalog:read', expiresAt: new Date(expiresAt).toISOString() };
    },
    authorize(token) {
      ready();
      if (typeof token !== 'string' || !/^sga_[a-f0-9]{64}$/.test(token)) throw new GestopagoError(401, 'SERVICES_UNAUTHORIZED');
      const hash = Buffer.from(digest(token), 'hex');
      const item = store.records.find(record => /^[a-f0-9]{64}$/.test(record.tokenHash || '') &&
        timingSafeEqual(hash, Buffer.from(record.tokenHash, 'hex')));
      if (!item || item.expiresAt <= now() || !Number.isFinite(item.expiresAt) ||
          !item.scopes?.includes('catalog:read')) throw new GestopagoError(401, 'SERVICES_UNAUTHORIZED');
      return { userId: item.userId, subject: item.subject, role: 'usuario',
        ...(item.accountId?{accountId:item.accountId,authVersion:item.authVersion,authenticatedAt:item.authenticatedAt}:{}) };
    },
    revoke(token) {
      this.authorize(token);
      const index = store.records.findIndex(item => item.tokenHash === digest(token));
      store.records.splice(index, 1); store.save();
    },
    authorizeDigital(token) {
      const user = this.authorize(token);
      const item = store.records.find(record => record.tokenHash === digest(token));
      if (!item.scopes?.includes('digital:purchase')) throw new GestopagoError(403, 'DIGITAL_LOGIN_REQUIRED');
      return user;
    },
    authorizeApp(token) {
      const user = this.authorizeDigital(token);
      const item = store.records.find(record => record.tokenHash === digest(token));
      if (!item.scopes.includes('app:access') || !Number.isSafeInteger(item.accountId) || !Number.isSafeInteger(item.authVersion)) {
        throw new GestopagoError(403, 'APP_PASSWORD_LOGIN_REQUIRED');
      }
      return { ...user, accountId: item.accountId, authVersion: item.authVersion };
    },
  };
}
