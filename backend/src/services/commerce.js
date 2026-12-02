import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, randomInt, createHash, scryptSync, timingSafeEqual } from 'node:crypto';
import { PaymentError } from '../../paypal.js';
import { asyncDatabase } from '../db/async_database.js';
import { dataPath } from './data_path.js';
const fail = (code, status = 400) => {
  throw new PaymentError(status, code);
};
export const accountSubject = email => createHash('sha256').update(email.toLowerCase()).digest('hex');
const text = (v, max = 150, min = 0) => typeof v === 'string' && v.trim().length >= min && v.length <= max ? v.trim() : fail('APP_INVALID_INPUT');
const emailValue = v => {
  const s = text(v, 254, 3).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail('APP_INVALID_EMAIL');
  return s;
};
const id = v => Number.isSafeInteger(v) && v > 0 ? v : fail('APP_INVALID_ID');
function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) fail('APP_INVALID_PASSWORD');
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}
function matches(password, encoded) {
  if (typeof password !== 'string' || password.length > 128) return false;
  if (typeof encoded !== 'string' || !/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(encoded)) return false;
  const [salt, hex] = encoded.split(':');
  return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hex, 'hex'));
}
export function openCommerceDatabase(filename = dataPath('commerce.sqlite')) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), {
    recursive: true,
    mode: 0o700
  });
  const db = new DatabaseSync(filename);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    const v = db.prepare('PRAGMA user_version').get().user_version;
    if (v > 1) throw Error('APP_SCHEMA_UNSUPPORTED');
    if (!v) db.exec(readFileSync(new URL('../db/migrations/001_commerce.sql', import.meta.url), 'utf8'));
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
export function createCommerce({
  db,
  sessions,
  sendCode,
  sendReceipt,
  paymentProof = () => null,
  now = Date.now
}) {
  db = asyncDatabase(db);
  const publicUser = row => row ? Object.fromEntries(['id', 'nombre', 'desc', 'correo', 'role_id', 'createdAT'].map(k => [k, row[k]])) : null;
  const userById = async uid => await db.prepare('SELECT * FROM app_users WHERE id=?').get(uid);
  async function account(session) {
    const u = await userById(session.accountId);
    if (!u || u.auth_version !== session.authVersion || u.subject !== session.subject) fail('SERVICES_UNAUTHORIZED', 401);
    return u;
  }
  const admin = u => {
    if (u.role_id !== 1) fail('APP_FORBIDDEN', 403);
  };
  const cart = async uid => await db.prepare(`SELECT c.id AS carrito_id,c.producto_id,c.cantidad,p.nombre,p.descripcion,p.precio,p.stock,p.imagen,p.precio*c.cantidad AS subtotal
    FROM app_cart c JOIN app_products p ON p.id=c.producto_id WHERE c.usuario_id=? ORDER BY c.id DESC`).all(uid);
  const signature = rows => rows.map(r => `${r.producto_id}:${r.cantidad}:${Math.round(r.precio * 100)}`).sort().join('|');
  async function quote(uid) {
    const rows = await cart(uid);
    if (!rows.length) fail('APP_EMPTY_CART', 409);
    for (const r of rows) if (r.cantidad > r.stock) fail('APP_STOCK_CHANGED', 409);
    return {
      rows,
      signature: signature(rows),
      amount: (rows.reduce((n, r) => n + Math.round(r.precio * 100) * r.cantidad, 0) / 100).toFixed(2)
    };
  }
  async function register(a, role = 2) {
    const correo = emailValue(a.correo),
      nombre = text(a.nombre, 30, 3),
      desc = text(a.descripcion || '');
    const password_hash = hashPassword(a.password);
    if (await db.prepare('SELECT 1 FROM app_users WHERE correo=?').get(correo)) fail('APP_EMAIL_EXISTS', 409);
    return Number((await db.prepare('INSERT INTO app_users(subject,nombre,desc,correo,password_hash,role_id) VALUES(?,?,?,?,?,?)').run(accountSubject(correo), nombre, desc, correo, password_hash, role)).lastInsertRowid);
  }
  return {
    db,
    account,
    quote,
    async bootstrap({
      email,
      password,
      products = []
    } = {}) {
      await db.transaction(async () => {
        if (email && password && !(await db.prepare('SELECT 1 FROM app_users WHERE role_id=1').get())) await register({
          correo: email,
          password,
          nombre: 'Administrador'
        }, 1);
        // Explicit IDs and INSERT OR IGNORE never overwrite stored products, prices or stock.
        for (const p of products) await db.prepare('INSERT OR IGNORE INTO app_products(id,nombre,descripcion,precio,stock,imagen) VALUES(?,?,?,?,?,?)').run(p.id, p.nombre, p.descripcion, p.precio, p.stock, p.imagen || null);
        if(db.syncSequence)await db.syncSequence('app_products');
      });
    },
    register,
    async login(a, ip) {
      const email = emailValue(a.correo),
        u = await db.prepare('SELECT * FROM app_users WHERE correo=?').get(email);
      // Equal-cost dummy verification avoids exposing whether an account exists.
      const dummy = '00112233445566778899aabbccddeeff:' + '00'.repeat(32);
      const valid = matches(a.password, u?.password_hash || dummy);
      if (!u || !valid) fail('APP_INVALID_CREDENTIALS', 401);
      const challenge = await sessions.start({
        email: u.correo,
        userId: u.id
      }, ip, {
        accountId: u.id,
        authVersion: u.auth_version,
        accountSubject: u.subject
      });
      return {
        ...publicUser(u),
        ...challenge
      };
    },
    async recover(a) {
      const email = emailValue(a.correo),
        u = await db.prepare('SELECT * FROM app_users WHERE correo=?').get(email);
      const recoveryId = randomBytes(32).toString('hex');
      if (u) {
        const recent = await db.prepare('SELECT 1 FROM app_recovery WHERE user_id=? AND expires_at>?').get(u.id, now() + 240000);
        if (recent) fail('LOGIN_RATE_LIMIT', 429);
        const code = randomInt(1000000).toString().padStart(6, '0');
        await db.prepare('DELETE FROM app_recovery WHERE user_id=? OR expires_at<=?').run(u.id, now());
        await db.prepare('INSERT INTO app_recovery(id,user_id,code_hash,expires_at) VALUES(?,?,?,?)').run(recoveryId, u.id, accountSubject(recoveryId + code), now() + 300000);
        try {
          await sendCode(email, code);
        } catch (e) {
          await db.prepare('DELETE FROM app_recovery WHERE id=?').run(recoveryId);
          throw e;
        }
      }
      return {
        recoveryId,
        message: 'Si la cuenta existe, recibirás un código por correo.'
      };
    },
    async reset(a) {
      const rid = text(a.recoveryId, 64, 64),
        code = text(a.code, 6, 6);
      const row = await db.prepare('SELECT * FROM app_recovery WHERE id=?').get(rid);
      if (!row || row.expires_at <= now() || row.attempts >= 5) fail('LOGIN_INVALID_CODE', 401);
      if (!/^\d{6}$/.test(code) || accountSubject(rid + code) !== row.code_hash) {
        await db.prepare('UPDATE app_recovery SET attempts=attempts+1 WHERE id=?').run(rid);
        fail('LOGIN_INVALID_CODE', 401);
      }
      const hashed = hashPassword(a.password);
      await db.transaction(async () => {
        await db.prepare('UPDATE app_users SET password_hash=?,auth_version=auth_version+1 WHERE id=?').run(hashed, row.user_id);
        await db.prepare('DELETE FROM app_recovery WHERE id=?').run(rid);
      });
      return {
        ok: true
      };
    },
    async rpc(session, op, a = {}) {
      const u = await account(session);
      const ownId = () => {
        if (a.id !== u.id) admin(u);
        return id(a.id);
      };
      if (['obtenerUsuarios', 'obtenerUsuariosConRol', 'obtenerRoles', 'actualizarUsuarioCompleto', 'eliminarUsuario', 'crearProducto', 'actualizarProducto', 'eliminarProducto', 'obtenerTodosPedidosAdmin', 'obtenerResumenRendimientoAdmin', 'obtenerActividadRecienteAdmin', 'obtenerDetallePedidoAdmin', 'actualizarEstadoPedidoAdmin'].includes(op)) admin(u);
      switch (op) {
        case 'obtenerMiPerfil':
          return publicUser(u);
        case 'obtenerUsuarioPorId':
          return publicUser(await userById(ownId()));
        case 'obtenerUsuarios':
        case 'obtenerUsuariosConRol':
          return await db.prepare('SELECT id,nombre,desc,correo,role_id,createdAT,CASE role_id WHEN 1 THEN \'Administrador\' ELSE \'Usuario\' END AS rol FROM app_users ORDER BY id').all();
        case 'obtenerRoles':
          return [{
            id: 1,
            rol: 'Administrador'
          }, {
            id: 2,
            rol: 'Usuario'
          }];
        case 'existeCorreoEnOtroUsuario':
          if (a.usuarioId !== u.id) admin(u);
          return !!(await db.prepare('SELECT 1 FROM app_users WHERE correo=? AND id<>?').get(emailValue(a.correo), id(a.usuarioId)));
        case 'actualizarUsuarioCompleto':
          {
            if (id(a.id) === u.id) fail('APP_SELF_ADMIN_EDIT', 409);
            if (![1, 2].includes(a.roleId)) fail('APP_INVALID_INPUT');
            const correo = emailValue(a.correo),
              hashed = a.password ? hashPassword(a.password) : (await userById(a.id))?.password_hash;
            if (!hashed) fail('APP_NOT_FOUND', 404);
            return (await db.prepare('UPDATE app_users SET nombre=?,desc=?,correo=?,password_hash=?,role_id=?,auth_version=auth_version+1 WHERE id=?').run(text(a.nombre, 30, 3), text(a.descripcion || ''), correo, hashed, a.roleId, a.id)).changes;
          }
        case 'eliminarUsuario':
          if (id(a.id) === u.id) fail('APP_SELF_ADMIN_EDIT', 409);
          return await db.transaction(async () => {
            await db.prepare('DELETE FROM app_cart WHERE usuario_id=?').run(a.id);
            return (await db.prepare('DELETE FROM app_users WHERE id=?').run(a.id)).changes;
          });
        case 'actualizarMiPerfil':
          {
            const correo = emailValue(a.correo);
            return (await db.prepare('UPDATE app_users SET nombre=?,desc=?,correo=?,auth_version=auth_version+? WHERE id=?').run(text(a.nombre, 30, 3), text(a.descripcion || ''), correo, correo === u.correo ? 0 : 1, u.id)).changes;
          }
        case 'cambiarMiPassword':
          if (!matches(a.passwordActual, u.password_hash)) fail('APP_INVALID_CREDENTIALS', 401);
          return (await db.prepare('UPDATE app_users SET password_hash=?,auth_version=auth_version+1 WHERE id=?').run(hashPassword(a.nuevaPassword), u.id)).changes;
        case 'obtenerProductos':
          return await db.prepare('SELECT * FROM app_products WHERE activo=1 ORDER BY id DESC').all();
        case 'obtenerProductoPorId':
          return (await db.prepare('SELECT * FROM app_products WHERE id=? AND activo=1').get(id(a.id))) || null;
        case 'obtenerProductosMasVendidos':
          return await db.prepare('SELECT p.*,SUM(d.cantidad) AS unidades_vendidas FROM app_products p JOIN app_order_items d ON d.producto_id=p.id GROUP BY p.id ORDER BY unidades_vendidas DESC LIMIT 3').all();
        case 'crearProducto':
        case 'actualizarProducto':
          {
            if (!Number.isFinite(a.precio) || a.precio < 0 || a.precio > 1000000 || !Number.isSafeInteger(a.stock) || a.stock < 0) fail('APP_INVALID_INPUT');
            const values = [text(a.nombre, 150, 1), text(a.descripcion, 2000), Math.round(a.precio * 100) / 100, a.stock, text(a.imagen || '', 2000)];
            if (values[4] && !/^https:\/\//.test(values[4])) fail('APP_INVALID_IMAGE');
            return op === 'crearProducto' ? Number((await db.prepare('INSERT INTO app_products(nombre,descripcion,precio,stock,imagen) VALUES(?,?,?,?,?)').run(...values)).lastInsertRowid) : (await db.prepare('UPDATE app_products SET nombre=?,descripcion=?,precio=?,stock=?,imagen=? WHERE id=?').run(...values, id(a.id))).changes;
          }
        case 'eliminarProducto':
          return await db.transaction(async () => {
            await db.prepare('DELETE FROM app_cart WHERE producto_id=?').run(id(a.id));
            return (await db.prepare('UPDATE app_products SET activo=0 WHERE id=?').run(a.id)).changes;
          });
        case 'obtenerCarrito':
          return await cart(u.id);
        case 'agregarAlCarrito':
        case 'actualizarCantidadCarrito':
          return await db.transaction(async () => {
            let row,
              pid,
              quantity = a.cantidad;
            if (op === 'agregarAlCarrito') {
              pid = id(a.productoId);
              row = await db.prepare('SELECT * FROM app_cart WHERE usuario_id=? AND producto_id=?').get(u.id, pid);
              if (!Number.isSafeInteger(quantity) || quantity < 1) fail('APP_INVALID_QUANTITY');
              quantity += row?.cantidad || 0;
            } else {
              row = await db.prepare('SELECT * FROM app_cart WHERE id=? AND usuario_id=?').get(id(a.carritoId), u.id);
              if (!row) fail('APP_NOT_FOUND', 404);
              pid = row.producto_id;
              quantity = a.nuevaCantidad;
            }
            if (!Number.isSafeInteger(quantity) || quantity > 10000) fail('APP_INVALID_QUANTITY');
            if (quantity <= 0) {
              await db.prepare('DELETE FROM app_cart WHERE id=? AND usuario_id=?').run(row.id, u.id);
              return null;
            }
            const p = await db.prepare('SELECT stock FROM app_products WHERE id=? AND activo=1').get(pid);
            if (!p || quantity > p.stock) fail('APP_STOCK_CHANGED', 409);
            await db.prepare('INSERT INTO app_cart(usuario_id,producto_id,cantidad) VALUES(?,?,?) ON CONFLICT(usuario_id,producto_id) DO UPDATE SET cantidad=excluded.cantidad').run(u.id, pid, quantity);
            return null;
          });
        case 'eliminarProductoDelCarrito':
          return (await db.prepare('DELETE FROM app_cart WHERE id=? AND usuario_id=?').run(id(a.carritoId), u.id)).changes;
        case 'vaciarCarrito':
          await db.prepare('DELETE FROM app_cart WHERE usuario_id=?').run(u.id);
          return null;
        case 'pedidoPorOrdenPaypal':
          return (await db.prepare('SELECT id FROM app_orders WHERE usuario_id=? AND paypal_order_id=?').get(u.id, text(a.orderId, 100)))?.id || null;
        case 'crearPedidoDesdeCarrito':
          return await db.transaction(async () => {
            const old = await db.prepare('SELECT * FROM app_orders WHERE paypal_order_id=? OR paypal_capture_id=?').get(text(a.orderId, 100, 1), text(a.captureId, 100, 1));
            if (old) {
              if (old.usuario_id !== u.id) fail('APP_PAYMENT_ALREADY_USED', 409);
              return old.id;
            }
            const q = await quote(u.id),
              proof = await paymentProof(a.orderId);
            if (!proof || proof.appAccountId !== u.id || proof.appSubject !== u.subject || !proof.payment || proof.payment.captureId !== a.captureId || proof.payment.status !== 'COMPLETED' || proof.payment.amount !== q.amount || proof.cartSignature !== q.signature || a.firmaCarritoEsperada !== q.signature) fail('APP_PAYMENT_NOT_VERIFIED', 409);
            if (!Number.isFinite(a.latitud) || Math.abs(a.latitud) > 90 || !Number.isFinite(a.longitud) || Math.abs(a.longitud) > 180) fail('APP_INVALID_LOCATION');
            const address = ['calle', 'numeroExterior', 'numeroInterior', 'colonia', 'codigoPostal', 'ciudad', 'estado'].map(k => a[k] == null ? null : text(a[k], 200));
            const oid = Number((await db.prepare(`INSERT INTO app_orders(usuario_id,total,paypal_order_id,paypal_capture_id,direccion_calle,direccion_numero_exterior,direccion_numero_interior,direccion_colonia,direccion_codigo_postal,direccion_ciudad,direccion_estado,direccion_latitud,direccion_longitud) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(u.id, Number(q.amount), a.orderId, a.captureId, ...address, a.latitud, a.longitud)).lastInsertRowid);
            for (const r of q.rows) {
              if (!(await db.prepare('UPDATE app_products SET stock=stock-? WHERE id=? AND stock>=?').run(r.cantidad, r.producto_id, r.cantidad)).changes) fail('APP_STOCK_CHANGED', 409);
              await db.prepare('INSERT INTO app_order_items(pedido_id,producto_id,nombre_producto,cantidad,precio_unitario,subtotal) VALUES(?,?,?,?,?,?)').run(oid, r.producto_id, r.nombre, r.cantidad, r.precio, Math.round(r.precio * 100) * r.cantidad / 100);
            }
            await db.prepare('DELETE FROM app_cart WHERE usuario_id=?').run(u.id);
            return oid;
          });
        case 'obtenerPedidos':
          return await db.prepare('SELECT * FROM app_orders WHERE usuario_id=? ORDER BY id DESC').all(u.id);
        case 'obtenerTodosPedidosAdmin':
          return await db.prepare('SELECT o.*,u.nombre AS nombre_usuario,u.correo AS correo_usuario FROM app_orders o JOIN app_users u ON u.id=o.usuario_id ORDER BY o.id DESC').all();
        case 'obtenerDetallePedido':
        case 'obtenerDetallePedidoAdmin':
          {
            const o = await db.prepare('SELECT usuario_id FROM app_orders WHERE id=?').get(id(a.pedidoId));
            if (!o || o.usuario_id !== u.id && u.role_id !== 1) fail('APP_NOT_FOUND', 404);
            return await db.prepare('SELECT * FROM app_order_items WHERE pedido_id=? ORDER BY id').all(a.pedidoId);
          }
        case 'actualizarEstadoPedidoAdmin':
          if (!['Pendiente', 'Atendido'].includes(a.nuevoEstado)) fail('APP_INVALID_INPUT');
          return (await db.prepare('UPDATE app_orders SET estado=? WHERE id=?').run(a.nuevoEstado, id(a.pedidoId))).changes;
        case 'obtenerResumenRendimientoAdmin':
          return await db.prepare("SELECT COUNT(*) AS pedidos,COALESCE(SUM(total),0) AS ingresos,COALESCE(SUM(estado='Pendiente'),0) AS pendientes,COALESCE(SUM(estado='Atendido'),0) AS atendidos FROM app_orders").get();
        case 'obtenerActividadRecienteAdmin':
          return await db.prepare('SELECT id,total,estado,createdAT FROM app_orders ORDER BY id DESC LIMIT 5').all();
        case 'enviarCorreoPedido':
          {
            const o = await db.prepare('SELECT * FROM app_orders WHERE id=? AND usuario_id=?').get(id(a.pedidoId), u.id);
            if (!o) fail('APP_NOT_FOUND', 404);
            const previous = await db.prepare('SELECT sent_at FROM app_mail_receipts WHERE order_id=?').get(o.id);
            if (previous?.sent_at) return {
              sent: true
            };
            if (previous) fail('APP_MAIL_REVIEW_REQUIRED', 409);
            // Reserve before delivery. An uncertain mail send is never repeated automatically.
            await db.prepare('INSERT INTO app_mail_receipts(order_id) VALUES(?)').run(o.id);
            await sendReceipt(u.correo, `Compra realizada - Pedido #${o.id}`, `Pedido #${o.id}\nTotal: $${o.total.toFixed(2)} MXN\nOrden PayPal: ${o.paypal_order_id}\nCaptura PayPal: ${o.paypal_capture_id}`);
            await db.prepare('UPDATE app_mail_receipts SET sent_at=? WHERE order_id=?').run(now(), o.id);
            return {
              sent: true
            };
          }
        default:
          fail('APP_OPERATION_NOT_ALLOWED', 404);
      }
    }
  };
}
