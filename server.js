const http = require("http");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const dotenv = require("dotenv");
const { Pool } = require("pg");
const crypto = require("crypto");
const Joi = require("joi");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");


dotenv.config();

function sha256Hex(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function makeSaltHex(bytes = 16) { return crypto.randomBytes(bytes).toString('hex'); }
function apiKeyPrefix(apiKey) { return sha256Hex(apiKey).slice(0, 10); }
function hashApiKeyWithSalt(apiKey, saltHex) {
  const salted = Buffer.concat([Buffer.from(saltHex, 'hex'), Buffer.from(apiKey)]);
  return sha256Hex(salted);
}
function makeNewApiKey() { return 'sk_' + crypto.randomBytes(24).toString('hex'); }


function signJwt(userId, tenantId) {
  return jwt.sign(
    { sub: userId, tid: tenantId },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES || "7d" }
  );
}

async function jwtAuth(req, res, next) {
  const auth = req.header("authorization") || "";
  if (!auth.toLowerCase().startsWith("bearer ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const token = auth.slice(7).trim();
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { rows } = await pool.query(
      `SELECT u.id AS user_id, u.email, u.role, u.is_active,
              t.id AS tenant_id, t.name AS tenant_name, t.is_active AS tenant_active
         FROM users u
         JOIN tenants t ON t.id = u.tenant_id
        WHERE u.id = $1
        LIMIT 1`,
      [decoded.sub]
    );
    if (!rows.length || !rows[0].is_active || !rows[0].tenant_active) {
      return res.status(403).json({ error: "Forbidden" });
    }
    req.user = {
      id: rows[0].user_id,
      email: rows[0].email,
      role: rows[0].role,
    };
    req.tenant = { id: rows[0].tenant_id, name: rows[0].tenant_name };
    next();
  } catch (e) {
    return res.status(401).json({ error: "Invalid token" });
  }
}

const app = express();

const PORT = process.env.PORT || 5000;

const server = http.createServer(app);
const { Server } = require("socket.io");
const io = new Server(server, { cors: { origin: "*" } });
app.use(cors());
app.use(helmet({
    contentSecurityPolicy: {
        useDefaults: true,
        directives: {
            "default-src": ["'self'"],
            "script-src": [
                "'self'",
                "https://unpkg.com",
                "https://cdn.socket.io"
            ],
            "style-src": [
                "'self'",
                "'unsafe-inline'",
                "https://unpkg.com"
            ],
            "img-src": [
                "'self'",
                "data:",
                "https://*.tile.openstreetmap.org"
            ],
            "connect-src": [
                "'self'",
                "http://localhost:5000",
                "ws://localhost:5000",
                "wss://localhost:5000"
            ],
            "font-src": ["'self'"]
        }
    },
    crossOriginOpenerPolicy: { policy: "same-origin" },
    crossOriginEmbedderPolicy: false
}));
app.use(express.json());
const path = require("path");


app.get("/", (req, res) => {
  res.redirect("/dev-dashboard.html");
});


app.use(express.static(path.join(__dirname, "public"), { index: false }));


app.get("/app", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const signupSchema = Joi.object({
  tenant_name: Joi.string().min(2).max(80).required(),
  email: Joi.string().email().required(),
  password: Joi.string().min(8).max(128).required()
});
app.post("/auth/signup", async (req, res) => {
  const v = signupSchema.validate(req.body);
  if (v.error) return res.status(400).json({ error: v.error.message });

  const { tenant_name, email, password } = v.value;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    
    const firstKey = makeNewApiKey();
    const salt = makeSaltHex(16);
    const hash = hashApiKeyWithSalt(firstKey, salt);
    const prefix = apiKeyPrefix(firstKey);

    const tIns = await client.query(
      `INSERT INTO tenants (name, api_key_hash, api_key_salt, api_key_prefix)
       VALUES ($1,$2,$3,$4)
       RETURNING id, name, created_at`,
      [tenant_name.trim(), hash, salt, prefix]
    );
    const tenantId = tIns.rows[0].id;

    const passHash = await bcrypt.hash(password, 10);
    const uIns = await client.query(
      `INSERT INTO users (tenant_id, email, password_hash, role)
       VALUES ($1,$2,$3,'owner')
       RETURNING id, email, created_at`,
      [tenantId, email, passHash]
    );

    await client.query("COMMIT");

    const token = signJwt(uIns.rows[0].id, tenantId);

    return res.status(201).json({
      token,
      tenant: { id: tenantId, name: tIns.rows[0].name, created_at: tIns.rows[0].created_at },
      first_api_key: firstKey
    });
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    if (String(e.message).includes("users_email_unique")) {
      return res.status(409).json({ error: "Email already registered" });
    }
    console.error("signup error:", e);
    return res.status(500).json({ error: "Signup failed" });
  } finally {
    client.release();
  }
});
const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required()
});

