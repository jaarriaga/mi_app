import dotenv from 'dotenv';
import express from 'express';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PaymentError, currency, validateAmount, validateOrder, completedPayment, isApprovalUrl, createPaypalClient } from './paypal.js';
import { createServicesRouter } from './src/routes/services.js';
import { createLoginSessions } from './src/services/login_session.js';
import { createServicesAccess } from './src/services/services_access.js';
import { createLoginRouter } from './src/routes/login.js';
import { createGestopagoClient } from './src/services/gestopago_client.js';
import { createCatalogService } from './src/services/gestopago_catalog.js';
import { createDigitalRouter } from './src/routes/digital_orders.js';
import { openDigitalDatabase } from './src/db/digital_database.js';
import { createDigitalRepository } from './src/repositories/digital_orders.js';
import { createDigitalOrders } from './src/services/digital_orders.js';
import { loadDigitalPolicies } from './src/services/digital_policy.js';
import { createDigitalWorker, pendingReviewSupplier } from './src/workers/digital_fulfillment.js';
import { createGestopagoDemoSupplier } from './src/services/gestopago_demo_supplier.js';
import { createCommerce, openCommerceDatabase } from './src/services/commerce.js';
import { createCommerceRouter } from './src/routes/commerce.js';
import { browserSecurity } from './src/routes/browser_security.js';
import { createLoginMailer } from './src/services/login_mail.js';
import { createAppMailer } from './src/services/app_mail.js';
import { dataPath } from './src/services/data_path.js';
import { resolve } from 'node:path';
import { createPostgresResources } from './src/services/postgres_resources.js';
import { createPostgresSessions } from './src/services/postgres_state.js';
import { createPostgresTokenStore } from './src/services/postgres_tokens.js';
dotenv.config({
  path: fileURLToPath(new URL('./.env', import.meta.url))
});
function fileStore() {
  const directory = dataPath('.');
  mkdirSync(directory, {
    recursive: true
  });
  const file = `${directory}/orders.json`;
  const records = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  return {
    records,
    save() {
      writeFileSync(`${file}.tmp`, JSON.stringify(records), {
        mode: 0o600
      });
      renameSync(`${file}.tmp`, file);
    }
  };
}

