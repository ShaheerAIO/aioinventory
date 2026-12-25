/**
 * index.js — the AIO Inventory server for AWS: serves the web app, the data API
 * that replaced Firestore, live updates, uploaded documents, and the endpoints
 * that were Firebase Cloud Functions (under /fn/<name>).
 *
 * Environment:
 *   DATABASE_URL            Postgres connection string, or the standard PGHOST/PGUSER/PGPASSWORD/PGDATABASE
 *   DB_SSL_CA               path to a CA bundle: connect with TLS, verifying the server (RDS)
 *   PORT                    default 8080
 *   APP_ENV                 production | stage | preview | local — anything but production shows a banner
 *   AUTH_MODE               cognito (default) | dev (local only) | off (nobody can sign in yet)
 *                           | password (the stage site: one super admin; refused when APP_ENV=production)
 *   COGNITO_USER_POOL_ID, COGNITO_CLIENT_ID, COGNITO_DOMAIN, COGNITO_IDP_NAME, BREAKGLASS_USERNAME
 *   STAGE_LOGIN_USERNAME, STAGE_LOGIN_PASSWORD   the AUTH_MODE=password login; password 16+ characters
 *   HUBSPOT_SYNC_ENABLED=1  run the nightly HubSpot sync here (leave off while Firebase still runs it)
 *   plus the functions' secrets: HUBSPOT_TOKEN, MANUAL_TRIGGER_KEY, METRICS_KEY, ANTHROPIC_API_KEY,
 *   AIO_DASHBOARD_USERNAME, AIO_DASHBOARD_PASSWORD, UNIFI_API_KEY
 *   MDM_API_KEY             read-only key for the MDM team's /mdm/v1 API
 */
const path = require('path');
const express = require('express');
const { Pool, Client } = require('pg');
const { createStore, APPEND_FIELDS, RECORD_FIELDS } = require('./store');
const { createAuth } = require('./auth');
const R = require('./rules');
const { loadFunctions } = require('./functions-shim');
const { createMdmApi } = require('./mdm-api');

const ROOT = path.join(__dirname, '..');

// Connection settings shared by the pool and the LISTEN connection
function dbConfig(env) {
  const cfg = env.DATABASE_URL ? { connectionString: env.DATABASE_URL } : {};   // else pg reads PGHOST etc.
  if (env.DB_SSL_CA) cfg.ssl = { ca: require('fs').readFileSync(env.DB_SSL_CA, 'utf8'), rejectUnauthorized: true };
  return cfg;
}
const MAX_UPLOAD = 25 * 1024 * 1024;

// ── Password sign-in (AUTH_MODE=password only) ──────────────────────────────
const LOGIN_FAILURES = 10, LOGIN_WINDOW = 15 * 60 * 1000, LOGIN_ADDRESSES = 10000;

function loginRoute(auth) {
  const failures = new Map();   // address → { n, until }, oldest window first

  // The load balancer appends the address it saw to X-Forwarded-For, so only the last
  // entry can be trusted; the caller can write anything before it (and so set req.ip).
  const clientAddress = req => (req.get('X-Forwarded-For') || '').split(',').pop().trim() || req.socket.remoteAddress;

  return (req, res) => {
    const now = Date.now();
    for (const [a, f] of failures) { if (f.until > now) break; failures.delete(a); }

    const address = clientAddress(req);
    const seen = failures.get(address);
    if (seen && seen.n >= LOGIN_FAILURES) {
      res.set('Retry-After', String(Math.ceil((seen.until - now) / 1000)));
      return res.status(429).json({ error: 'Too many attempts' });
    }
    const { username, password } = req.body || {};
    const session = auth.login(username, password);
    if (session) return res.json(session);

    if (seen) seen.n++;
    else {
      if (failures.size >= LOGIN_ADDRESSES) failures.delete(failures.keys().next().value);
      failures.set(address, { n: 1, until: now + LOGIN_WINDOW });
    }
    res.status(401).json({ error: 'Wrong username or password' });
  };
}