app.post("/auth/login", async (req, res) => {
  const v = loginSchema.validate(req.body);
  if (v.error) return res.status(400).json({ error: v.error.message });

  const { email, password } = v.value;
  const { rows } = await pool.query(
    `SELECT u.id, u.password_hash, u.is_active, u.tenant_id,
            t.is_active AS tenant_active
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
      WHERE lower(u.email) = lower($1)
      LIMIT 1`,
    [email]
  );
  if (!rows.length || !rows[0].is_active || !rows[0].tenant_active) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const ok = await bcrypt.compare(password, rows[0].password_hash);
  if (!ok) return res.status(401).json({ error: "Invalid credentials" });

  const token = signJwt(rows[0].id, rows[0].tenant_id);
  return res.json({ token });
});

app.get("/v1/dev/dashboard", jwtAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, is_active, created_at, daily_request_count, daily_limit, last_request_at
         FROM tenants WHERE id = $1`,
      [req.tenant.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Tenant not found" });
    res.json({ tenant: rows[0] });
  } catch (e) {
    console.error("dev dashboard error:", e);
    res.status(500).json({ error: "Failed to fetch" });
  }
});

app.post("/v1/dev/refresh-key", jwtAuth, async (req, res) => {
  try {
    const newKey = makeNewApiKey();
    const newSalt = makeSaltHex(16);
    const newHash = hashApiKeyWithSalt(newKey, newSalt);
    const newPref = apiKeyPrefix(newKey);
    await pool.query(
      `UPDATE tenants SET api_key_hash=$1, api_key_salt=$2, api_key_prefix=$3 WHERE id=$4`,
      [newHash, newSalt, newPref, req.tenant.id]
    );
    return res.json({ new_api_key: newKey });
  } catch (e) {
    console.error("dev refresh-key error:", e);
    res.status(500).json({ error: "Failed to refresh key" });
  }
});


const pool = new Pool({ connectionString: process.env.DATABASE_URL });


const RADIUS = parseInt(process.env.CLUSTER_RADIUS_METERS || "150", 10);
const THRESHOLD = parseInt(process.env.CONFIRMATION_THRESHOLD || "3", 10);
const WINDOW_MIN = parseInt(process.env.TIME_WINDOW_MINUTES || "30", 10);
const TTL_MIN = parseInt(process.env.INCIDENT_TTL_MINUTES || "120", 10);


async function ensureSchema() {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        try { await client.query(`CREATE EXTENSION IF NOT EXISTS postgis;`); } catch {}
        try { await client.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`); } catch {}

        await client.query(`
  CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    -- hashed key alanları
    api_key_hash TEXT NOT NULL,
    api_key_salt TEXT NOT NULL,
    api_key_prefix TEXT UNIQUE NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT now(),
    daily_request_count INTEGER DEFAULT 0,
    last_request_date DATE DEFAULT CURRENT_DATE,
    last_request_at TIMESTAMPTZ DEFAULT now(),
    daily_limit INTEGER DEFAULT 1000
  );
`);
try { await client.query(`CREATE EXTENSION IF NOT EXISTS citext;`); } catch {}

await client.query(`
  CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    email CITEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT DEFAULT 'owner',
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT now()
  );
`);

