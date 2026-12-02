import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GestopagoError } from './gestopago_error.js';

export const accessFile = fileURLToPath(new URL('../../data/services-access.json', import.meta.url));
export function hashAccess(token) { return createHash('sha256').update(token).digest('hex'); }
export function createServicesAccess({ readRecords = () => {
  if (!existsSync(accessFile)) return [];
  return JSON.parse(readFileSync(accessFile, 'utf8'));
}, now = Date.now } = {}) {
  return token => {
    if (typeof token !== 'string' || !/^sgp_[a-f0-9]{64}$/.test(token)) throw new GestopagoError(401, 'SERVICES_UNAUTHORIZED');
    const digest = Buffer.from(hashAccess(token), 'hex');
    let record;
    for (const item of readRecords()) {
      if (!/^[a-f0-9]{64}$/.test(item.tokenHash || '')) continue;
      if (timingSafeEqual(digest, Buffer.from(item.tokenHash, 'hex'))) record = item;
    }
    if (!record || record.revoked || !Number.isFinite(Date.parse(record.expiresAt)) || Date.parse(record.expiresAt) <= now()) {
      throw new GestopagoError(401, 'SERVICES_UNAUTHORIZED');
    }
    if (!Number.isSafeInteger(record.userId) || record.userId < 1 ||
        !['usuario', 'administrador'].includes(record.role) || !record.scopes?.includes('catalog:read')) {
      throw new GestopagoError(403, 'SERVICES_FORBIDDEN');
    }
    return { userId: record.userId, role: record.role };
  };
}
