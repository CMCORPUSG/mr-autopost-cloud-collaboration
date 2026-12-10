-- MR AUTOPOST CLOUD — AI Intelligence Engine Persistence & Transactional Ledger
-- Compatible with MySQL 8.0+ and MariaDB 10.11+ (InnoDB, utf8mb4).
-- Metadata and encrypted credentials only. Never persist raw media, full scripts, or full SRTs.

CREATE TABLE IF NOT EXISTS ai_connections (
  connection_id VARCHAR(64) NOT NULL,
  instance_id VARCHAR(64) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  label VARCHAR(120) NOT NULL,
  auth_mode VARCHAR(24) NOT NULL,
  owner_label VARCHAR(120) NOT NULL DEFAULT 'owner',
  official_inference_authorized BOOLEAN NOT NULL DEFAULT FALSE,
  endpoint_url VARCHAR(512) NULL,
  capabilities_json TEXT NOT NULL,
  models_json TEXT NOT NULL,
  allowed_channels_json TEXT NULL,
  channel_scope VARCHAR(512) NOT NULL DEFAULT '*',
  quota_scope VARCHAR(24) NOT NULL DEFAULT 'independent',
  billing_project_id VARCHAR(128) NULL,
  daily_call_limit INT UNSIGNED NOT NULL DEFAULT 100,
  daily_token_limit BIGINT UNSIGNED NOT NULL DEFAULT 250000,
  max_budget_microusd BIGINT UNSIGNED NOT NULL DEFAULT 0,
  spend_authorized BOOLEAN NOT NULL DEFAULT FALSE,
  spend_consent_id VARCHAR(128) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  key_version SMALLINT UNSIGNED NULL,
  ciphertext VARBINARY(8192) NULL,
  iv VARBINARY(12) NULL,
  auth_tag VARBINARY(16) NULL,
  verified_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (instance_id, connection_id),
  INDEX ai_conn_instance_provider (instance_id, provider, status),
  INDEX ai_conn_billing_project (instance_id, billing_project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_quota_ledger (
  instance_id VARCHAR(64) NOT NULL,
  bucket_key VARCHAR(160) NOT NULL,
  period_day CHAR(10) NOT NULL,
  daily_call_limit INT UNSIGNED NOT NULL DEFAULT 100,
  daily_token_limit BIGINT UNSIGNED NOT NULL DEFAULT 250000,
  max_budget_microusd BIGINT UNSIGNED NOT NULL DEFAULT 0,
  calls_used INT UNSIGNED NOT NULL DEFAULT 0,
  calls_reserved INT UNSIGNED NOT NULL DEFAULT 0,
  tokens_used BIGINT UNSIGNED NOT NULL DEFAULT 0,
  tokens_reserved BIGINT UNSIGNED NOT NULL DEFAULT 0,
  spent_cost_microusd BIGINT UNSIGNED NOT NULL DEFAULT 0,
  reserved_cost_microusd BIGINT UNSIGNED NOT NULL DEFAULT 0,
  overrun_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (instance_id, bucket_key, period_day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_reservations (
  reservation_id CHAR(36) PRIMARY KEY,
  instance_id VARCHAR(64) NOT NULL,
  connection_id VARCHAR(64) NOT NULL,
  channel_id VARCHAR(64) NOT NULL,
  bucket_key VARCHAR(160) NOT NULL,
  period_day CHAR(10) NOT NULL,
  task_type VARCHAR(32) NOT NULL,
  estimated_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
  estimated_cost_microusd BIGINT UNSIGNED NOT NULL DEFAULT 0,
  actual_tokens BIGINT UNSIGNED NULL,
  actual_cost_microusd BIGINT UNSIGNED NULL,
  status VARCHAR(24) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  INDEX ai_res_expiry (status, expires_at),
  INDEX ai_res_channel (instance_id, channel_id, created_at),
  FOREIGN KEY (instance_id, connection_id) REFERENCES ai_connections(instance_id, connection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_inference_cache (
  instance_id VARCHAR(64) NOT NULL,
  channel_id VARCHAR(64) NOT NULL,
  task_type VARCHAR(32) NOT NULL,
  source_digest CHAR(64) NOT NULL,
  result_json MEDIUMTEXT NOT NULL,
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NULL,
  PRIMARY KEY (instance_id, channel_id, task_type, source_digest),
  INDEX ai_cache_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS channel_metric_snapshots (
  id CHAR(36) PRIMARY KEY,
  instance_id VARCHAR(64) NOT NULL,
  channel_id VARCHAR(64) NOT NULL,
  publication_id VARCHAR(128) NOT NULL,
  platform VARCHAR(24) NOT NULL,
  format VARCHAR(24) NOT NULL,
  window_key VARCHAR(8) NOT NULL,
  topic VARCHAR(120) NOT NULL DEFAULT 'general',
  data_origin VARCHAR(24) NOT NULL DEFAULT 'official_api',
  traffic_type VARCHAR(24) NOT NULL DEFAULT 'organic',
  is_final BOOLEAN NOT NULL DEFAULT TRUE,
  views BIGINT UNSIGNED NULL,
  reach BIGINT UNSIGNED NULL,
  retention_pct DECIMAL(6,2) NULL,
  interactions BIGINT UNSIGNED NULL,
  followers_delta INT NULL,
  published_hour_utc TINYINT UNSIGNED NULL,
  observed_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX cms_channel_lookup (instance_id, channel_id, platform, format, window_key, observed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS editorial_memory_entries (
  entry_id CHAR(36) PRIMARY KEY,
  instance_id VARCHAR(64) NOT NULL,
  channel_id VARCHAR(64) NOT NULL,
  platform VARCHAR(24) NOT NULL,
  format VARCHAR(24) NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  supersedes_id CHAR(36) NULL,
  summary TEXT NOT NULL,
  evidence_kind VARCHAR(32) NOT NULL,
  sample_size INT UNSIGNED NOT NULL DEFAULT 0,
  source VARCHAR(120) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  recency_weight DECIMAL(4,2) NOT NULL DEFAULT 1.00,
  review_note TEXT NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX eme_channel_scope (instance_id, channel_id, platform, format, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS editorial_experiments (
  experiment_id CHAR(36) PRIMARY KEY,
  instance_id VARCHAR(64) NOT NULL,
  channel_id VARCHAR(64) NOT NULL,
  platform VARCHAR(24) NOT NULL,
  format VARCHAR(24) NOT NULL,
  hypothesis TEXT NOT NULL,
  primary_metric VARCHAR(64) NOT NULL,
  evaluation_criteria TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'awaiting_approval',
  approved_by VARCHAR(64) NULL,
  approved_at DATETIME(3) NULL,
  result_summary TEXT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  INDEX eexp_channel_status (instance_id, channel_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS editorial_calendar_items (
  item_id VARCHAR(64) NOT NULL,
  instance_id VARCHAR(64) NOT NULL,
  channel_id VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  format VARCHAR(24) NOT NULL,
  scheduled_date CHAR(10) NOT NULL,
  scheduled_at_utc DATETIME(3) NULL,
  selected_platforms_json TEXT NOT NULL,
  platform_states_json TEXT NOT NULL,
  state VARCHAR(32) NOT NULL DEFAULT 'prepared',
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (instance_id, channel_id, item_id),
  INDEX ecal_channel_date (instance_id, channel_id, scheduled_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
