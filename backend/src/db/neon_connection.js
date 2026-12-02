import pg from 'pg';

export class NeonConnectionError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const invalid = () => { throw new NeonConnectionError('NEON_DATABASE_URL_INVALID'); };

// Parse into explicit fields: pg connection-string SSL options must never replace
// certificate verification. No credential or connection URL is logged.
export function neonConnectionConfig(env = process.env) {
  if (!env.DATABASE_URL) throw new NeonConnectionError('NEON_DATABASE_URL_MISSING');
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { invalid(); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !/^[a-z0-9][a-z0-9.-]*\.neon\.tech$/i.test(url.hostname) ||
      !url.username || !url.password || !/^\/[^/]+$/.test(url.pathname) ||
      url.hash || url.port && url.port !== '5432') invalid();
  for (const key of url.searchParams.keys()) {
    if (!['sslmode', 'channel_binding'].includes(key) || url.searchParams.getAll(key).length !== 1) invalid();
  }
  if (url.searchParams.has('sslmode') &&
      !['require', 'verify-full'].includes(url.searchParams.get('sslmode'))) invalid();
  if (url.searchParams.has('channel_binding') &&
      !['require', 'prefer'].includes(url.searchParams.get('channel_binding'))) invalid();
  let user, password, database;
  try {
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
    database = decodeURIComponent(url.pathname.slice(1));
  } catch { invalid(); }
  return {
    host: url.hostname, port: 5432, user, password, database,
    ssl: { rejectUnauthorized: true, servername: url.hostname },
    enableChannelBinding: true,
    max: 2, connectionTimeoutMillis: 15000, idleTimeoutMillis: 1000,
    statement_timeout: 10000, application_name: 'mi_app_neon_check',
  };
}

export function createNeonPool(env = process.env, Pool = pg.Pool) {
  return new Pool(neonConnectionConfig(env));
}

// The checker never creates schema, writes application data or starts the app.
export async function checkNeonConnection(pool) {
  const client = await pool.connect();
  let began = false;
  try {
    await client.query('BEGIN READ ONLY');
    began = true;
    const result = await client.query('SELECT 1 AS ok');
    if (result.rows?.[0]?.ok !== 1) throw new NeonConnectionError('NEON_CHECK_INVALID_RESPONSE');
    await client.query('COMMIT');
    began = false;
    return { ok: true, provider: 'neon', readOnly: true };
  } catch (error) {
    if (began) { try { await client.query('ROLLBACK'); } catch {} }
    throw error;
  } finally {
    client.release();
  }
}

export function publicNeonError(error) {
  if (error instanceof NeonConnectionError) return error.code;
  return ({
    '28P01': 'NEON_AUTHENTICATION_FAILED',
    '3D000': 'NEON_DATABASE_NOT_FOUND',
    ENOTFOUND: 'NEON_HOST_NOT_FOUND',
    ETIMEDOUT: 'NEON_CONNECTION_TIMEOUT',
    ECONNREFUSED: 'NEON_CONNECTION_REFUSED',
    CERT_HAS_EXPIRED: 'NEON_TLS_FAILED',
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'NEON_TLS_FAILED',
    SELF_SIGNED_CERT_IN_CHAIN: 'NEON_TLS_FAILED',
  })[error?.code] || 'NEON_CONNECTION_FAILED';
}
