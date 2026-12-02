import express from 'express';
import { PaymentError } from '../../paypal.js';
import { GestopagoError } from '../services/gestopago_error.js';

export function createDigitalRouter({ service, authorize, canReview = () => false, now = Date.now }) {
  const router = express.Router(), buckets = new Map();
  router.use(async (req, res, next) => {
    try {
      const token = (req.get('Authorization') || '').replace(/^Bearer /, '');
      // Nunca aceptar el antiguo acceso manual sgp_ para mover dinero.
      if (!/^sga_[a-f0-9]{64}$/.test(token)) throw new PaymentError(401, 'SERVICES_UNAUTHORIZED');
      req.digitalUser = await authorize(token);
      if (!/^[a-f0-9]{64}$/.test(req.digitalUser.subject || '')) throw new PaymentError(401, 'SERVICES_UNAUTHORIZED');
      for (const [key, value] of buckets) if (value.until <= now()) buckets.delete(key);
      const key = req.digitalUser.subject;
      const b = buckets.get(key) || { count: 0, until: now() + 60000 };
      if (++b.count > 120 || buckets.size > 10000) throw new PaymentError(429, 'DIGITAL_RATE_LIMIT');
      buckets.set(key, b);
      res.set('Cache-Control', 'private, no-store'); next();
    } catch (error) { next(error); }
  });
  const route = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
  router.get('/products/:id', route(async (req, res) => res.json(await service.options(Number(req.params.id)))));
  router.post('/', route(async (req, res) => res.status(201).json(await service.create(req.digitalUser, req.body, req.get('Idempotency-Key')))));
  // Server-owned allowlist, never the role or local user ID supplied by Flutter.
  router.use('/review', async (req, _res, next) => {
    try { if (!await canReview(req.digitalUser)) throw new PaymentError(403, 'DIGITAL_REVIEW_FORBIDDEN'); next(); }
    catch (error) { next(error); }
  });
  router.get('/review', route(async (req, res) => res.json(await service.reviewList(req.query.cursor, req.query.filter))));
  router.get('/review/:id', route(async (req, res) => res.json(await service.reviewGet(req.params.id))));
  router.get('/', route(async (req, res) => res.json(await service.list(req.digitalUser, req.query.cursor, req.query.filter))));
  router.get('/:id/events', route(async (req, res) => res.json(await service.events(req.digitalUser, req.params.id))));
  router.get('/:id', route(async (req, res) => res.json(await service.get(req.digitalUser, req.params.id))));
  router.post('/:id/paypal-order', route(async (req, res) => res.json(await service.createPaypal(req.digitalUser, req.params.id))));
  router.post('/:id/confirm-payment', route(async (req, res) => res.status(202).json(await service.confirm(req.digitalUser, req.params.id))));
  router.post('/:id/cancel', route(async (req, res) => res.json(await service.cancel(req.digitalUser, req.params.id))));
  router.use((error, _req, res, _next) => {
    const known = error instanceof PaymentError || error instanceof GestopagoError;
    res.status(known ? error.status : 500).json({ error: known ? error.code : 'DIGITAL_REQUEST_FAILED' });
  });
  return router;
}
