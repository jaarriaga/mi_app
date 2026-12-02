-- Run with foreign_keys OFF outside the transaction. No historical mode is changed.
BEGIN IMMEDIATE;
CREATE TABLE digital_orders_v2 (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, local_user_id INTEGER NOT NULL,
  request_key TEXT NOT NULL, fingerprint TEXT NOT NULL,
  product_id INTEGER NOT NULL, service_id INTEGER NOT NULL,
  product_json TEXT NOT NULL, application_json TEXT NOT NULL,
  base_cents INTEGER NOT NULL CHECK(base_cents>0), fee_cents INTEGER NOT NULL CHECK(fee_cents>=0),
  total_cents INTEGER NOT NULL CHECK(total_cents=base_cents+fee_cents),
  currency TEXT NOT NULL CHECK(currency='MXN'), environment TEXT NOT NULL CHECK(environment='sandbox'),
  fulfillment_mode TEXT NOT NULL CHECK(fulfillment_mode IN ('simulated','demo')),
  state TEXT NOT NULL CHECK(state IN ('QUOTED','PAYPAL_PENDING','PAID','PROCESSING','UNKNOWN','SUCCEEDED','REFUND_REVIEW','MANUAL_REVIEW','CANCELLED')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  lock_token TEXT, lock_until INTEGER, supplier_profile TEXT,
  CHECK(fulfillment_mode='simulated' OR supplier_profile IS NOT NULL),
  UNIQUE(subject,request_key)
);
INSERT INTO digital_orders_v2 SELECT *,NULL FROM digital_orders;
DROP TABLE digital_orders;
ALTER TABLE digital_orders_v2 RENAME TO digital_orders;
CREATE INDEX digital_orders_owner ON digital_orders(subject,created_at DESC);
CREATE TABLE gestopago_attempts_v2 (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE REFERENCES digital_orders(id),
  upc TEXT NOT NULL UNIQUE, mode TEXT NOT NULL CHECK(mode IN ('simulated','demo')),
  original_form_json TEXT, payload_json TEXT, state TEXT NOT NULL,
  sent_at INTEGER NOT NULL, code TEXT, transaction_id TEXT, authorization TEXT,
  response_json TEXT, updated_at INTEGER NOT NULL,
  message TEXT, supplier_profile TEXT,
  CHECK(mode='simulated' OR (supplier_profile IS NOT NULL AND length(upc) BETWEEN 3 AND 15 AND upc NOT GLOB '*[^A-Za-z0-9]*'))
);
INSERT INTO gestopago_attempts_v2 SELECT *,NULL,NULL FROM gestopago_attempts;
DROP TABLE gestopago_attempts;
ALTER TABLE gestopago_attempts_v2 RENAME TO gestopago_attempts;
CREATE UNIQUE INDEX gestopago_remote_tx ON gestopago_attempts(transaction_id)
  WHERE mode='demo' AND transaction_id IS NOT NULL AND transaction_id NOT IN ('0','-1');
CREATE TABLE gestopago_events (
  id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES digital_orders(id),
  operation TEXT NOT NULL CHECK(operation IN ('sendTx','confirmTx')),
  created_at INTEGER NOT NULL, http_status INTEGER, error_code TEXT,
  code TEXT, message TEXT, evidence TEXT
);
PRAGMA user_version=2;
-- The runner checks foreign_key_check before COMMIT.
