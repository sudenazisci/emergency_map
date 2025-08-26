
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS postgis_topology;


CREATE TABLE IF NOT EXISTS tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  api_key_hash   TEXT,
  api_key_salt   TEXT,
  api_key_prefix TEXT,
  is_active      boolean NOT NULL DEFAULT true,
  daily_limit    INT  NOT NULL DEFAULT 1000,
  daily_request_count INT NOT NULL DEFAULT 0,  -- << eklendi
  last_request_at TIMESTAMPTZ,                 -- << eklendi
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);



CREATE UNIQUE INDEX IF NOT EXISTS ux_tenants_key_prefix ON tenants(api_key_prefix);


CREATE TABLE IF NOT EXISTS incidents (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  message  TEXT,
  centroid geography(POINT,4326) NOT NULL,
  status   TEXT NOT NULL DEFAULT 'pending',
  confirmation_count INT NOT NULL DEFAULT 0,
  last_confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS reports (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  message  TEXT,
  location geography(POINT,4326) NOT NULL,
  incident_id BIGINT REFERENCES incidents(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_incidents_tenant_status ON incidents (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_centroid       ON incidents USING GIST (centroid);
CREATE INDEX IF NOT EXISTS idx_reports_location         ON reports  USING GIST (location);

CREATE TABLE IF NOT EXISTS request_events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ip INET NOT NULL,
  path TEXT,
  method TEXT,
  ts TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_request_events_tenant_ts ON request_events (tenant_id, ts);
