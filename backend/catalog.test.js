import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fork, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openCatalogStore, catalogDay, catalogAttemptWindow } from './src/repositories/gestopago_catalog.js';
import { createCatalogService } from './src/services/gestopago_catalog.js';
import { createCatalogUpdater, createCatalogScheduler } from './src/services/gestopago_catalog_updater.js';
import { createGestopagoClient } from './src/services/gestopago_client.js';
import { parseCatalog } from './src/services/gestopago_xml.js';
import { createApp } from './server.js';
const sample = readFileSync(new URL('./test/fixtures/gestopago-catalog.xml', import.meta.url), 'utf8');
const baseTime = Date.parse('2026-11-07T18:00:00Z');
const snapshot = time => ({
  ...parseCatalog(sample),
  fetchedAt: new Date(time).toISOString(),
  fetchedAtMs: time,
  stale: false
});
const quiet = () => {};
function fixture(t, legacy = {
  attempts: []
}) {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-audit-')),
    filename = join(dir, 'catalog.sqlite'),
    legacyFile = join(dir, 'catalog.json');
  writeFileSync(legacyFile, JSON.stringify(legacy));
  const original = readFileSync(legacyFile, 'utf8');
  let clock = baseTime;
  const stores = [],
    now = () => clock;
  const open = () => {
    const store = openCatalogStore({
      filename,
      legacyFile,
      now
    });
    stores.push(store);
    return store;
  };
  t.after(() => {
    for (const store of stores) try {
      store.close();
    } catch {}
    for (const name of readdirSync(dir)) rmSync(join(dir, name), {
      force: true
    });
    rmdirSync(dir);
  });
  return {
    filename,
    legacyFile,
    original,
    open,
    now,
    advance: ms => clock += ms,
    set: time => clock = time
  };
}
function updater(store, now, {
  xml = sample,
  error,
  enabled = true,
  client
} = {}) {
  let calls = 0;
  const update = createCatalogUpdater({
    store,
    now,
    enabled,
    logger: quiet,
    client: client || {
      async getCatalog({
        beforeRequest,
        onResponse
      }) {
        await beforeRequest();
        calls++;
        if (error) throw error;
        onResponse(200, xml);
        return xml;
      }
    }
  });
  return {
    update,
    get calls() {
      return calls;
    }
  };
}
test('imports every legacy field, products, quota and dates exactly once; source is unchanged', t => {
  const legacy = {
    snapshot: snapshot(baseTime - 3 * catalogDay),
    attempts: [baseTime - 1000, baseTime - 2000],
    retryAt: baseTime + 1000
  };
  const f = fixture(t, legacy),
    a = f.open();
  assert.deepEqual(a.readSnapshot(), legacy.snapshot);
  assert.deepEqual(a.attempts().map(a => a.reserved_at).sort(), legacy.attempts.sort());
  assert.ok(a.status().nextAllowedAt >= baseTime - 1000 + catalogDay);
  assert.deepEqual(a.integrity(), {
    ok: true,
    foreignKeyIssues: 0
  });
  a.close();
  const b = f.open();
  assert.equal(b.attempts().length, 2);
  assert.deepEqual(b.readSnapshot(), legacy.snapshot);
  assert.equal(readFileSync(f.legacyFile, 'utf8'), f.original);
});
test('rejects damaged legacy data without discarding it or marking import complete', t => {
  const f = fixture(t);
  writeFileSync(f.legacyFile, '{bad');
  assert.throws(f.open, e => e.code === 'GESTOPAGO_STORAGE_FAILED');
  assert.equal(readFileSync(f.legacyFile, 'utf8'), '{bad');
  writeFileSync(f.legacyFile, f.original);
  assert.deepEqual(f.open().integrity(), {
    ok: true,
    foreignKeyIssues: 0
  });
});
test('refuses an unrelated database without changing its schema or data', t => {
  const f = fixture(t),
    db = new DatabaseSync(f.filename);
  db.exec('CREATE TABLE keep_me(value TEXT); INSERT INTO keep_me VALUES(\'unchanged\'); PRAGMA user_version=2;');
  db.close();
  assert.throws(f.open, e => e.code === 'GESTOPAGO_STORAGE_FAILED');
  const read = new DatabaseSync(f.filename, {
    readOnly: true
  });
  assert.equal(read.prepare('SELECT value FROM keep_me').get().value, 'unchanged');
  assert.equal(read.prepare('PRAGMA user_version').get().user_version, 2);
  read.close();
});
test('imports 901 complete product records and metadata without changing the source or duplicating on restart', t => {
  const original = snapshot(baseTime - catalogDay);
  original.products = Array.from({
    length: 901
  }, (_, i) => ({
    ...original.products[i % 4],
    idProducto: i + 1
  }));
  original.total = original.receivedCount = 901;
  const f = fixture(t, {
    snapshot: original,
    attempts: [baseTime - 1000],
    retryAt: baseTime + 1000
  });
  const store = f.open();
  assert.deepEqual(store.readSnapshot(), original);
  store.close();
  const restarted = f.open();
  assert.equal(restarted.readSnapshot().products.length, 901);
  assert.deepEqual(restarted.readSnapshot(), original);
  assert.equal(restarted.attempts().length, 1);
  assert.equal(readFileSync(f.legacyFile, 'utf8'), f.original);
  assert.deepEqual(restarted.integrity(), {
    ok: true,
    foreignKeyIssues: 0
  });
});
test('failed import rolls back every snapshot and attempt, then succeeds after source is corrected', t => {
  const f = fixture(t, {
    snapshot: snapshot(baseTime),
    attempts: [baseTime],
    retryAt: 'bad'
  });
  assert.throws(f.open, e => e.code === 'GESTOPAGO_STORAGE_FAILED');
  writeFileSync(f.legacyFile, JSON.stringify({
    snapshot: snapshot(baseTime),
    attempts: [baseTime],
    retryAt: 0
  }));
  const store = f.open();
  assert.equal(store.attempts().length, 1);
  assert.equal(store.readSnapshot().products.length, 4);
  assert.deepEqual(store.integrity(), {
    ok: true,
    foreignKeyIssues: 0
  });
});
test('client requires an updater reservation before authenticating or requesting the catalog', async () => {
  const client = createGestopagoClient({
    env: {},
    tokenStore: null,
    fetchImpl() {
      assert.fail('No network');
    }
  });
  await assert.rejects(client.getCatalog(), e => e.code === 'CATALOG_RESERVATION_REQUIRED');
});
test('local reads and simultaneous requests never reserve or call a provider, even with stale cache', async t => {
  const f = fixture(t, {
      snapshot: snapshot(baseTime - 5 * catalogDay),
      attempts: []
    }),
    store = f.open();
  const read = createCatalogService({
    store,
    now: f.now
  });
  const results = await Promise.all(Array.from({
    length: 50
  }, () => read.getCatalog()));
  assert.ok(results.every(r => r.stale && !r.complete && r.source === 'backend-cache' && r.total === 4));
  assert.equal((await read.getCachedCatalog()).complete, true);
  assert.equal(store.attempts().length, 0);
  assert.equal(readFileSync(f.legacyFile, 'utf8'), f.original);
});
test('many users and app restarts read local catalog without upstream calls or attempts', async t => {
  const f = fixture(t, {
    snapshot: snapshot(baseTime - 2 * catalogDay),
    attempts: []
  });
  for (let restart = 0; restart < 2; restart++) {
    const store = f.open(),
      catalog = createCatalogService({
        store,
        now: f.now
      });
    const app = createApp({
      store: {
        records: {},
        save() {}
      },
      servicesOptions: {
        catalog,
        limit: 1000,
        authorize: token => ({
          subject: token,
          userId: Number(token)
        })
      }
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const responses = await Promise.all(Array.from({
        length: 40
      }, (_, i) => fetch(`http://127.0.0.1:${server.address().port}/services/catalog`, {
        headers: {
          Authorization: `Bearer ${i + 1}`
        }
      })));
      assert.ok(responses.every(r => r.status === 200));
      for (const res of responses) assert.equal((await res.json()).total, 4);
      assert.equal(store.attempts().length, 0);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      catalog.close();
    }
  }
});
test('one reservation shared between connections; restart and failure cannot retry within 24 hours', async t => {
  const f = fixture(t),
    a = f.open(),
    b = f.open();
  const first = updater(a, f.now, {
      error: Error('secret fixture details')
    }),
    second = updater(b, f.now);
  const results = await Promise.all([first.update.runOnce(), second.update.runOnce(), first.update.runOnce()]);
  assert.equal(first.calls + second.calls, 1);
  assert.ok(results.some(r => r.state === 'FAILED'));
  const original = a.attempts()[0];
  f.advance(catalogDay - 1);
  assert.equal((await updater(f.open(), f.now).update.runOnce()).state, 'NOT_DUE');
  f.advance(1);
  assert.equal((await updater(f.open(), f.now).update.runOnce()).state, 'SUCCEEDED');
  assert.equal(a.attempts().length, 2);
  assert.equal(original.error_code, 'CATALOG_UPDATE_FAILED');
  assert.equal(JSON.stringify(a.attempts()).includes('secret'), false);
});
test('separate OS processes racing for the same SQLite file send only one mock request', async t => {
  const f = fixture(t),
    store = f.open();
  const children = Array.from({
    length: 4
  }, () => fork(new URL('./testing/catalog_process.js', import.meta.url), [f.filename, String(f.now())], {
    execArgv: ['--import', new URL('./testing/block_provider_network.js', import.meta.url).href],
    silent: true
  }));
  t.after(() => {
    for (const child of children) if (child.exitCode === null) child.kill();
  });
  await Promise.all(children.map(child => once(child, 'message')));
  const finished = children.map(child => once(child, 'message'));
  const exited = children.map(child => once(child, 'exit'));
  for (const child of children) child.send('go');
  const results = (await Promise.all(finished)).map(([result]) => result);
  assert.equal(results.reduce((n, r) => n + r.calls, 0), 1);
  assert.equal(results.filter(r => r.result.state === 'SUCCEEDED').length, 1);
  assert.ok((await Promise.all(exited)).every(([code]) => code === 0));
  assert.equal(store.attempts().length, 1);
  assert.deepEqual(store.integrity(), {
    ok: true,
    foreignKeyIssues: 0
  });
});
test('crash after reservation consumes quota; never replays same attempt, including after restart', async t => {
  const f = fixture(t),
    store = f.open();
  const id = store.reserve(f.now(), 'America/Mexico_City');
  store.markDispatched(id, f.now());
  store.close();
  const restarted = f.open(),
    u = updater(restarted, f.now);
  assert.equal((await u.update.runOnce()).state, 'NOT_DUE');
  assert.equal(u.calls, 0);
  f.advance(catalogDay + catalogAttemptWindow);
  assert.equal((await u.update.runOnce()).state, 'SUCCEEDED');
  assert.equal(restarted.attempts()[0].state, 'UNCERTAIN');
});
test('calendar boundary, timezone change and backward clock do not bypass 24-hour quota', async t => {
  const f = fixture(t),
    store = f.open();
  f.set(Date.parse('2026-11-08T05:59:00Z'));
  const id = store.reserve(f.now(), 'America/Mexico_City');
  store.finish(id, f.now(), {
    errorCode: 'TEST_AUTH_FAILED'
  });
  f.advance(2 * 60000);
  assert.equal(store.reserve(f.now(), 'America/Mexico_City'), null);
  assert.equal(store.reserve(f.now(), 'Pacific/Kiritimati'), null);
  f.advance(-catalogDay);
  assert.equal(store.reserve(f.now(), 'UTC'), null);
});
test('expired dispatch reservation cannot be used after auth stalled', t => {
  const f = fixture(t),
    store = f.open(),
    id = store.reserve(f.now(), 'UTC');
  f.advance(catalogAttemptWindow);
  assert.throws(() => store.markDispatched(id, f.now()), e => e.code === 'CATALOG_RESERVATION_EXPIRED');
  assert.equal(store.reserve(f.now(), 'UTC'), null);
});
test('HTTP, expired token, auth and connection errors consume one attempt and keep old snapshot', async t => {
  for (const kind of ['expired', 'http', 'auth', 'connection']) {
    const f = fixture(t, {
        snapshot: snapshot(baseTime - 5 * catalogDay),
        attempts: []
      }),
      store = f.open();
    let authCalls = 0,
      calls = 0;
    const client = createGestopagoClient({
      env: {
        GESTOPAGO_DISTRIBUIDOR_ID: 'fixture',
        GESTOPAGO_CODIGO_DISPOSITIVO: 'fixture',
        GESTOPAGO_PASSWORD: 'fixture'
      },
      tokenStore: null,
      fetchImpl: async url => {
        if (url.endsWith('/authenticate/')) {
          authCalls++;
          return new Response(JSON.stringify(kind === 'auth' ? {
            success: false
          } : {
            success: true,
            token: 'fixture-token'
          }));
        }
        calls++;
        if (kind === 'connection') throw Error('secret-fixture');
        if (kind === 'expired') return new Response('{"success":false,"token":"EXPIRED"}', {
          status: 403
        });
        return new Response('unavailable', {
          status: 503
        });
      }
    });
    const u = updater(store, f.now, {
      client
    });
    assert.equal((await u.update.runOnce()).state, 'FAILED');
    assert.equal((await u.update.runOnce()).state, 'NOT_DUE');
    assert.equal(authCalls, 1);
    assert.equal(calls, kind === 'auth' ? 0 : 1);
    assert.deepEqual(store.readSnapshot(), snapshot(baseTime - 5 * catalogDay));
    assert.equal(store.attempts().length, 1);
    if (kind === 'expired') assert.equal(store.attempts()[0].error_code, 'GESTOPAGO_TOKEN_EXPIRED');
    assert.equal(JSON.stringify(store.attempts()).includes('secret-fixture'), false);
  }
});
test('business code 05, empty, partial and invalid XML preserve old catalog and audit safe codes', async t => {
  const business = '<RESPONSE><MENSAJE><CODIGO>05</CODIGO><TEXTO>Never persist reflected secrets</TEXTO></MENSAJE></RESPONSE>';
  for (const xml of [business, '<bad', '<RESPONSE><MENSAJE><CODIGO>01</CODIGO></MENSAJE><PRODUCTOS/></RESPONSE>', sample.replace("idProducto='185'", "idProducto='bad'")]) {
    const f = fixture(t, {
        snapshot: snapshot(baseTime - 5 * catalogDay),
        attempts: []
      }),
      store = f.open();
    const u = updater(store, f.now, {
      xml
    });
    assert.equal((await u.update.runOnce()).state, 'FAILED');
    assert.equal((await u.update.runOnce()).state, 'NOT_DUE');
    assert.equal(u.calls, 1);
    assert.deepEqual(store.readSnapshot(), snapshot(baseTime - 5 * catalogDay));
    if (xml === business) assert.equal(store.attempts()[0].provider_code, '05');
    assert.equal(JSON.stringify(store.attempts()).includes('reflected'), false);
  }
});
test('disabled updater and scheduler startup/restart never dispatch; future slot dispatches once', async t => {
  const f = fixture(t),
    store = f.open(),
    disabled = updater(store, f.now, {
      enabled: false
    });
  assert.equal((await disabled.update.runOnce()).state, 'DISABLED');
  assert.equal(store.attempts().length, 0);
  const u = updater(store, f.now);
  const options = {
    updater: u.update,
    now: f.now,
    timezone: 'America/Mexico_City',
    dailyTime: '13:00',
    setTimer: () => 1,
    clearTimer() {},
    logger: quiet
  };
  const scheduler = createCatalogScheduler(options);
  await scheduler.start();
  await scheduler.tick();
  assert.equal(u.calls, 0);
  const next = scheduler.nextDue;
  await scheduler.stop();
  const restarted = createCatalogScheduler(options);
  await restarted.start();
  await restarted.tick();
  assert.equal(u.calls, 0);
  assert.equal(restarted.nextDue, next);
  f.set(next);
  await Promise.all([restarted.tick(), restarted.tick()]);
  assert.equal(u.calls, 1);
  await restarted.tick();
  assert.equal(u.calls, 1);
  await restarted.stop();
  assert.throws(() => createCatalogUpdater({
    store,
    client: {},
    timezone: 'Invalid/Zone'
  }));
  await assert.rejects(async () => await createCatalogScheduler({
    ...options,
    dailyTime: '25:00'
  }).start());
});
test('worker command is inert by default; does not start web server or call providers', () => {
  const text = execFileSync(process.execPath, ['--import', new URL('./testing/block_provider_network.js', import.meta.url).href, fileURLToPath(new URL('./scripts/catalog_worker.js', import.meta.url))], {
    env: {
      ...process.env,
      GESTOPAGO_CATALOG_UPDATER_ENABLED: 'false'
    },
    encoding: 'utf8',
    windowsHide: true
  });
  assert.match(text, /deshabilitado/);
});
