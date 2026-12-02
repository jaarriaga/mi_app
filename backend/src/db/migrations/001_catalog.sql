CREATE TABLE catalog_import (
  id INTEGER PRIMARY KEY CHECK(id = 1), imported_at INTEGER NOT NULL,
  source_sha256 TEXT, legacy_retry_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE catalog_attempts (
  id TEXT PRIMARY KEY, origin TEXT NOT NULL CHECK(origin IN ('automatic','legacy')),
  reserved_at INTEGER NOT NULL, dispatched_at INTEGER, finished_at INTEGER,
  local_day TEXT NOT NULL, timezone TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('RESERVED','SENT','SUCCEEDED','FAILED','UNCERTAIN','IMPORTED')),
  http_status INTEGER, provider_code TEXT, error_code TEXT
);
CREATE UNIQUE INDEX catalog_one_automatic_per_day ON catalog_attempts(local_day) WHERE origin='automatic';
CREATE INDEX catalog_attempt_time ON catalog_attempts(reserved_at);
CREATE TABLE catalog_snapshots (
  id INTEGER PRIMARY KEY, fetched_at INTEGER NOT NULL, snapshot_json TEXT NOT NULL,
  origin TEXT NOT NULL CHECK(origin IN ('legacy','remote')),
  attempt_id TEXT REFERENCES catalog_attempts(id)
);
PRAGMA user_version=1;
