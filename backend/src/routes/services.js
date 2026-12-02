import express from 'express';
import { createCatalogService } from '../services/gestopago_catalog.js';
import { createServicesAccess } from '../services/services_access.js';
import { GestopagoError } from '../services/gestopago_error.js';
import { createGestopagoClient } from '../services/gestopago_client.js';
import { createLogoService } from '../services/gestopago_logos.js';

export function createServicesRouter({ client = createGestopagoClient(), catalog = createCatalogService(),
  logos = createLogoService({ client }), authorize = createServicesAccess(),
  now = Date.now, limit = 30, logoLimit = 120,
} = {}) {
  const router = express.Router();
  const requests = new Map();
  function allowed(key, maximum) {
    const current = requests.get(key);
    if (!current || now() >= current.until) { requests.set(key, { count: 1, until: now() + 60000 }); return true; }
    return ++current.count <= maximum;
  }
  router.use(async (req, res, next) => {
    try {
      for (const [key, value] of requests) if (now() >= value.until) requests.delete(key);
      const logo = req.method === 'GET' && req.path.startsWith('/logos/');
      const bucket = logo ? 'logo:' : '';
      const maximum = logo ? logoLimit : limit;
      if (requests.size > 10000 || !allowed(`${bucket}ip:${req.ip}`, maximum)) {
        res.set('Retry-After', '60'); throw new GestopagoError(429, 'SERVICES_RATE_LIMIT');
      }
      const header = req.get('Authorization') || '';
      req.servicesUser = await authorize(header.startsWith('Bearer ') ? header.slice(7) : '');
      if (!allowed(`${bucket}user:${req.servicesUser.subject || req.servicesUser.userId}`, maximum)) {
        res.set('Retry-After', '60'); throw new GestopagoError(429, 'SERVICES_RATE_LIMIT');
      }
      res.set('Cache-Control', 'private, no-store');
      next();
    } catch (error) { next(error); }
  });
  router.get('/session', (req, res) => res.json({ userId: req.servicesUser.userId, scope: 'catalog:read' }));
  router.get('/catalog', async (_req, res, next) => {
    try { res.json(await catalog.readCatalog()); } catch (error) { next(error); }
  });
  router.get('/logos/:file', async (req, res, next) => {
    try {
      if (!/^[1-9]\d{0,9}\.png$/.test(req.params.file)) throw new GestopagoError(400, 'INVALID_SERVICE_ID');
      const id = Number(req.params.file.slice(0, -4));
      if (id > 2147483647) throw new GestopagoError(400, 'INVALID_SERVICE_ID');
      if (!await catalog.hasService(id)) throw new GestopagoError(404, 'GESTOPAGO_LOGO_NOT_FOUND');
      const bytes = await logos.get(id);
      res.set('X-Content-Type-Options', 'nosniff').type('image/png').send(bytes);
    } catch (error) { next(error); }
  });
  router.use((error, _req, res, _next) => {
    const known = error instanceof GestopagoError;
    res.status(known ? error.status : 500).json({ error: known ? error.code : 'SERVICES_REQUEST_FAILED' });
  });
  return router;
}
