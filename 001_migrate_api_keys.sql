
CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS api_key_hash TEXT,
  ADD COLUMN IF NOT EXISTS api_key_salt TEXT,
  ADD COLUMN IF NOT EXISTS api_key_prefix TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS last_request_date DATE DEFAULT CURRENT_DATE;


DECLARE
  r RECORD;
  salt TEXT;
  new_hash TEXT;
  prefix TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='tenants' AND column_name='api_key') THEN

    FOR r IN SELECT id, api_key FROM tenants WHERE api_key IS NOT NULL LOOP
      salt := encode(gen_random_bytes(16), 'hex');
     
      prefix := substring(encode(digest(r.api_key, 'sha256'), 'hex') for 10);
    
      new_hash := encode(digest(decode(salt, 'hex') || r.api_key, 'sha256'), 'hex');

      UPDATE tenants
         SET api_key_hash = new_hash,
             api_key_salt = salt,
             api_key_prefix = prefix
       WHERE id = r.id;
    END LOOP;

    
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='tenants' AND column_name='request_count_30d') THEN
    ALTER TABLE tenants RENAME COLUMN request_count_30d TO daily_request_count;
  END IF;
END $$;

ALTER TABLE tenants
  ALTER COLUMN daily_request_count SET DEFAULT 0,
  ALTER COLUMN daily_limit SET DEFAULT 1000;

ALTER TABLE incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports   ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename='incidents' AND policyname='p_incidents_isolation'
  ) THEN
    CREATE POLICY p_incidents_isolation ON incidents
      USING (tenant_id::text = current_setting('app.current_tenant', true));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename='reports' AND policyname='p_reports_isolation'
  ) THEN
    CREATE POLICY p_reports_isolation ON reports
      USING (tenant_id::text = current_setting('app.current_tenant', true));
  END IF;
END $$;

ALTER TABLE incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports   ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename='incidents' AND policyname='p_incidents_isolation'
  ) THEN
    CREATE POLICY p_incidents_isolation ON incidents
      USING (tenant_id::text = current_setting('app.current_tenant', true));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename='reports' AND policyname='p_reports_isolation'
  ) THEN
    CREATE POLICY p_reports_isolation ON reports
      USING (tenant_id::text = current_setting('app.current_tenant', true));
  END IF;
END $$;
