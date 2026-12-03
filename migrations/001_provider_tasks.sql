-- SYNORA independent provider conversation storage.
-- The Node runtime also runs this idempotently at startup; keep this migration
-- for managed database provisioning and repeatable deployments.

CREATE TABLE IF NOT EXISTS synora_provider_tasks (
  task_id VARCHAR(22) PRIMARY KEY,
  provider_id VARCHAR(20) NOT NULL CHECK (provider_id IN ('gemini', 'openrouter')),
  model_id VARCHAR(180),
  interaction_id TEXT,
  messages JSONB NOT NULL DEFAULT '[]'::jsonb,
  answer TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS synora_provider_tasks_updated_at_idx
  ON synora_provider_tasks (updated_at DESC);
