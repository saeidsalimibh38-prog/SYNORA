-- SYNORA independent runtime storage adapters.
CREATE TABLE IF NOT EXISTS synora_kv (
  key TEXT PRIMARY KEY,
  value_type TEXT NOT NULL CHECK (value_type IN ('text','binary')),
  value_text TEXT,
  value_bytes BYTEA,
  s3_key TEXT,
  expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS synora_kv_expiry_idx ON synora_kv(expires_at);
CREATE INDEX IF NOT EXISTS synora_kv_prefix_idx ON synora_kv(key text_pattern_ops);

CREATE TABLE IF NOT EXISTS synora_durable_state (
  scope_key TEXT NOT NULL,
  state_key TEXT NOT NULL,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(scope_key, state_key)
);

CREATE TABLE IF NOT EXISTS synora_rate_limits (
  rate_key TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL
);
