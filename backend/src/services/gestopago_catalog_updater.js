import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { catalogLocalDay } from '../repositories/gestopago_catalog.js';
import { parseCatalog, maxXmlBytes } from './gestopago_xml.js';
import { GestopagoError } from './gestopago_error.js';
function responseCode(xml) {
  if (typeof xml !== 'string' || Buffer.byteLength(xml) > maxXmlBytes || /<!\s*(DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true) return null;
  try {
    const doc = new XMLParser({
      parseTagValue: false,
      trimValues: true,
      maxNestedTags: 32,
      onDangerousProperty: () => {
        throw Error();
      }
    }).parse(xml);
    if (Object.keys(doc).some(k => !['RESPONSE', '?xml'].includes(k))) return null;
    const code = doc.RESPONSE?.MENSAJE?.CODIGO;
    return typeof code === 'string' && /^\d{2}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}
export function createCatalogUpdater({
  store,
  client,
  enabled = false,
  timezone = 'America/Mexico_City',
  now = Date.now,
  logger = event => console.info(JSON.stringify(event))
}) {
  catalogLocalDay(now(), timezone); // Invalid timezone must never reach the network.
  const log = event => {
    try {
      logger(event);
    } catch {/* Audit is already durable in SQLite. */}
  };
  return {
    enabled,
    nextAllowedAt: async () => (await store.status()).nextAllowedAt,
    async runOnce() {
      if (!enabled) return {
        state: 'DISABLED'
      };
      // BEGIN IMMEDIATE serializes the reservation across processes, before auth.
      const id = await store.reserve(now(), timezone);
      if (!id) return {
        state: 'NOT_DUE'
      };
      let httpStatus = null,
        providerCode = null,
        dispatched = false;
      try {
        const xml = await client.getCatalog({
          async beforeRequest() {
            if (dispatched) throw new GestopagoError(503, 'CATALOG_REPLAY_BLOCKED');
            await store.markDispatched(id, now());
            dispatched = true;
          },
          onResponse(status, body) {
            httpStatus = status;
            providerCode = responseCode(body);
          }
        });
        if (!dispatched) throw new GestopagoError(503, 'CATALOG_RESERVATION_REQUIRED');
        providerCode = responseCode(xml);
        const parsed = parseCatalog(xml);
        if (!parsed.complete || !parsed.products.length) throw new GestopagoError(502, 'INCOMPLETE_UPSTREAM_CATALOG');
        const fetchedAtMs = now();
        const snapshot = {
          ...parsed,
          fetchedAtMs,
          fetchedAt: new Date(fetchedAtMs).toISOString(),
          stale: false
        };
        await store.finish(id, now(), {
          snapshot,
          httpStatus,
          providerCode
        });
        log({
          module: 'gestopago',
          event: 'catalog_updated',
          attemptId: id,
          products: parsed.total,
          providerCode
        });
        return {
          state: 'SUCCEEDED',
          attemptId: id
        };
      } catch (error) {
        const errorCode = error instanceof GestopagoError && /^[A-Z][A-Z0-9_]{0,79}$/.test(error.code) ? error.code : 'CATALOG_UPDATE_FAILED';
        // No retry, no raw response, reflected provider text, or credentials in storage/logs.
        await store.finish(id, now(), {
          httpStatus,
          providerCode,
          errorCode
        });
        log({
          module: 'gestopago',
          event: 'catalog_failed',
          attemptId: id,
          code: errorCode,
          httpStatus,
          providerCode
        });
        return {
          state: 'FAILED',
          attemptId: id,
          errorCode
        };
      }
    }
  };
}

// Only future daily slots. Starting/restarting never performs an immediate update.
export function nextCatalogSlot(time, timezone, dailyTime) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dailyTime)) throw new GestopagoError(503, 'CATALOG_SCHEDULE_INVALID');
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit'
  });
  for (let at = Math.floor(time / 60000) * 60000 + 60000; at <= time + 49 * 3600000; at += 60000) {
    if (formatter.format(at) === dailyTime) return at;
  }
  throw new GestopagoError(503, 'CATALOG_SCHEDULE_INVALID');
}
export function createCatalogScheduler({
  updater,
  timezone = 'America/Mexico_City',
  dailyTime = '04:00',
  now = Date.now,
  setTimer = setInterval,
  clearTimer = clearInterval,
  logger = event => console.error(JSON.stringify(event))
}) {
  let nextDue = null,
    timer = null,
    pending = null,
    starting = null;
  const schedule = async () => Math.max(nextCatalogSlot(now(), timezone, dailyTime), await updater.nextAllowedAt());
  async function tick() {
    if (!updater.enabled || timer === null || nextDue === null || now() < nextDue) return;
    if (pending) return pending;
    // Advance the schedule before awaiting. An error cannot cause a retry loop.
    nextDue = nextCatalogSlot(now(), timezone, dailyTime);
    pending = (async () => {
      try {
        await updater.runOnce();
      } catch {
        logger({
          module: 'gestopago',
          event: 'catalog_scheduler_failed',
          code: 'GESTOPAGO_STORAGE_FAILED'
        });
      } finally {
        try {
          if (nextDue !== null) nextDue = Math.max(nextDue, await updater.nextAllowedAt());
        } catch {/* No retry before the next slot. */}
      }
    })();
    try {
      await pending;
    } finally {
      pending = null;
    }
  }
  return {
    tick,
    get nextDue() {
      return nextDue;
    },
    async start() {
      if (!updater.enabled || timer !== null) return;
      starting ||= (async () => {
        nextDue = await schedule();
        timer = setTimer(() => { void tick(); }, 15000);
      })();
      try { await starting; } finally { starting = null; }
    },
    async stop() {
      if (starting) await starting;
      if (timer !== null) clearTimer(timer);
      timer = null;
      nextDue = null;
      await pending;
    }
  };
}
