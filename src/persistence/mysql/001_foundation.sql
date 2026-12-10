-- Metadata only. Never insert source media, original scripts or SRT content.
-- Requires InnoDB, utf8mb4 and a MySQL/MariaDB version verified on the target host.
CREATE TABLE users (
  id CHAR(36) PRIMARY KEY,
  email VARCHAR(320) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  disabled_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  csrf_hash CHAR(64) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX sessions_user_expires (user_id, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE channels (
  id CHAR(36) PRIMARY KEY,
  slug VARCHAR(100) NOT NULL UNIQUE,
  display_name VARCHAR(150) NOT NULL,
  paused_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE channel_memberships (
  channel_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  role VARCHAR(16) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (channel_id, user_id),
  FOREIGN KEY (channel_id) REFERENCES channels(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE platform_accounts (
  id CHAR(36) PRIMARY KEY,
  channel_id CHAR(36) NOT NULL,
  platform VARCHAR(24) NOT NULL,
  remote_account_id VARCHAR(255) NOT NULL,
  verified_remote_id VARCHAR(255) NULL,
  oauth_status VARCHAR(24) NOT NULL DEFAULT 'missing',
  active BOOLEAN NOT NULL DEFAULT FALSE,
  paused_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL,
  UNIQUE KEY accounts_channel_remote (channel_id, platform, remote_account_id),
  UNIQUE KEY accounts_channel_id (channel_id, id),
  FOREIGN KEY (channel_id) REFERENCES channels(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE oauth_credentials (
  account_id CHAR(36) PRIMARY KEY,
  channel_id CHAR(36) NOT NULL,
  key_version SMALLINT UNSIGNED NOT NULL,
  ciphertext VARBINARY(8192) NOT NULL,
  iv VARBINARY(12) NOT NULL,
  auth_tag VARBINARY(16) NOT NULL,
  expires_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL,
  FOREIGN KEY (channel_id, account_id) REFERENCES platform_accounts(channel_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE publications (
  id CHAR(36) PRIMARY KEY,
  channel_id CHAR(36) NOT NULL,
  account_id CHAR(36) NOT NULL,
  platform VARCHAR(24) NOT NULL,
  format VARCHAR(24) NOT NULL,
  state VARCHAR(32) NOT NULL,
  idempotency_key CHAR(64) NOT NULL UNIQUE,
  proposed_at DATETIME(3) NULL,
  remote_id VARCHAR(255) NULL,
  remote_observed_at DATETIME(3) NULL,
  container_id VARCHAR(255) NULL,
  container_created_at DATETIME(3) NULL,
  container_expires_at DATETIME(3) NULL,
  transfer_session_expires_at DATETIME(3) NULL,
  version BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  UNIQUE KEY publications_channel_id (channel_id, id),
  INDEX publications_channel_state (channel_id, state, proposed_at),
  FOREIGN KEY (channel_id, account_id) REFERENCES platform_accounts(channel_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE publication_copy (
  publication_id CHAR(36) PRIMARY KEY,
  channel_id CHAR(36) NOT NULL,
  title VARCHAR(500) NULL,
  description TEXT NULL,
  hashtags TEXT NULL,
  language VARCHAR(12) NOT NULL DEFAULT 'es',
  approved_by CHAR(36) NULL,
  approved_at DATETIME(3) NULL,
  FOREIGN KEY (channel_id, publication_id) REFERENCES publications(channel_id, id),
  FOREIGN KEY (approved_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE publication_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  channel_id CHAR(36) NOT NULL,
  publication_id CHAR(36) NOT NULL,
  previous_state VARCHAR(32) NOT NULL,
  next_state VARCHAR(32) NOT NULL,
  remote_status VARCHAR(32) NULL,
  evidence_source VARCHAR(32) NULL,
  actor_id CHAR(36) NULL,
  occurred_at DATETIME(3) NOT NULL,
  FOREIGN KEY (channel_id, publication_id) REFERENCES publications(channel_id, id),
  INDEX events_publication (publication_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE jobs (
  id CHAR(36) PRIMARY KEY,
  channel_id CHAR(36) NOT NULL,
  publication_id CHAR(36) NOT NULL,
  kind VARCHAR(32) NOT NULL,
  generation INT UNSIGNED NOT NULL DEFAULT 0,
  state VARCHAR(24) NOT NULL,
  due_at DATETIME(3) NOT NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  lease_token CHAR(36) NULL UNIQUE,
  lease_expires_at DATETIME(3) NULL,
  last_error_code VARCHAR(64) NULL,
  remote_reference_id VARCHAR(255) NULL,
  created_at DATETIME(3) NOT NULL,
  UNIQUE KEY jobs_publication_kind_generation (publication_id, kind, generation),
  INDEX jobs_due (state, due_at),
  INDEX jobs_expired (state, lease_expires_at),
  FOREIGN KEY (channel_id, publication_id) REFERENCES publications(channel_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE capability_verifications (
  platform VARCHAR(24) NOT NULL,
  format VARCHAR(24) NOT NULL,
  action VARCHAR(32) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  transfer_method VARCHAR(24) NOT NULL DEFAULT 'manual',
  remote_scheduling BOOLEAN NOT NULL DEFAULT FALSE,
  local_cron_publishing BOOLEAN NOT NULL DEFAULT FALSE,
  api_version VARCHAR(80) NULL,
  verified_at DATETIME(3) NULL,
  source_url VARCHAR(1000) NULL,
  verified_by CHAR(36) NULL,
  PRIMARY KEY (platform, format, action),
  FOREIGN KEY (verified_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE ai_budgets (
  channel_id CHAR(36) NOT NULL,
  provider VARCHAR(24) NOT NULL,
  period_start DATETIME(3) NOT NULL,
  max_cost_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  reserved_cost_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  spent_cost_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_id, provider, period_start),
  FOREIGN KEY (channel_id) REFERENCES channels(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
