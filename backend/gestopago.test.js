import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { parseCatalog, maxXmlBytes } from './src/services/gestopago_xml.js';
import { createGestopagoClient } from './src/services/gestopago_client.js';
import { createCatalogService } from './src/services/gestopago_catalog.js';
import { createServicesAccess, hashAccess } from './src/services/services_access.js';
import { createApp } from './server.js';
const sample = readFileSync(new URL('./test/fixtures/gestopago-catalog.xml', import.meta.url), 'utf8');
const envelope = products => `<RESPONSE><MENSAJE><CODIGO>01</CODIGO></MENSAJE><PRODUCTOS>${products}</PRODUCTOS></RESPONSE>`;
const product = (id, attrs = '') => `<producto idProducto="${id}" idServicio="115" servicio="AT&amp;T" producto="Recarga $100" idCatTipoServicio="3" tipoFront="1" precio="100.0" ${attrs}><legend>Información &amp; ayuda</legend></producto>`;
const env = {
  GESTOPAGO_DISTRIBUIDOR_ID: 'fixture-id',
  GESTOPAGO_CODIGO_DISPOSITIVO: 'fixture-device',
  GESTOPAGO_PASSWORD: 'fixture-password'
};
const response = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  status
});
const memory = () => ({
  state: {
    attempts: []
  },
  save() {}
});
const quiet = () => {};
test('interpreta la muestra pública completa, CDATA, atributos, booleanos y comisión', () => {
  const result = parseCatalog(sample);
  assert.equal(result.total, 4);
  assert.equal(result.complete, true);
  assert.deepEqual(result.products.map(p => p.idProducto), [185, 656, 200, 5265]);
  assert.equal(result.products[0].tipoFront, 2);
  assert.equal(result.products[0].precio, 10);
  assert.equal(result.products[0].hasDigitoVerificador, false);
  assert.match(result.products[2].legend, /amazon/);
  const chars = parseCatalog(envelope(product(299)));
  assert.equal(chars.products[0].servicio, 'AT&T');
  assert.equal(chars.products[0].legend, 'Información & ayuda');
});
test('rechaza DTD, entidades externas, XML truncado, sobre inesperado y tamaño excesivo', () => {
  for (const xml of ['<!DOCTYPE x [<!ENTITY e SYSTEM "file:///secret">]>' + envelope(product(1)), sample.slice(0, -25), '<html>Error</html>', ' '.repeat(maxXmlBytes + 1)]) {
    assert.throws(() => parseCatalog(xml), error => error.code === 'INVALID_CATALOG');
  }
});
test('deduplica y marca incompleto cuando encuentra filas inválidas o IDs conflictivos', () => {
  assert.equal(parseCatalog(envelope(product(1) + product(1))).total, 1);
  assert.equal(parseCatalog(envelope(product(1) + product(1))).complete, true);
  const invalid = parseCatalog(envelope(product(1) + product('bad')));
  assert.equal(invalid.invalidCount, 1);
  assert.equal(invalid.complete, false);
  const conflict = parseCatalog(envelope(product(1) + product(1).replace('100.0', '101.0')));
  assert.equal(conflict.conflictCount, 1);
  assert.equal(conflict.complete, false);
  assert.equal(parseCatalog(envelope('')).complete, false);
});
test('normaliza opcionales ausentes y rechaza booleanos o importes inválidos', () => {
  const optional = parseCatalog(envelope(product(1).replace('<legend>Información &amp; ayuda</legend>', '<legend/>'))).products[0];
  assert.equal(optional.legend, '');
  assert.equal(optional.showAyuda, null);
  assert.throws(() => parseCatalog(envelope(product(1, 'showAyuda="yes"'))));
  assert.throws(() => parseCatalog(envelope(product(1).replace('100.0', '-1'))));
});
test('autenticación form-urlencoded, API key opcional y token opaco reutilizado', async () => {
  let authCalls = 0,
    calls = 0;
  const client = createGestopagoClient({
    env: {
      ...env,
      GESTOPAGO_API_KEY: 'fixture-api-key'
    },
    fetchImpl: async (url, options) => {
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers['X-API-Key'], 'fixture-api-key');
      if (url.endsWith('/authenticate/')) {
        authCalls++;
        assert.equal(options.method, 'POST');
        assert.equal(new URL(url).search, '');
        assert.equal(options.body.get('idDistribuidor'), env.GESTOPAGO_DISTRIBUIDOR_ID);
        assert.equal(options.body.get('password'), env.GESTOPAGO_PASSWORD);
        return response({
          success: true,
          token: 'opaque+/='
        });
      }
      calls++;
      assert.equal(options.headers.Authorization, 'Bearer opaque+/=');
      return response(sample);
    }
  });
  await client.getCatalog({
    beforeRequest() {}
  });
  await client.getCatalog({
    beforeRequest() {}
  });
  assert.equal(authCalls, 1);
  assert.equal(calls, 2);
});
test('403 EXPIRED never renews or retries catalog', async () => {
  let authCalls = 0,
    catalogCalls = 0,
    quota = 0;
  const client = createGestopagoClient({
    env,
    fetchImpl: async (url, options) => {
      assert.equal(options.headers['X-API-Key'], undefined);
      if (url.endsWith('/authenticate/')) {
        authCalls++;
        return response({
          success: true,
          token: `opaque-${authCalls}`
        });
      }
      return ++catalogCalls === 1 ? response({
        success: false,
        token: 'EXPIRED'
      }, 403) : response(sample);
    }
  });
  await assert.rejects(client.getCatalog({
    beforeRequest() {
      quota++;
    }
  }), e => e.code === 'GESTOPAGO_TOKEN_EXPIRED');
  assert.equal(authCalls, 1);
  assert.equal(catalogCalls, 1);
  assert.equal(quota, 1);
});
test('403 no relacionado con expiración no repite auth; errores de red no filtran secretos', async () => {
  let auth = 0;
  const client = createGestopagoClient({
    env,
    fetchImpl: async url => {
      if (url.endsWith('/authenticate/')) {
        auth++;
        return response({
          success: true,
          token: 'opaque'
        });
      }
      return response({
        success: false,
        token: 'INVALID'
      }, 403);
    }
  });
  await assert.rejects(client.getCatalog({
    beforeRequest() {}
  }), error => error.code === 'GESTOPAGO_FORBIDDEN');
  assert.equal(auth, 1);
  const broken = createGestopagoClient({
    env,
    fetchImpl: async () => {
      throw Error('fixture-password');
    }
  });
  await assert.rejects(broken.getCatalog({
    beforeRequest() {}
  }), error => error.code === 'GESTOPAGO_CONNECTION_FAILED' && !error.message.includes(env.GESTOPAGO_PASSWORD));
  await assert.rejects(createGestopagoClient({
    env: {}
  }).getCatalog({
    beforeRequest() {}
  }), error => error.code === 'GESTOPAGO_NOT_CONFIGURED');
});
test('local reads preserve original dates and completeness without a provider', async () => {
  const fetchedAtMs = 1000000,
    now = fetchedAtMs + 30 * 86400000;
  const snapshot = {
    ...parseCatalog(sample),
    fetchedAtMs,
    fetchedAt: new Date(fetchedAtMs).toISOString(),
    stale: false
  };
  const original = JSON.stringify(snapshot);
  const catalog = createCatalogService({
    now: () => now,
    store: {
      readSnapshot: () => snapshot,
      status: () => ({
        nextAllowedAt: 0,
        lastAttempt: null
      })
    }
  });
  assert.equal((await catalog.getCachedCatalog()).complete, true);
  const result = await catalog.getCatalog();
  assert.equal(result.stale, true);
  assert.equal(result.complete, false);
  assert.equal(result.products.length, 4);
  assert.equal(result.source, 'backend-cache');
  assert.equal(JSON.stringify(snapshot), original);
});
test('missing or damaged local storage fails without network', async () => {
  const missing = createCatalogService({
    store: {
      readSnapshot: () => null
    }
  });
  assert.equal(await missing.getCachedCatalog(), null);
  await assert.rejects(missing.getCatalog(), e => e.code === 'CATALOG_NOT_AVAILABLE');
  const broken = createCatalogService({
    store: {
      readSnapshot() {
        throw Error('private');
      }
    }
  });
  await assert.rejects(broken.getCatalog(), e => e.code === 'GESTOPAGO_STORAGE_FAILED');
});
const access = `sgp_${'a'.repeat(64)}`;
const record = () => ({
  userId: 2,
  role: 'usuario',
  scopes: ['catalog:read'],
  tokenHash: hashAccess(access),
  expiresAt: '2099-01-01T00:00:00Z'
});
test('autorización rechaza anónimos, acceso revocado, expirado y sin permiso', () => {
  let records = [record()];
  const authorize = createServicesAccess({
    readRecords: () => records
  });
  assert.equal(authorize(access).userId, 2);
  assert.throws(() => authorize(''), error => error.status === 401);
  records = [{
    ...record(),
    revoked: true
  }];
  assert.throws(() => authorize(access), error => error.status === 401);
  records = [{
    ...record(),
    expiresAt: '2000-01-01'
  }];
  assert.throws(() => authorize(access), error => error.status === 401);
  records = [{
    ...record(),
    scopes: []
  }];
  assert.throws(() => authorize(access), error => error.status === 403);
});
test('endpoint privado JSON, límite por usuario y ningún endpoint de transacción', async t => {
  const app = createApp({
    store: {
      records: {},
      save() {}
    },
    servicesOptions: {
      authorize: createServicesAccess({
        readRecords: () => [record()]
      }),
      limit: 4,
      catalog: {
        async readCatalog() {
          return {
            ...parseCatalog(sample),
            stale: false,
            fetchedAt: new Date().toISOString(),
            syncAfter: new Date().toISOString()
          };
        }
      }
    }
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}/services`;
  assert.equal((await fetch(`${base}/catalog`)).status, 401);
  const headers = {
    Authorization: `Bearer ${access}`
  };
  const catalog = await fetch(`${base}/catalog`, {
    headers
  });
  assert.equal(catalog.status, 200);
  assert.equal(catalog.headers.get('cache-control'), 'private, no-store');
  const json = await catalog.json();
  assert.equal(json.total, 4);
  assert.equal(json.token, undefined);
  assert.equal((await fetch(`${base}/sendTx`, {
    method: 'POST',
    headers
  })).status, 404);
  await fetch(`${base}/session`, {
    headers
  });
  assert.equal((await fetch(`${base}/catalog`, {
    headers
  })).status, 429);
});
