import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { accessFile, hashAccess } from '../src/services/services_access.js';

const [action, rawId] = process.argv.slice(2);
const userId = Number(rawId);
if (!['grant', 'revoke'].includes(action) || !Number.isSafeInteger(userId) || userId < 1) {
  console.error('Uso: npm run services:access -- grant|revoke ID_USUARIO'); process.exit(1);
}
mkdirSync(dirname(accessFile), { recursive: true, mode: 0o700 });
const records = existsSync(accessFile) ? JSON.parse(readFileSync(accessFile, 'utf8')) : [];
for (const record of records) if (record.userId === userId) record.revoked = true;
let token;
if (action === 'grant') {
  token = `sgp_${randomBytes(32).toString('hex')}`;
  records.push({ userId, role: 'usuario', scopes: ['catalog:read'], tokenHash: hashAccess(token),
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), revoked: false });
}
writeFileSync(`${accessFile}.tmp`, JSON.stringify(records), { mode: 0o600 });
renameSync(`${accessFile}.tmp`, accessFile);
if (token) {
  console.log('Acceso personal de Servicios (válido 30 días). Entrega al usuario de forma privada; no lo subas a Git:');
  console.log(token);
} else console.log('Accesos de Servicios del usuario revocados.');