// Una instancia de Node. Los bloqueos son en memoria; el estado es duradero.
export function createApp({
  store,
  paypal = createPaypalClient(),
  publicBase = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || 'http://10.0.2.2:3000',
  sandbox = (process.env.PAYPAL_BASE_URL || '').includes('sandbox') || !process.env.PAYPAL_BASE_URL,
  servicesOptions,
  digitalOptions,
  commerceOptions,
  loginSessions,
  cloud
} = {}) {
  if (!cloud && process.env.APP_STORAGE === 'postgres') cloud = createPostgresResources();
  store ||= cloud?.checkoutStore || fileStore();
  loginSessions ||= cloud ? createPostgresSessions({ database:cloud.database, sendCode:createLoginMailer() }) : createLoginSessions();
  const {
    records: orders,
    save
  } = store;
  const busy = new Set();
  const returnBase = new URL(publicBase);
  if (!['https:', 'http:'].includes(returnBase.protocol) || returnBase.username || returnBase.password) {
    throw Error('PUBLIC_BASE_URL inválida');
  }
  if (!sandbox && returnBase.protocol !== 'https:') throw Error('Producción requiere HTTPS');
  if (process.env.NODE_ENV === 'production' && (returnBase.protocol !== 'https:' || ['localhost', '127.0.0.1', '10.0.2.2'].includes(returnBase.hostname))) throw Error('PUBLIC_BASE_URL_HTTPS_REQUIRED');
  const publicUrl = publicBase.replace(/\/$/, '');
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(browserSecurity({
    publicBase: publicUrl
  }));
  app.use(express.json({
    limit: '4kb'
  }));
  let storageError;
  const storageReady = cloud ? cloud.initialize().catch(error => { storageError=error; }) : Promise.resolve();
  app.locals.ready = async () => { await storageReady; if(storageError)throw storageError; };
  app.locals.closeStorage = () => cloud?.close();
  app.use(async (_req,res,next) => {
    try { await app.locals.ready(); next(); }
    catch { res.status(503).json({error:'APP_STORAGE_UNAVAILABLE'}); }
  });
  app.use('/auth', createLoginRouter(loginSessions));
  let commerce, commerceDb, commerceRouter, commerceReady;
  function startCommerce() {
    if (commerceReady) return commerceReady;
    return commerceReady = Promise.resolve().then(async () => {
      commerceDb = commerceOptions?.database || cloud?.database || openCommerceDatabase();
      commerce = createCommerce({
        db: commerceDb,
        sessions: loginSessions,
        sendCode: createLoginMailer(),
        sendReceipt: createAppMailer(),
        paymentProof: orderId => Object.values(orders).find(o => o.orderId === orderId),
        ...commerceOptions
      });
      const products = JSON.parse(readFileSync(new URL('./src/db/commerce_products.json', import.meta.url), 'utf8'));
      let adminEmail = commerceOptions?.admin?.email || process.env.APP_ADMIN_EMAIL,
        adminPassword = commerceOptions?.admin?.password || process.env.APP_ADMIN_PASSWORD;
      if (!adminEmail && !adminPassword && process.env.NODE_ENV !== 'production') {
        try {
          const local = JSON.parse(readFileSync(new URL('../app_config.local.json', import.meta.url), 'utf8'));
          adminEmail = local.INITIAL_ADMIN_EMAIL;
          adminPassword = local.INITIAL_ADMIN_PASSWORD;
        } catch {}
      }
      await commerce.bootstrap({
        email: adminEmail,
        password: adminPassword,
        products
      });
      commerceRouter = createCommerceRouter({
        service: commerce,
        sessions: loginSessions
      });
      return commerce;
    }).catch(error => {
      commerceReady = undefined;
      throw error;
    });
  }
  app.locals.closeCommerce = () => commerceDb?.close();
  async function digitalIdentity(token) {
    const user = await loginSessions.authorizeDigital(token);
    if (user.accountId) await (await startCommerce()).account(user);
    return user;
  }
  app.use('/app', async (req, res, next) => {
    try {
      await startCommerce();
      commerceRouter(req, res, next);
    } catch {
      res.status(503).json({
        error: 'APP_STORAGE_UNAVAILABLE'
      });
    }
  });
  const legacyAccess = createServicesAccess();
  const serviceClient = servicesOptions?.client || createGestopagoClient(cloud ? {tokenStore:createPostgresTokenStore(cloud.database)} : {});
  // No catalog updater is started by the web server, even after a restart.
  const serviceCatalog = servicesOptions?.catalog || createCatalogService(cloud ? {store:cloud.catalogStore} : {});
  app.locals.closeCatalog = () => serviceCatalog.close?.();
  app.use('/services', createServicesRouter({
    authorize: async token => token.startsWith('sga_') ? await loginSessions.authorize(token) : legacyAccess(token),
    client: serviceClient,
    catalog: serviceCatalog,
    ...servicesOptions
  }));
  // Inicialización diferida: las rutas físicas no abren ni migran la base digital.
  let digitalRouter, digitalWorker, digitalDb;
  app.locals.startDigital = () => {
    if (digitalRouter) return;
    const enabled = digitalOptions?.enabled ?? process.env.DIGITAL_ORDERS_ENABLED === 'true';
    const mode = digitalOptions?.mode ?? process.env.GESTOPAGO_TX_MODE ?? 'disabled';
    const policies = mode === 'simulated' ? loadDigitalPolicies() : {};
    const demoSupplier = digitalOptions?.demoSupplier || createGestopagoDemoSupplier(cloud ? {tokenStore:createPostgresTokenStore(cloud.database,'GESTOPAGO_DEMO')} : {});
    digitalDb = digitalOptions?.database || cloud?.database || openDigitalDatabase();
    const repository = createDigitalRepository(digitalDb, digitalOptions?.now);
    const service = createDigitalOrders({
      repository,
      catalog: serviceCatalog,
      paypal,
      sandbox,
      publicBase: publicUrl,
      enabled,
      mode,
      policies,
      demoSupplier,
      simulationCatalogForms: process.env.DIGITAL_SIMULATION_CATALOG_FORMS === 'true',
      ...digitalOptions
    });
    const reviewers = new Set((process.env.DIGITAL_REVIEW_SUBJECTS || '').split(',').map(s => s.trim()).filter(s => /^[a-f0-9]{64}$/.test(s)));
    digitalRouter = createDigitalRouter({
      service,
      authorize: digitalIdentity,
      canReview: async user => reviewers.has(user.subject) || !!(user.accountId && (await (await startCommerce()).account(user)).role_id === 1)
    });
    digitalWorker = createDigitalWorker({
      repository,
      demoSupplier,
      demoEnabled: mode === 'demo',
      supplier: pendingReviewSupplier(),
      now: digitalOptions?.now
    });
    app.locals.tickDigital = () => digitalWorker.tick();
    if (enabled && sandbox && ['simulated', 'demo'].includes(mode) && digitalOptions?.workerAutostart !== false) digitalWorker.start();
  };
  app.locals.stopDigital = async () => {
    await digitalWorker?.stop();
    digitalDb?.close();
  };
  app.use('/digital-orders', async (req, res, next) => {
    try {
      const header = req.get('Authorization') || '';
      await digitalIdentity(header.startsWith('Bearer ') ? header.slice(7) : '');
    } catch (error) {
      return res.status(error.status || 401).json({
        error: error.code || 'SERVICES_UNAUTHORIZED'
      });
    }
    try {
      app.locals.startDigital();
      digitalRouter(req, res, next);
    } catch {
      res.status(503).json({
        error: 'DIGITAL_STORAGE_UNAVAILABLE'
      });
    }
  });
  const route = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
  async function owned(req, requireOrder = true) {
    const record = Object.hasOwn(orders, req.body?.checkoutId) ? orders[req.body.checkoutId] : null;
    const provided = Buffer.from(req.get('X-Checkout-Token') || '');
    const expected = Buffer.from(record?.token || '');
    if (!record || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      throw new PaymentError(401, 'INVALID_CHECKOUT');
    }
    if (requireOrder && (!record.orderId || req.body.orderId !== record.orderId)) {
      throw new PaymentError(400, 'INVALID_ORDER');
    }
    if (record.appAccountId) {
      const user = await (await startCommerce()).account(await loginSessions.authorizeApp((req.get('Authorization') || '').replace(/^Bearer /, '')));
      if (user.id !== record.appAccountId || user.subject !== record.appSubject) throw new PaymentError(401, 'INVALID_CHECKOUT');
    }
    return record;
  }
  async function locked(checkoutId, fn) {
    if (busy.has(checkoutId)) throw new PaymentError(409, 'CHECKOUT_BUSY');
    busy.add(checkoutId);
    try {
      return await fn();
    } finally {
      busy.delete(checkoutId);
    }
  }
  app.get('/health', (_req, res) => res.json({
    status: 'ok',
    environment: sandbox ? 'sandbox' : 'live'
  }));
  // Páginas informativas digitales; visitar un redirect nunca acredita ni cancela una compra.
  app.get('/digital-paypal/return', (_req, res) => res.type('html').send('<meta charset="utf-8"><h1>Regresa a tu compra digital</h1><p>Vuelve a la app y pulsa Verificar pago y continuar. Aquí no se confirma ningún pago.</p>'));
  app.get('/digital-paypal/cancel', (_req, res) => res.type('html').send('<meta charset="utf-8"><h1>Regresa a tu compra digital</h1><p>Vuelve a la app para revisar o cancelar tu orden. Si el pago fue capturado, debe verificarse antes de resolver la compra.</p>'));
  app.post('/paypal/create-order', route(async (req, res) => {
    const amount = validateAmount(req.body?.amount, req.body?.currency);
    let webAccount, webQuote;
    if (req.get('Authorization')) {
      const s = await loginSessions.authorizeApp((req.get('Authorization') || '').replace(/^Bearer /, ''));
      webAccount = await (await startCommerce()).account(s);
      webQuote = await commerce.quote(webAccount.id);
      if (!Number.isFinite(s.authenticatedAt) || Date.now() - s.authenticatedAt > 300000) throw new PaymentError(403, 'APP_REAUTH_REQUIRED');
      if (webQuote.amount !== amount) throw new PaymentError(409, 'APP_CART_CHANGED');
    }
    const checkoutId = req.body?.checkoutId;
    const token = req.get('X-Checkout-Token');
    if (typeof checkoutId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(checkoutId) || !token || !/^[a-f0-9]{64}$/.test(token)) {
      throw new PaymentError(400, 'INVALID_CHECKOUT');
    }
    await locked(checkoutId, async () => {
      let record = orders[checkoutId];
      if (record && (record.amount !== amount || record.token !== token)) throw new PaymentError(409, 'CHECKOUT_CONFLICT');
      if (record?.abandoned) throw new PaymentError(409, 'CHECKOUT_CANCELLED');
      if (!record) {
        record = orders[checkoutId] = {
          amount,
          token,
          captureRequestId: randomUUID()
        };
        if (webAccount) Object.assign(record, {
          appAccountId: webAccount.id,
          appSubject: webAccount.subject,
          cartSignature: webQuote.signature
        });
        await save();
      }
      if (webAccount && (record.appAccountId !== webAccount.id || record.appSubject !== webAccount.subject || record.cartSignature !== webQuote.signature)) throw new PaymentError(409, 'APP_CART_CHANGED');
      if (!record.orderId) {
        // No repetir una creación incierta fuera de la ventana de idempotencia.
        if (record.createAttemptedAt && Date.now() - record.createAttemptedAt > 5 * 60 * 60 * 1000) {
          throw new PaymentError(409, 'CHECKOUT_REQUIRES_REVIEW');
        }
        record.createAttemptedAt ||= Date.now();
        await save();
        const order = await paypal('/v2/checkout/orders', {
          method: 'POST',
          requestId: checkoutId,
          body: {
            intent: 'CAPTURE',
            purchase_units: [{
              amount: {
                currency_code: currency,
                value: amount
              }
            }],
            payment_source: {
              paypal: {
                experience_context: {
                  shipping_preference: 'NO_SHIPPING',
                  user_action: 'PAY_NOW',
                  return_url: `${publicUrl}/paypal/return`,
                  cancel_url: `${publicUrl}/paypal/cancel`
                }
              }
            }
          }
        });
        const approvalUrl = order.links?.find(link => ['payer-action', 'approve'].includes(link.rel))?.href;
        if (typeof order.id !== 'string' || !/^[A-Z0-9]+$/.test(order.id) || !isApprovalUrl(approvalUrl, sandbox)) throw new PaymentError(502, 'UNEXPECTED_PAYPAL_RESPONSE');
        Object.assign(record, {
          orderId: order.id,
          status: order.status,
          approvalUrl
        });
        await save();
      }
      res.json({
        orderId: record.orderId,
        status: record.status,
        approvalUrl: record.approvalUrl
      });
    });
  }));
  app.post('/paypal/capture-order', route(async (req, res) => {
    const record = await owned(req);
    await locked(req.body.checkoutId, async () => {
      if (record.abandoned) throw new PaymentError(409, 'CHECKOUT_CANCELLED');
      if (record.payment) return res.json(record.payment);
      let order = await paypal(`/v2/checkout/orders/${record.orderId}`);
      validateOrder(order, record);
      if (order.status !== 'COMPLETED') {
        if (order.status !== 'APPROVED') throw new PaymentError(409, 'ORDER_NOT_APPROVED');
        if (record.captureAttemptedAt && Date.now() - record.captureAttemptedAt > 5 * 60 * 60 * 1000) {
          throw new PaymentError(409, 'CHECKOUT_REQUIRES_REVIEW');
        }
        record.captureAttemptedAt ||= Date.now();
        await save();
        try {
          await paypal(`/v2/checkout/orders/${record.orderId}/capture`, {
            method: 'POST',
            body: {},
            requestId: record.captureRequestId
          });
        } catch (error) {
          if (error.code !== 'ORDER_ALREADY_CAPTURED') throw error;
        }
        // Consultar la representación actual incluso si el POST devolvió solo id/status.
        order = await paypal(`/v2/checkout/orders/${record.orderId}`);
      }
      const payment = completedPayment(order, record);
      record.payment = payment;
      await save();
      res.json(payment);
    });
  }));
  app.post('/paypal/cancel-order', route(async (req, res) => {
    const record = await owned(req, false);
    await locked(req.body.checkoutId, async () => {
      if (record.abandoned) return res.json({
        status: 'CANCELLED'
      });
      if (record.payment) throw new PaymentError(409, 'VERIFY_PAYMENT_FIRST');
      if (record.orderId) {
        const order = await paypal(`/v2/checkout/orders/${record.orderId}`);
        validateOrder(order, record);
        if (order.status === 'COMPLETED' || record.captureAttemptedAt) {
          throw new PaymentError(409, 'VERIFY_PAYMENT_FIRST');
        }
      }
      record.abandoned = true;
      await save();
      res.json({
        status: 'CANCELLED'
      });
    });
  }));
  // El redirect informa al comprador; nunca es prueba de pago ni captura fondos.
  app.get('/paypal/return', (_req, res) => res.type('html').send('<h1>Autorización recibida</h1><p>Regresa a la app y pulsa Verificar y finalizar.</p>'));
  app.get('/paypal/cancel', (_req, res) => res.type('html').send('<h1>El pago fue cancelado.</h1><p>Regresa a la app y pulsa Cancelar pago. Tu carrito se conserva.</p>'));
  const webDist = resolve(process.env.WEB_DIST || fileURLToPath(new URL('../build/web/', import.meta.url)));
  if (existsSync(`${webDist}/index.html`)) {
    app.use(express.static(webDist, {
      dotfiles: 'deny',
      index: 'index.html',
      setHeaders(res, path) {
        if (path.endsWith('index.html') || path.endsWith('flutter_bootstrap.js')) res.set('Cache-Control', 'no-cache');
      }
    }));
    app.get('*', (req, res) => {
      if (/^\/(app|auth|services|digital-orders|paypal)(\/|$)/.test(req.path)) return res.status(404).json({
        error: 'NOT_FOUND'
      });
      res.sendFile(`${webDist}/index.html`);
    });
  }
  app.use((error, _req, res, _next) => {
    const status = error instanceof PaymentError ? error.status : error.type === 'entity.parse.failed' ? 400 : error.type === 'entity.too.large' ? 413 : 500;
    res.status(status).json({
      error: error instanceof PaymentError ? error.code : 'REQUEST_FAILED'
    });
  });
  return app;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = createApp();
  try { await app.locals.ready(); }
  catch { await app.locals.closeStorage();console.error('No se pudo iniciar el almacenamiento. Revisa la conexión y migración de Neon.');process.exit(1); }
  const server = app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Backend de PayPal y Servicios listo'));
  if (process.env.DIGITAL_ORDERS_ENABLED === 'true') {
    try {
      app.locals.startDigital();
    } catch {
      console.error('No se pudo iniciar el módulo digital; las compras físicas siguen disponibles.');
    }
  }
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await new Promise(resolve => server.close(resolve));
    await app.locals.stopDigital();
    app.locals.closeCatalog();
    await app.locals.closeCommerce();
    await app.locals.closeStorage();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
