ALTER TABLE api_hub_secrets ADD COLUMN integration TEXT NOT NULL DEFAULT 'Outra';
ALTER TABLE api_hub_secrets ADD COLUMN verified_at TEXT;
ALTER TABLE api_hub_secrets ADD COLUMN verified_by TEXT REFERENCES users(id) ON DELETE SET NULL;

UPDATE api_hub_secrets SET integration = CASE name
  WHEN 'ZAPI_INSTANCE_ID' THEN 'Z-API'
  WHEN 'ZAPI_INSTANCE_TOKEN' THEN 'Z-API'
  WHEN 'ZAPI_CLIENT_TOKEN' THEN 'Z-API'
  WHEN 'ZAPI_WEBHOOK_TOKEN' THEN 'Z-API'
  WHEN 'ZAPI_INSTANCE_2_ID' THEN 'Z-API'
  WHEN 'ZAPI_INSTANCE_2_TOKEN' THEN 'Z-API'
  ELSE integration
END;

CREATE INDEX IF NOT EXISTS idx_api_hub_secrets_integration_updated
  ON api_hub_secrets(integration, updated_at DESC);