await client.query(`
  CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_lower
  ON users ((lower(email)));
`);



        await client.query(`
      CREATE TABLE IF NOT EXISTS incidents (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        message TEXT,
        centroid GEOGRAPHY(POINT,4326) NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','confirmed','resolved')),
        confirmation_count INTEGER NOT NULL DEFAULT 1,
        last_confirmed_at TIMESTAMPTZ DEFAULT now(),
        created_at TIMESTAMPTZ DEFAULT now(),
        expires_at TIMESTAMPTZ
      );
    `);
        await client.query(
            `CREATE INDEX IF NOT EXISTS idx_incidents_centroid_gix ON incidents USING GIST (centroid);`
        );
        await client.query(
            `CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);`
        );

        await client.query(`
      CREATE TABLE IF NOT EXISTS reports (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
        incident_id UUID REFERENCES incidents(id) ON DELETE SET NULL,
        category TEXT NOT NULL,
        message TEXT,
        location GEOGRAPHY(POINT,4326) NOT NULL,
        created_at TIMESTAMPTZ DEFAULT now()
      );
    `);
        await client.query(
            `CREATE INDEX IF NOT EXISTS idx_reports_location_gix ON reports USING GIST (location);`
        );
        await client.query(
            `CREATE INDEX IF NOT EXISTS idx_reports_category ON reports(category);`
        );
        await client.query(`
  CREATE TABLE IF NOT EXISTS request_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    ip TEXT,
    ts TIMESTAMPTZ DEFAULT now()
  );
`);
await client.query(`
  CREATE INDEX IF NOT EXISTS idx_request_events_tenant_ts
  ON request_events (tenant_id, ts);
`);


        await client.query("COMMIT");
    } catch (e) {
        await client.query("ROLLBACK");
        console.error("Schema error:", e.message);
        throw e;
    } finally {
        client.release();
    }
}


