import { resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
export function dataPath(name, env = process.env) {
  const root = env.DATA_DIR || fileURLToPath(new URL('../../data/', import.meta.url));
  if (!isAbsolute(root)) throw Error('DATA_DIR_MUST_BE_ABSOLUTE');
  return resolve(root, name);
}