function createApp({ store, auth, functions, env = process.env, events }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  app.get('/healthz', (req, res) => res.send('ok'));

  // One CloudWatch line per request to the API, functions, MDM API and files (not the page's
  // static files). No query strings (hubspotSyncManual's key rides there) and no file tokens.
  const who = auth.mode === 'password' ? 'uid' : 'email';   // the stage email contains the login's username
  app.use((req, res, next) => {
    const m = /^\/(api|fn|mdm|files)\//.exec(req.path);
    if (!m) return next();
    const t = Date.now();
    const where = m[1] === 'files' ? '/files/…' : req.path;
    res.on('close', () => console.log(
      `${req.method} ${where} ${res.statusCode} ${Date.now() - t}ms ${req.ident ? req.ident[who] : '-'}`));
    next();
  });

  // ── The web app: only these paths are public ───────────────────────────
  app.get('/', (req, res) => res.sendFile(path.join(ROOT, 'index.html')));
  for (const dir of ['js', 'css', 'assets']) app.use('/' + dir, express.static(path.join(ROOT, dir), { fallthrough: false }));

  // Browser config — nothing secret
  app.get('/api/config', (req, res) => res.json({
    appEnv: env.APP_ENV || 'local',
    authMode: auth.mode,
    cognito: auth.mode !== 'cognito' ? null : {
      domain: env.COGNITO_DOMAIN, clientId: env.COGNITO_CLIENT_ID, idpName: env.COGNITO_IDP_NAME,
    },
  }));

  if (auth.mode === 'password') {
    // A body that can't be parsed is answered here: the app's error handler would log
    // the error, and a JSON parse error carries the raw body — the password.
    app.post('/api/login', express.json({ limit: '4kb' }), loginRoute(auth),
      (err, req, res, next) => res.status(400).json({ error: 'Bad request' }));
  }

  // Uploaded documents: the token in the URL is the secret, as with Firebase download URLs
  app.get('/files/:token/:name', async (req, res) => {
    const doc = /^[a-f0-9]{48}$/.test(req.params.token) && await store.getDocument(req.params.token);
    if (!doc) return res.status(404).send('Not found');
    res.set('Content-Type', doc.content_type);
    res.set('Content-Disposition', `inline; filename="${doc.name.replace(/[^\w.-]/g, '_')}"`);
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(doc.bytes);
  });

  // ── Firebase Cloud Functions, same code (see functions-shim.js) ─────────
  const json30 = express.json({ limit: '30mb' });
  const FN = ['hubspotSyncManual', 'metrics', 'deployedByCompany', 'hubspotCompanySearch', 'hubspotCompanyDocs',
              'hardwareForecast', 'poImport', 'aioDevices', 'aioBuddyAccess'];
  FN.forEach(name => app.all('/fn/' + name, json30, (req, res) => functions[name](req, res)));

  // ── Everything under /api needs a signed-in, active user ───────────────
  const api = express.Router();
  api.use(express.json({ limit: '30mb' }));
  api.use(async (req, res, next) => {
    try {
      req.ident = await auth.fromRequest(req);
      if (!req.ident) return res.status(401).json({ error: 'Signed out' });
      if (req.path === '/me') return next();
      req.profile = await store.getUser(req.ident.uid);
      if (!req.profile || req.profile.deleted) return res.status(403).json({ error: 'No access' });
      next();
    } catch (e) { next(e); }
  });
  const need = test => (req, res, next) => (test(req.profile) ? next() : res.status(403).json({ error: 'Not allowed for your role' }));

  // Who am I — creates or joins the profile on first sign-in
  api.get('/me', async (req, res) => {
    const r = await store.tx(async c => {
      const out = await R.resolveProfile(store, c, req.ident);
      if (out.pendingUsed) await c.query('SELECT pg_notify($1, $2)', ['changes', JSON.stringify({ fields: ['pendingUsers'], version: 0, clientId: null })]);
      return out;
    });
    if (r.revoked) return res.status(403).json({ error: 'revoked' });
    res.json({ uid: req.ident.uid, email: req.ident.email, profile: r.profile });
  });

  // ── Inventory data ─────────────────────────────────────────────────────
  api.get('/data', async (req, res) => {
    const names = req.query.fields ? String(req.query.fields).split(',').filter(Boolean) : null;
    const since = req.query.since != null ? Number(req.query.since) : null;
    res.json(await store.getFields({ names, since: Number.isFinite(since) ? since : null }));
  });

  // Whole-field writes (js/db.js _persist)
  api.patch('/data', need(R.canEdit), async (req, res) => {
    const fields = req.body && req.body.fields;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return res.status(400).json({ error: 'fields required' });
    if ('pendingUsers' in fields) {
      const before = await store.getField('pendingUsers', {});
      if (!R.pendingUsersChangeOk(req.profile, before, fields.pendingUsers || {})) delete fields.pendingUsers;
    }
    res.json(await store.setFields(fields, req.body.clientId));
  });

  // Record-level writes: append (movements, staged deployments, RFQs), upsert/remove (audits, staged deployments)
  api.post('/data/op', need(R.canEdit), async (req, res) => {
    const { op, field, items, record, id, clientId } = req.body || {};
    if (op === 'append' && APPEND_FIELDS.includes(field) && Array.isArray(items) && items.length) {
      return res.json(await store.applyOp('append', field, items, clientId));
    }
    if (op === 'upsert' && RECORD_FIELDS.includes(field) && record && record.id != null) {
      return res.json(await store.applyOp('upsert', field, record, clientId));
    }
    if (op === 'remove' && RECORD_FIELDS.includes(field) && id != null) {
      return res.json(await store.applyOp('remove', field, id, clientId));
    }
    res.status(400).json({ error: 'Bad op' });
  });

  // DB.importJSON — replaces the whole dataset
  api.put('/data', need(R.isAdmin), async (req, res) => {
    const data = req.body && req.body.data;
    if (!data || !Array.isArray(data.movements)) return res.status(400).json({ error: 'Invalid backup' });
    res.json(await store.replaceAll(data, req.body.clientId));
  });

  // Live updates as Server-Sent Events, read with fetch so the token rides in a header
  api.get('/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write('retry: 3000\n\n');
    const send = payload => res.write(`data: ${payload}\n\n`);
    events.add(send);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);   // under the load balancer's idle timeout
    req.on('close', () => { clearInterval(ping); events.delete(send); });
  });

  // ── Users ──────────────────────────────────────────────────────────────
  api.get('/users', async (req, res) => res.json({ users: (await store.listUsers()).filter(u => !u.migratedTo) }));
  api.get('/users/:uid', async (req, res) => {
    const u = await store.getUser(req.params.uid);
    return u ? res.json({ id: req.params.uid, ...u }) : res.status(404).json({ error: 'No such user' });
  });
  api.patch('/users/:uid', async (req, res) => {
    const changes = req.body || {};
    const r = await store.tx(async c => {
      const target = await store.getUser(req.params.uid, c);
      const err = R.userUpdateError(req.profile, target, changes);
      if (err) return err;
      await store.putUser(req.params.uid, { ...target, ...changes }, c);
      return null;
    });
    return r ? res.status(r.status).json({ error: r.error }) : res.json({ ok: true });
  });

  // ── Activity log: anyone signed in appends as themselves; admins read ────
  api.post('/activity', async (req, res) => {
    const e = req.body || {};
    if (!e.id || typeof e.id !== 'string' || e.id.length > 64) return res.status(400).json({ error: 'id required' });
    await store.addActivity({
      id: e.id, uid: req.ident.uid, email: req.ident.email,
      clientAt: String(e.clientAt || ''), name: req.profile.name || req.ident.name, role: req.profile.role,
      summary: String(e.summary || '').slice(0, 1000),
      actions: Array.isArray(e.actions) ? e.actions.map(String).slice(0, 100) : [],
      serials: Array.isArray(e.serials) ? e.serials.map(String).slice(0, 2000) : [],
      detail: typeof e.detail === 'string' ? e.detail.slice(0, 200100) : '',
    });
    res.json({ ok: true });
  });
  api.get('/activity', need(R.isAdmin), async (req, res) => {
    const q = req.query;
    const before = q.beforeAt && q.beforeId ? { at: String(q.beforeAt), id: String(q.beforeId) } : null;
    res.json({ rows: await store.listActivity({ from: q.from || null, to: q.to || null, before, limit: q.limit }) });
  });

  // ── Document upload: raw bytes, editors and up ───────────────────────────
  api.post('/documents', need(R.canEdit), express.raw({ type: () => true, limit: MAX_UPLOAD }), async (req, res) => {
    const folder = String(req.query.folder || '');
    const name = String(req.query.name || '').slice(0, 200);
    if (!/^[\w-]{1,120}$/.test(folder) || !name || !Buffer.isBuffer(req.body) || !req.body.length) {
      return res.status(400).json({ error: 'folder, name and a file are required' });
    }
    const contentType = String(req.get('Content-Type') || 'application/octet-stream').slice(0, 200);
    const d = await store.addDocument({ folder, name, contentType, bytes: req.body, uploadedBy: req.ident.email });
    res.json({ name, url: `/files/${d.token}/${encodeURIComponent(d.safe)}`, size: req.body.length, path: d.path, uploadedAt: new Date().toISOString() });
  });

  app.use('/mdm/v1', createMdmApi({ store, env }));
  app.use('/api', api);
  app.use((err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ error: err.expose ? err.message : 'Server error' });
  });
  return app;
}

