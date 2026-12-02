import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createNeonPool, checkNeonConnection, publicNeonError } from '../src/db/neon_connection.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
let pool;
try {
  pool = createNeonPool();
  console.log(JSON.stringify(await checkNeonConnection(pool)));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: publicNeonError(error) }));
  process.exitCode = 1;
} finally {
  if (pool) { try { await pool.end(); } catch { process.exitCode = 1; } }
}
