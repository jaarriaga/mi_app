// Child-process fixture: synthetic transport only, never a provider network request.
import { openCatalogStore } from '../src/repositories/gestopago_catalog.js';
import { createCatalogUpdater } from '../src/services/gestopago_catalog_updater.js';
import { readFileSync } from 'node:fs';
const [filename, clock] = process.argv.slice(2);
const store = openCatalogStore({ filename, legacyFile: null, now: () => Number(clock) });
process.send({ ready: true });
process.once('message', async () => {
  let calls = 0;
  const updater = createCatalogUpdater({ store, enabled: true, now: () => Number(clock), logger() {}, client: {
    async getCatalog({ beforeRequest, onResponse }) {
      await beforeRequest(); calls++;
      const xml = readFileSync(new URL('../test/fixtures/gestopago-catalog.xml', import.meta.url), 'utf8');
      onResponse(200, xml); return xml;
    },
  } });
  const result = await updater.runOnce(); store.close();
  process.send({ calls, result }, () => process.disconnect());
});