async function ensureDefaultTenant() {
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS c FROM tenants;`);
    if (rows[0].c === 0) {
       const apiKey = makeNewApiKey();
const salt   = makeSaltHex(16);
const hash   = hashApiKeyWithSalt(apiKey, salt);
const prefix = apiKeyPrefix(apiKey);

await pool.query(
  `INSERT INTO tenants (name, api_key_hash, api_key_salt, api_key_prefix)
   VALUES ($1,$2,$3,$4)`,
  ["default", hash, salt, prefix]
);
    }
}


async function findTenantByApiKey(apiKey) {
  const prefix = apiKeyPrefix(apiKey);
  const { rows } = await pool.query(
    `SELECT * FROM tenants WHERE api_key_prefix = $1 AND is_active = true`,
    [prefix]
  );
  if (rows.length === 0) return null;
  const t = rows[0];
  const recomputed = hashApiKeyWithSalt(apiKey, t.api_key_salt);
  try {
    if (Buffer.from(recomputed, 'hex').equals(Buffer.from(t.api_key_hash, 'hex'))) return t;
  } catch (_) {}
  return null;
}

const MINUTE_LIMIT = Number(process.env.MINUTE_LIMIT || 60);
async function tenantAuth(req, res, next){
  try {
    const auth = req.header('authorization') || '';
    const xkey = req.header('x-api-key') || '';
    console.log('[tenantAuth] hasBearer:', auth.toLowerCase().startsWith('bearer '), 'hasXKey:', !!xkey);

    if (auth.toLowerCase().startsWith('bearer ')) {
      const token = auth.slice(7).trim();
      const decoded = jwt.verify(token, process.env.JWT_SECRET); // SECRET aynı olmalı!
      const { rows } = await pool.query(
        `SELECT u.id AS user_id, u.email, u.is_active,
                t.id AS tenant_id, t.name AS tenant_name, t.is_active AS tenant_active
           FROM users u JOIN tenants t ON t.id = u.tenant_id
          WHERE u.id=$1 LIMIT 1`,
        [decoded.sub]
      );
      if (!rows.length || !rows[0].is_active || !rows[0].tenant_active) {
        return res.status(403).json({ error: "Forbidden" });
      }
      req.user   = { id: rows[0].user_id, email: rows[0].email };
      req.tenant = { id: rows[0].tenant_id, name: rows[0].tenant_name };


      await pool.query(`SELECT set_config('app.current_tenant', $1, true)`, [req.tenant.id]);
      return next();
    }

    if (xkey) {
      const tenant = await findTenantByApiKey(xkey);
      if (!tenant) return res.status(401).json({ error: "Invalid API key" });

      req.tenant = { id: tenant.id, name: tenant.name };
      await pool.query(`SELECT set_config('app.current_tenant', $1, true)`, [req.tenant.id]);
      return next();
    }

    return res.status(401).json({ error: "Unauthorized" });

  } catch (e) {
    console.error("tenantAuth error:", e);
    return res.status(401).json({ error: "Unauthorized" });
  }
}
const RL_EXEMPT = new Set([
  '/v1/incidents/near',        
]);

function countRequestAsync({ tenantId, ip, path, method }) {
  pool.query(
    `INSERT INTO request_events (tenant_id, ip, path, method) VALUES ($1,$2,$3,$4)`,
    [tenantId, ip, path, method]
  ).catch(e => console.error('rl insert error:', e.message));
}

async function enforceRateLimits(req, res, next) {
  const tenantId = req?.tenant?.id;
  if (!tenantId) return res.status(401).json({ error: 'unauthorized' });

  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim() || '0.0.0.0';
  const windowMin = Number(process.env.WINDOW_MIN || 10);
  const fallbackLimit = Number(process.env.DAILY_LIMIT || 1000);

  try {
    const { rows } = await pool.query(
      `SELECT COALESCE(daily_limit, $2)::int AS limit FROM tenants WHERE id=$1`,
      [tenantId, fallbackLimit]
    );
    let limit = rows[0]?.limit ?? fallbackLimit;

    if (req.path === '/v1/incidents/near') limit = Math.max(limit, 10000);

    const { rows: [c] } = await pool.query(
      `SELECT COUNT(*)::int AS cnt
         FROM request_events
        WHERE tenant_id=$1
          AND ts > now() - ($2::text || ' minutes')::interval`,
      [tenantId, String(windowMin)]
    );

    if ((c?.cnt ?? 0) >= limit) {
      return res.status(429).json({ error: 'rate_limited' });
    }

    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        countRequestAsync({ tenantId, ip, path: req.path, method: req.method });
      }
    });

    return next();
  } catch (e) {
    console.error('Rate limit error:', e);
    return res.status(429).json({ error: 'rate_limit_internal' });
  }
}

app.post("/v1/admin/tenants", async (req, res) => {
  try {
    if (req.header("x-admin-secret") !== process.env.ADMIN_SECRET) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const name = (req.body && req.body.name ? String(req.body.name) : "").trim();
    if (!name) return res.status(400).json({ error: "name required" });

    const apiKey = makeNewApiKey();           
    const salt   = makeSaltHex(16);           
    const hash   = hashApiKeyWithSalt(apiKey, salt); 
    const prefix = apiKeyPrefix(apiKey);     

    
    const { rows } = await pool.query(
      `INSERT INTO tenants (name, api_key_hash, api_key_salt, api_key_prefix)
       VALUES ($1,$2,$3,$4)
       RETURNING id, created_at`,
      [name, hash, salt, prefix]
    );

    
    return res.status(201).json({
      id: rows[0].id,
      api_key: apiKey,
      created_at: rows[0].created_at
    });
  } catch (err) {
    console.error("admin/tenants error:", err);
    return res.status(500).json({ error: "Create tenant failed" });
  }
});


const reportSchema = Joi.object({
    category: Joi.string()
        .valid("traffic_accident", "fire", "flood", "earthquake", "other")
        .required(),
    message: Joi.string().allow("", null),
    lat: Joi.number().min(-90).max(90).required(),
    lng: Joi.number().min(-180).max(180).required(),
});


async function readIncidentPublic(client, id) {
    const { rows } = await client.query(
        `SELECT 
        id, tenant_id, category, message, status, confirmation_count, last_confirmed_at, created_at, expires_at,
        ST_X((centroid)::geometry) AS lng,
        ST_Y((centroid)::geometry) AS lat
      FROM incidents WHERE id=$1`, [id]
    );
    return rows[0];
}


app.post("/v1/report", tenantAuth, enforceRateLimits, async (req,res)=> {
  const v = reportSchema.validate(req.body);
  if (v.error) return res.status(400).json({ error: v.error.message });

  const { category, message, lat, lng } = v.value;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

   
    await client.query(
      `SELECT set_config('app.current_tenant', $1, true)`,
      [String(req.tenant.id)]
    );

    const repIns = await client.query(
      `INSERT INTO reports (tenant_id, category, message, location)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4,$5),4326)::geography)
       RETURNING id, created_at`,
      [req.tenant.id, category, message || null, lng, lat]
    );

    const cand = await client.query(
      `SELECT id, confirmation_count, status,
              ST_Distance(centroid, ST_SetSRID(ST_MakePoint($3,$4),4326)::geography) AS dist
         FROM incidents
        WHERE tenant_id=$1
          AND category=$2
          AND status IN ('pending','confirmed')
          AND created_at > now() - ($6::text || ' minutes')::interval
          AND ST_DWithin(centroid, ST_SetSRID(ST_MakePoint($3,$4),4326)::geography, $5)
        ORDER BY dist ASC
        LIMIT 1`,
      [req.tenant.id, category, lng, lat, RADIUS, WINDOW_MIN]
    );

    let incidentId;

    if (cand.rowCount > 0) {
      const upd = await client.query(
        `UPDATE incidents
            SET confirmation_count = confirmation_count + 1,
                last_confirmed_at = now(),
                expires_at = now() + ($2::text || ' minutes')::interval,
                status = CASE
                           WHEN confirmation_count + 1 >= $3 THEN 'confirmed'
                           ELSE status
                         END
          WHERE id = $1
          RETURNING id`,
        [cand.rows[0].id, TTL_MIN, THRESHOLD]
      );
      incidentId = upd.rows[0].id;
    } else {
      const ins = await client.query(
        `INSERT INTO incidents
           (tenant_id, category, message, centroid, status, confirmation_count, last_confirmed_at, expires_at)
         VALUES
           ($1, $2, $3, ST_SetSRID(ST_MakePoint($4,$5),4326)::geography, 'pending', 1, now(),
            now() + ($6::text || ' minutes')::interval)
         RETURNING id`,
        [req.tenant.id, category, message || null, lng, lat, TTL_MIN]
      );
      incidentId = ins.rows[0].id;
    }

    await client.query(`UPDATE reports SET incident_id=$1 WHERE id=$2`, [
      incidentId,
      repIns.rows[0].id,
    ]);

    const incident = await readIncidentPublic(client, incidentId);

    await client.query("COMMIT");

    io.to(`tenant:${req.tenant.id}`).emit("incident:update", incident);
    broadcastSSE(incident, req.tenant.id);

    return res.json({ ok: true, incident });
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("report error:", e);
    return res.status(500).json({ error: e.message, code: e.code, detail: e.detail });
  } finally {
    client.release();
  }
});

app.get("/v1/incidents/near", tenantAuth, enforceRateLimits, async (req, res) => {
  try {
    const lat    = parseFloat(req.query.lat);
    const lng    = parseFloat(req.query.lng);
    const radius = parseInt(req.query.radius || RADIUS, 10);
    const status = (req.query.status || "confirmed").trim();

    if (!(Number.isFinite(lat) && Number.isFinite(lng))) {
      return res.status(400).json({ error: "lat,lng required" });
    }
    if (!["pending", "confirmed", "resolved", "any"].includes(status)) {
      return res.status(400).json({ error: "invalid status" });
    }
    if (status === "any") {
      const { rows } = await pool.query(
        `
        SELECT id, category, message, status, confirmation_count,
               last_confirmed_at, created_at,
               ST_X((centroid)::geometry) AS lng,
               ST_Y((centroid)::geometry) AS lat
          FROM incidents
         WHERE tenant_id = $1
           AND status IN ('pending','confirmed','resolved')
           AND ST_DWithin(
                 centroid,
                 ST_SetSRID(ST_MakePoint($2,$3),4326)::geography,
                 $4
               )
         ORDER BY created_at DESC
         LIMIT 200
        `,
        [req.tenant.id, lng, lat, radius]
      );
      return res.json({ ok: true, incidents: rows });
    } else {
      const { rows } = await pool.query(
        `
        SELECT id, category, message, status, confirmation_count,
               last_confirmed_at, created_at,
               ST_X((centroid)::geometry) AS lng,
               ST_Y((centroid)::geometry) AS lat
          FROM incidents
         WHERE tenant_id = $1
           AND status    = $5
           AND ST_DWithin(
                 centroid,
                 ST_SetSRID(ST_MakePoint($2,$3),4326)::geography,
                 $4
               )
         ORDER BY created_at DESC
         LIMIT 200
        `,
        [req.tenant.id, lng, lat, radius, status]
      );
      return res.json({ ok: true, incidents: rows });
    }
  } catch (e) {
    console.error("near error:", e);
    return res.status(500).json({ error: "internal_error" });
  }
});




setInterval(async() => {
    try {
        await pool.query(
            `UPDATE incidents
                SET status='resolved'
              WHERE status <> 'resolved'
                AND now() > COALESCE(last_confirmed_at, created_at) + ($1::text || ' minutes')::interval`,
            [TTL_MIN]
        );

        await pool.query(
            `DELETE FROM incidents
              WHERE status='resolved' AND now() - created_at > interval '7 days'`
        );
    } catch (e) {
        console.error("cleanup error:", e.message);
    }
}, 60000);


const sseClients = new Set();

function broadcastSSE(incident, tenantId) {
    const data = `data: ${JSON.stringify(incident)}\n\n`;
    for (const res of sseClients) {
        if (res.tenantId === tenantId) { // Sadece ilgili müşteriye gönder
            res.write(data);
        }
    }
}
app.get ("/v1/stream", tenantAuth, (req,res)=> {
    res.set({
        "Cache-Control": "no-cache",
        "Content-Type": "text/event-stream",
        Connection: "keep-alive",
    });
    res.flushHeaders();
    res.write("retry: 10000\n\n");
    res.tenantId = req.tenant.id;
sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
});


io.on("connection", (socket) => {
  console.log("Bir kullanıcı bağlandı:", socket.id);

  socket.on("auth", async (credential) => {
    try {
      let tenantId = null;

      
      if (typeof credential === 'string' && credential.startsWith('sk_')) {
        const t = await findTenantByApiKey(credential); 
        if (t && t.is_active) tenantId = t.id;
      }
      else if (typeof credential === 'string') {
        try {
          const decoded = jwt.verify(credential, process.env.JWT_SECRET);
          const { rows } = await pool.query(
            `SELECT u.id AS user_id, u.is_active, t.id AS tenant_id, t.is_active AS tenant_active
               FROM users u JOIN tenants t ON t.id=u.tenant_id
              WHERE u.id=$1 LIMIT 1`,
            [decoded.sub]
          );
          if (rows.length && rows[0].is_active && rows[0].tenant_active) {
            tenantId = rows[0].tenant_id;
          }
        } catch {  }
      }

      if (tenantId) {
        socket.join(`tenant:${tenantId}`);
        console.log(`Socket ${socket.id} tenant:${tenantId} odasına katıldı.`);
      } else {
        socket.disconnect(true);
      }
    } catch (err) {
      console.error('Socket authentication error:', err);
      socket.disconnect(true);
    }
  });

  socket.on("disconnect", () => {
    console.log("Bir kullanıcı ayrıldı:", socket.id);
  });
});



app.get("/health", (req, res) => res.json({ ok: true }));


(async() => {
    await ensureSchema();
    await ensureDefaultTenant();

    const PORT = process.env.PORT || 5000;
    server.listen(PORT, () => {
        console.log(`✅ Server listening at http://localhost:${PORT}`);
    });
})();
