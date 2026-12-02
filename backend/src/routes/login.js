import express from 'express';
import { GestopagoError } from '../services/gestopago_error.js';

export function createLoginRouter(sessions) {
  const router = express.Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  router.post('/login-code', async (req, res, next) => {
    try { res.json(await sessions.start(req.body || {}, req.ip)); } catch (error) { next(error); }
  });
  router.post('/verify-code', async (req, res, next) => {
    try { res.json(await sessions.verify(req.body || {}, req.ip)); } catch (error) { next(error); }
  });
  router.post('/logout', async (req, res, next) => {
    try { await sessions.revoke((req.get('Authorization') || '').replace(/^Bearer /, '')); res.json({ status: 'ok' }); }
    catch (error) { next(error); }
  });
  router.use((error, _req, res, _next) => {
    const known = error instanceof GestopagoError;
    if (known && error.status === 429) res.set('Retry-After', '60');
    res.status(known ? error.status : 500).json({ error: known ? error.code : 'LOGIN_REQUEST_FAILED' });
  });
  return router;
}
