BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS digital_orders (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, local_user_id INTEGER NOT NULL,
  request_key TEXT NOT NULL, fingerprint TEXT NOT NULL,
  product_id INTEGER NOT NULL, service_id INTEGER NOT NULL,
  product_json TEXT NOT NULL, application_json TEXT NOT NULL,
  base_cents INTEGER NOT NULL CHECK(base_cents>0), fee_cents INTEGER NOT NULL CHECK(fee_cents>=0),
  total_cents INTEGER NOT NULL CHECK(total_cents=base_cents+fee_cents),
  currency TEXT NOT NULL CHECK(currency='MXN'), environment TEXT NOT NULL CHECK(environment='sandbox'),
  fulfillment_mode TEXT NOT NULL CHECK(fulfillment_mode='simulated'),
  state TEXT NOT NULL CHECK(state IN ('QUOTED','PAYPAL_PENDING','PAID','PROCESSING','UNKNOWN','SUCCEEDED','REFUND_REVIEW','MANUAL_REVIEW','CANCELLED')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  lock_token TEXT, lock_until INTEGER,
  UNIQUE(subject, request_key)
);
CREATE INDEX IF NOT EXISTS digital_orders_owner ON digital_orders(subject, created_at DESC);
CREATE TABLE IF NOT EXISTS digital_payments (
  order_id TEXT PRIMARY KEY REFERENCES digital_orders(id),
  paypal_order_id TEXT UNIQUE, capture_id TEXT UNIQUE,
  create_request_id TEXT NOT NULL UNIQUE, capture_request_id TEXT NOT NULL UNIQUE,
  approval_url TEXT, create_attempted_at INTEGER, capture_attempted_at INTEGER,
  captured_at INTEGER, status TEXT NOT NULL DEFAULT 'PENDING', review_capture_id TEXT, review_reason TEXT
);
CREATE TABLE IF NOT EXISTS gestopago_attempts (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE REFERENCES digital_orders(id),
  upc TEXT NOT NULL UNIQUE, mode TEXT NOT NULL CHECK(mode='simulated'),
  original_form_json TEXT, payload_json TEXT, state TEXT NOT NULL,
  sent_at INTEGER NOT NULL, code TEXT, transaction_id TEXT, authorization TEXT,
  response_json TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS digital_jobs (
  id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES digital_orders(id),
  kind TEXT NOT NULL CHECK(kind IN ('FULFILL','CONFIRM')), state TEXT NOT NULL CHECK(state IN ('READY','RUNNING','DONE')),
  due_at INTEGER NOT NULL, lease_until INTEGER, lease_token TEXT,
  tries INTEGER NOT NULL DEFAULT 0, UNIQUE(order_id,kind)
);
CREATE INDEX IF NOT EXISTS digital_jobs_due ON digital_jobs(state,due_at);
PRAGMA user_version=1;
COMMIT;
