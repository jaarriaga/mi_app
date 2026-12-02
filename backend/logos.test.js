import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { once } from 'node:events';
import { createGestopagoClient } from './src/services/gestopago_client.js';
import { createLogoService, logoStore } from './src/services/gestopago_logos.js';
import { validLogo, maxLogoBytes } from './src/services/gestopago_png.js';
import { createCatalogService } from './src/services/gestopago_catalog.js';
import { createApp } from './server.js';
import { hashAccess, createServicesAccess } from './src/services/services_access.js';
const png = readFileSync(new URL('./test/fixtures/service-logo.png', import.meta.url));
const env = {
  GESTOPAGO_DISTRIBUIDOR_ID: 'fixture-id',
  GESTOPAGO_CODIGO_DISPOSITIVO: 'fixture-device',
  GESTOPAGO_PASSWORD: 'fixture-password'
};
const quiet = () => {};
function memory() {
  const images = new Map(),
    retries = new Map();
  return {
    images,
    read: id => images.get(id),
    write: (id, bytes) => images.set(id, {
      bytes,
      fetchedAt: 1000000
    }),
    retryAt: id => retries.get(id) || 0,
    retry: (id, at) => retries.set(id, at)
  };
}
test('PNG válido; rechaza HTML, documentos truncados, tamaño y dimensiones excesivas', () => {
  assert.equal(validLogo(png), true);
  assert.equal(validLogo(Buffer.from('<html>Unauthorized</html>')), false);
  assert.equal(validLogo(png.subarray(0, 30)), false);
  assert.equal(validLogo(Buffer.alloc(maxLogoBytes + 1)), false);
  const huge = Buffer.from(png);
  huge.writeUInt32BE(100000, 16);
  assert.equal(validLogo(huge), false);
  assert.equal(validLogo(Buffer.concat([png, Buffer.from('extra')])), false);
});
test('descarga getServiceLogo por idServicio con Bearer y API key opcional, renueva EXPIRED', async () => {
  let auth = 0,
    logos = 0;
  const client = createGestopagoClient({
    env,
    fetchImpl: async (url, options) => {
      assert.equal(options.headers['X-API-Key'], undefined);
      assert.equal(options.redirect, 'error');
      if (url.endsWith('/authenticate/')) return new Response(JSON.stringify({
        success: true,
        token: `opaque-${++auth}`
      }));
      assert.equal(url, 'https://gestopago.portalventas.net/sistema/images/gestopago/servicios/79.png');
      assert.equal(options.headers.Authorization, `Bearer opaque-${auth}`);
      assert.equal(options.headers.Accept, 'image/png');
      return ++logos === 1 ? new Response('{"success":false,"token":"EXPIRED"}', {
        status: 403
      }) : new Response(png, {
        headers: {
          'Content-Type': 'image/png'
        }
      });
    }
  });
  assert.deepEqual(await client.getLogo(79), png);
  assert.equal(auth, 2);
  assert.equal(logos, 2);
  await assert.rejects(client.getLogo('../79'), error => error.code === 'INVALID_SERVICE_ID');
  let keySent = false;
  const keyed = createGestopagoClient({
    env: {
      ...env,
      GESTOPAGO_API_KEY: 'fixture-key'
    },
    fetchImpl: async (url, options) => {
      assert.equal(options.headers['X-API-Key'], 'fixture-key');
      keySent = true;
      return new Response(url.endsWith('/authenticate/') ? '{"success":true,"token":"opaque"}' : png);
    }
  });
  await keyed.getLogo(79);
  assert.equal(keySent, true);
});
test('logo ausente o respuesta inválida no se envía como imagen', async () => {
  for (const status of [200, 404, 500]) {
    const client = createGestopagoClient({
      env,
      fetchImpl: async url => url.endsWith('/authenticate/') ? new Response('{"success":true,"token":"opaque"}') : new Response('<html>not a logo</html>', {
        status
      })
    });
    await assert.rejects(client.getLogo(79), error => ['GESTOPAGO_INVALID_LOGO', 'GESTOPAGO_LOGO_NOT_FOUND', 'GESTOPAGO_LOGO_FAILED'].includes(error.code));
  }
});
test('un EXPIRED tardío no descarta el token renovado por otra descarga', async () => {
  let auth = 0;
  const client = createGestopagoClient({
    env,
    fetchImpl: async (url, options) => {
      if (url.endsWith('/authenticate/')) return new Response(JSON.stringify({
        success: true,
        token: `opaque-${++auth}`
      }));
      if (options.headers.Authorization === 'Bearer opaque-1') {
        if (url.endsWith('/80.png')) await new Promise(resolve => setTimeout(resolve, 20));
        return new Response('{"success":false,"token":"EXPIRED"}', {
          status: 403
        });
      }
      return new Response(png);
    }
  });
  await Promise.all([client.getLogo(79), client.getLogo(80)]);
  assert.equal(auth, 2);
});
test('descarga única por proveedor, caché reutilizada y máximo de cuatro descargas simultáneas', async () => {
  const store = memory();
  let calls = 0,
    active = 0,
    maximum = 0;
  const client = {
    async getLogo() {
      calls++;
      active++;
      maximum = Math.max(active, maximum);
      await new Promise(resolve => setTimeout(resolve, 10));
      active--;
      return png;
    }
  };
  const service = createLogoService({
    store,
    client,
    now: () => 1000000,
    logger: quiet
  });
  await Promise.all([service.get(79), service.get(79), service.get(79)]);
  assert.equal(calls, 1);
  await createLogoService({
    store,
    client,
    now: () => 1000001,
    logger: quiet
  }).get(79);
  assert.equal(calls, 1);
  await Promise.all([1, 2, 3, 4, 5, 6].map(id => service.get(id)));
  assert.equal(maximum, 4);
});
test('conserva logo viejo ante fallo y persiste la espera para imágenes ausentes', async () => {
  const store = memory();
  store.write(79, png);
  let calls = 0;
  const client = {
    async getLogo() {
      calls++;
      throw Error('fixture-secret');
    }
  };
  const now = () => 1000000 + 8 * 86400000;
  const service = createLogoService({
    store,
    client,
    now,
    logger: quiet
  });
  assert.deepEqual(await service.get(79), png);
  assert.equal(calls, 1);
  assert.deepEqual(await createLogoService({
    store,
    client,
    now,
    logger: quiet
  }).get(79), png);
  await assert.rejects(service.get(88), error => error.code === 'GESTOPAGO_LOGO_FAILED' && !error.message.includes('fixture-secret'));
  await assert.rejects(createLogoService({
    store,
    client,
    now,
    logger: quiet
  }).get(88), error => error.code === 'GESTOPAGO_LOGO_RETRY_LATER');
  assert.equal(calls, 2);
});
test('PNG y espera persisten en disco entre instancias sin otra descarga', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'gestopago-logos-'));
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('gestopago-logos-'));
    rmSync(directory, {
      recursive: true,
      force: true
    });
  });
  let calls = 0;
  await createLogoService({
    store: logoStore({
      directory
    }),
    client: {
      async getLogo() {
        calls++;
        return png;
      }
    },
    logger: quiet
  }).get(79);
  assert.deepEqual(await createLogoService({
    store: logoStore({
      directory
    }),
    client: {
      getLogo() {
        assert.fail('Usar caché de disco');
      }
    },
    logger: quiet
  }).get(79), png);
  assert.equal(calls, 1);
  await assert.rejects(createLogoService({
    store: logoStore({
      directory
    }),
    client: {
      async getLogo() {
        throw Error('unavailable');
      }
    },
    logger: quiet
  }).get(88));
  await assert.rejects(createLogoService({
    store: logoStore({
      directory
    }),
    client: {
      getLogo() {
        assert.fail('Respetar espera persistente');
      }
    },
    logger: quiet
  }).get(88), error => error.code === 'GESTOPAGO_LOGO_RETRY_LATER');
});
test('solo IDs del catálogo; PNG privado y límites separados de catálogo', async t => {
  const access = `sgp_${'a'.repeat(64)}`;
  let logoCalls = 0;
  const app = createApp({
    store: {
      records: {},
      save() {}
    },
    servicesOptions: {
      catalog: {
        hasService: id => id === 79,
        async readCatalog() {
          return {
            total: 0,
            products: []
          };
        }
      },
      logos: {
        async get() {
          logoCalls++;
          return png;
        }
      },
      limit: 2,
      logoLimit: 5,
      authorize: createServicesAccess({
        readRecords: () => [{
          userId: 2,
          role: 'usuario',
          scopes: ['catalog:read'],
          tokenHash: hashAccess(access),
          expiresAt: '2099-01-01'
        }]
      })
    }
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}/services`;
  assert.equal((await fetch(`${base}/logos/79.png`)).status, 401);
  const headers = {
    Authorization: `Bearer ${access}`
  };
  const image = await fetch(`${base}/logos/79.png`, {
    headers
  });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(image.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  assert.equal((await fetch(`${base}/logos/80.png`, {
    headers
  })).status, 404);
  assert.equal((await fetch(`${base}/logos/0.png`, {
    headers
  })).status, 400);
  assert.equal((await fetch(`${base}/catalog`, {
    headers
  })).status, 200);
  assert.equal(logoCalls, 1);
});
test('consultar IDs conocidos no consume consultas diarias al catálogo', async () => {
  const catalog = createCatalogService({
    store: {
      readSnapshot: () => ({
        products: [{
          idServicio: 79
        }]
      })
    },
    client: {
      getCatalog() {
        assert.fail('No actualizar catálogo para leer logo');
      }
    }
  });
  assert.equal(await catalog.hasService(79), true);
  assert.equal(await catalog.hasService(88), false);
});
