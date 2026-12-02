BEGIN IMMEDIATE;
CREATE TABLE app_users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, subject TEXT NOT NULL UNIQUE, nombre TEXT NOT NULL,
 desc TEXT, correo TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL,
 role_id INTEGER NOT NULL DEFAULT 2 CHECK(role_id IN (1,2)), auth_version INTEGER NOT NULL DEFAULT 1,
 createdAT TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE app_products (
 id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, descripcion TEXT NOT NULL,
 precio REAL NOT NULL CHECK(precio>=0), stock INTEGER NOT NULL CHECK(stock>=0), imagen TEXT, activo INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE app_cart (
 id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL REFERENCES app_users(id),
 producto_id INTEGER NOT NULL REFERENCES app_products(id), cantidad INTEGER NOT NULL CHECK(cantidad>0), UNIQUE(usuario_id,producto_id)
);
CREATE TABLE app_orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL REFERENCES app_users(id), total REAL NOT NULL,
 estado TEXT NOT NULL DEFAULT 'Pendiente', metodo_pago TEXT NOT NULL DEFAULT 'PayPal', estado_pago TEXT NOT NULL DEFAULT 'COMPLETED',
 paypal_order_id TEXT NOT NULL UNIQUE, paypal_capture_id TEXT NOT NULL UNIQUE,
 direccion_calle TEXT, direccion_numero_exterior TEXT, direccion_numero_interior TEXT,
 direccion_colonia TEXT, direccion_codigo_postal TEXT, direccion_ciudad TEXT, direccion_estado TEXT,
 direccion_latitud REAL NOT NULL, direccion_longitud REAL NOT NULL, createdAT TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE app_order_items (
 id INTEGER PRIMARY KEY AUTOINCREMENT, pedido_id INTEGER NOT NULL REFERENCES app_orders(id), producto_id INTEGER,
 nombre_producto TEXT NOT NULL, cantidad INTEGER NOT NULL, precio_unitario REAL NOT NULL, subtotal REAL NOT NULL
);
CREATE TABLE app_recovery (
 id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES app_users(id), code_hash TEXT NOT NULL,
 expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE app_mail_receipts (order_id INTEGER PRIMARY KEY REFERENCES app_orders(id), sent_at INTEGER);
PRAGMA user_version=1;
COMMIT;
