import { readFileSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { GestopagoError } from './gestopago_error.js';
import { dataPath } from './data_path.js';

const queues = new Map();
export const tokenLifetime = 24 * 60 * 60 * 1000;
const storageError = () => new GestopagoError(503, 'GESTOPAGO_TOKEN_STORAGE_FAILED');
export function validGestopagoToken(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 16000 && !/[\r\n\x00]/.test(value);
}

// Preserve unrelated assignments, comments, BOM, multiline secrets and line endings.
// Quoting must round-trip through the same dotenv parser used by the application.
export function updateTokenEnvironment(source, values) {
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const quoted = Object.fromEntries(Object.entries(values).map(([key, value]) => {
    if (typeof value !== 'string' || /[\r\n\x00]/.test(value)) throw storageError();
    const candidate = ["'", '"', '`'].map(q => `${q}${value}${q}`)
      .find(v => dotenv.parse(`${key}=${v}`)[key] === value);
    if (candidate === undefined) throw storageError();
    return [key, candidate];
  }));
  const seen = new Set();
  const assignments = /^[ \t]*(?:export[ \t]+)?([\w.-]+)(?:[ \t]*=[ \t]*|:[ \t]+)('(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`|[^#\r\n]*)[ \t]*(?:#[^\r\n]*)?\r?$/gm;
  let result = source.slice(bom.length).replace(assignments, (match, key) => {
    if (!Object.hasOwn(quoted, key)) return match;
    const ending = match.endsWith('\r') ? '\r' : '';
    if (seen.has(key)) return ending;
    seen.add(key);
    return `${key}=${quoted[key]}${ending}`;
  });
  for (const [key, value] of Object.entries(quoted)) {
    if (seen.has(key)) continue;
    if (result && !result.endsWith('\n')) result += newline;
    result += `${key}=${value}${newline}`;
  }
  result = bom + result;
  const before = dotenv.parse(source), after = dotenv.parse(result);
  for (const [key, value] of Object.entries(before)) {
    if (!Object.hasOwn(values, key) && after[key] !== value) throw storageError();
  }
  for (const [key, value] of Object.entries(values)) if (after[key] !== value) throw storageError();
  return result;
}

export function createGestopagoTokenStore({
  file = process.env.GESTOPAGO_TOKEN_ENV_FILE || (process.env.NODE_ENV==='production'?dataPath('gestopago-tokens.env'):fileURLToPath(new URL('../../.env', import.meta.url))), prefix = 'GESTOPAGO',
} = {}) {
  if (!['GESTOPAGO', 'GESTOPAGO_DEMO'].includes(prefix)) throw storageError();
  const filename = resolve(file), key = `${prefix}_TOKEN`;
  function read() {
    try { return readFileSync(filename, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return ''; throw storageError(); }
  }
  function update(values) {
    const temporary = `${filename}.${randomUUID()}.tmp`;
    let fd;
    try {
      const contents = updateTokenEnvironment(read(), values);
      fd = openSync(temporary, 'wx', 0o600);
      writeFileSync(fd, contents, 'utf8'); fsyncSync(fd); closeSync(fd); fd = undefined;
      renameSync(temporary, filename);
    } catch { throw storageError(); }
    finally {
      if (fd !== undefined) { try { closeSync(fd); } catch {} }
      try { rmSync(temporary, { force: true }); } catch {}
    }
  }
  function load() {
    try {
      const env = dotenv.parse(read());
      return { token: env[key], obtainedAt: Date.parse(env[`${key}_OBTAINED_AT`]),
        expiresAt: Date.parse(env[`${key}_EXPIRES_AT`]), profile: env[`${key}_PROFILE`],
        rejected: env[`${key}_REJECTED`] === 'true' };
    } catch { throw storageError(); }
  }
  return {
    load,
    save(record) {
      if (!validGestopagoToken(record.token) || !Number.isSafeInteger(record.obtainedAt) || record.obtainedAt < 0 ||
          record.expiresAt !== record.obtainedAt + tokenLifetime || !/^[a-f0-9]{64}$/.test(record.profile)) throw storageError();
      update({ [key]: record.token, [`${key}_OBTAINED_AT`]: new Date(record.obtainedAt).toISOString(),
        [`${key}_EXPIRES_AT`]: new Date(record.expiresAt).toISOString(),
        [`${key}_PROFILE`]: record.profile, [`${key}_REJECTED`]: 'false' });
    },
    reject(token, profile) {
      const current = load();
      if (current.token === token && current.profile === profile) update({ [`${key}_REJECTED`]: 'true' });
    },
    // One backend instance: serialize clients/profiles sharing the same .env file,
    // rereading it under this lock before authenticating or persisting any token.
    async runExclusive(fn) {
      const task = (queues.get(filename) || Promise.resolve()).catch(() => {}).then(fn);
      queues.set(filename, task);
      try { return await task; }
      finally { if (queues.get(filename) === task) queues.delete(filename); }
    },
  };
}