// ── Live updates: one LISTEN connection, fanned out to every open browser ──
function listen(cfg, events) {
  let client;
  const connect = async () => {
    client = new Client(cfg);
    client.on('notification', m => events.forEach(send => send(m.payload)));
    client.on('error', e => { console.error('LISTEN connection lost:', e.message); setTimeout(connect, 3000); });
    try {
      await client.connect();
      await client.query('LISTEN changes');
      // Tell browsers to catch up on anything they missed while we were disconnected
      events.forEach(send => send(JSON.stringify({ resync: true })));
    } catch (e) {
      console.error('LISTEN connect failed:', e.message);
      setTimeout(connect, 3000);
    }
  };
  connect();
}

// ── Nightly HubSpot sync (was a scheduled Cloud Function) ───────────────────
// Checked every minute; runs once per day after the scheduled hour in its time
// zone. The `meta` row and an advisory lock keep two containers from both running it.
function scheduleNightly(pool, store, job) {
  const hour = Number(String(job.schedule).split(' ')[1]);        // '0 2 * * *' → 2
  const tick = async () => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: job.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date()).map(p => [p.type, p.value]));
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    if (Number(parts.hour) < hour) return;
    const c = await pool.connect();
    try {
      const { rows } = await c.query('SELECT pg_try_advisory_lock(4242) AS ok');
      if (!rows[0].ok) return;
      try {
        if ((await store.getMeta('hubspotNightlySync'))?.day === today) return;
        await store.setMeta('hubspotNightlySync', { day: today, startedAt: new Date().toISOString() });
        await job.run();
      } finally {
        await c.query('SELECT pg_advisory_unlock(4242)');
      }
    } catch (e) {
      console.error('hubspotNightlySync failed:', e);
    } finally {
      c.release();
    }
  };
  setInterval(tick, 60 * 1000);
}

async function main() {
  const env = process.env;
  if (!env.DATABASE_URL && !env.PGHOST) throw new Error('DATABASE_URL or PGHOST is not set');
  const auth = createAuth(env);
  const pool = new Pool({ ...dbConfig(env), max: 10 });
  const store = createStore(pool);
  await store.init();
  if (auth.mode === 'password') {
    // First sign-in only ever makes a view-only profile, so the stage login's is written here
    const { uid, email, name } = auth.stageAdmin;
    const createdAt = (await store.getUser(uid))?.createdAt || new Date().toISOString();
    await store.putUser(uid, { name, email, role: 'superadmin', createdAt });
  }
  const functions = loadFunctions(store, auth);
  const events = new Set();
  listen(dbConfig(env), events);
  if (env.HUBSPOT_SYNC_ENABLED === '1') scheduleNightly(pool, store, functions.hubspotNightlySync);

  const port = Number(env.PORT) || 8080;
  createApp({ store, auth, functions, env, events }).listen(port, () =>
    console.log(`AIO Inventory on :${port} (${env.APP_ENV || 'local'}, auth ${auth.mode}, ` +
      `nightly HubSpot sync ${env.HUBSPOT_SYNC_ENABLED === '1' ? 'on' : 'off'})`));
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });

module.exports = { createApp };
