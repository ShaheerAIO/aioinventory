#!/usr/bin/env node
/**
 * import-firebase.js — copy a Firebase project's data into Postgres, then check
 * the copy gives the same stock figures. Reads Firebase only; never writes to it.
 *
 *   DATABASE_URL=postgres://… node server/scripts/import-firebase.js --project aio-inventory-stage [--replace]
 *
 * Or, as in the container, PGHOST/PGUSER/PGPASSWORD/PGDATABASE with DB_SSL_CA (verified TLS to RDS).
 *
 * Copies: inventory/main (+ inventory/movements and the audits collection when
 * split) → fields; users → users; activityLog → activity_log; every uploaded
 * document the data points at (Firebase Storage) → documents, with its URL in
 * the data rewritten to /files/<token>/<name>.
 *
 * Uses Google Application Default Credentials (gcloud auth application-default login).
 * The target must be empty unless --replace is given, which wipes it first.
 */
const path = require('path');
const fnRequire = require('module').createRequire(path.join(__dirname, '..', '..', 'functions', 'index.js'));
const admin = fnRequire('firebase-admin');
const { Pool } = require('pg');
const { createStore } = require('../store');
const { loadInventory, computeMetrics, computeDeployedByCompany } = require('../../functions/inventoryStats');

const args = process.argv.slice(2);
const project = args[args.indexOf('--project') + 1];
const replace = args.includes('--replace');
if (!args.includes('--project') || !project) { console.error('--project <firebase project id> is required'); process.exit(2); }
if (!process.env.DATABASE_URL && !process.env.PGHOST) { console.error('DATABASE_URL or PGHOST is required'); process.exit(2); }

admin.initializeApp({ projectId: project, storageBucket: `${project}.firebasestorage.app` });
const fsdb = admin.firestore();

// Firestore Timestamps → ISO strings, everywhere
function plain(v) {
  if (v && typeof v.toDate === 'function') return v.toDate().toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

// Every { url, path } in the data that points at Firebase Storage
function storageRefs(v, out = []) {
  if (Array.isArray(v)) v.forEach(x => storageRefs(x, out));
  else if (v && typeof v === 'object') {
    if (typeof v.url === 'string' && v.url.includes('firebasestorage') && typeof v.path === 'string') out.push(v);
    Object.values(v).forEach(x => storageRefs(x, out));
  }
  return out;
}

async function main() {
  const cfg = process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {};   // else pg reads PGHOST etc.
  if (process.env.DB_SSL_CA) cfg.ssl = { ca: require('fs').readFileSync(process.env.DB_SSL_CA, 'utf8'), rejectUnauthorized: true };
  const pool = new Pool(cfg);
  const store = createStore(pool);
  await store.init();

  const { rows: [{ n }] } = await pool.query('SELECT (SELECT count(*) FROM fields) + (SELECT count(*) FROM users) AS n');
  if (Number(n) && !replace) throw new Error('The target database already has data — pass --replace to wipe it and import again');

  console.log(`Reading ${project}…`);
  const main = plain((await fsdb.doc('inventory/main').get()).data() || {});
  if (main.movementsSplit) main.movements = plain((await fsdb.doc('inventory/movements').get()).data()?.movements || []);
  if (main.auditsSplit) {
    main.auditRecords = (await fsdb.collection('audits').get()).docs.map(d => plain(d.data()))
      .sort((a, b) => (a.id || 0) - (b.id || 0));
  }
  delete main.movementsSplit; delete main.auditsSplit;
  const users = (await fsdb.collection('users').get()).docs.map(d => ({ uid: d.id, data: plain(d.data()) }));
  const activity = (await fsdb.collection('activityLog').get()).docs.map(d => ({ id: d.id, ...d.data() }));

  // Copy uploaded files; rewrite the data to point at the copies
  const bucket = admin.storage().bucket();
  const refs = storageRefs(main);
  const files = [];
  for (const ref of refs) {
    try {
      const f = bucket.file(ref.path);
      const [[bytes], [meta]] = await Promise.all([f.download(), f.getMetadata()]);
      files.push({ ref, bytes, contentType: meta.contentType || 'application/octet-stream' });
    } catch (e) {
      console.warn(`  ! could not copy ${ref.path} (${e.message}) — its link is left pointing at Firebase`);
    }
  }

  console.log('Writing to Postgres…');
  await store.tx(async c => {
    await c.query('TRUNCATE fields, users, activity_log, documents');
    for (const { ref, bytes, contentType } of files) {
      const token = require('crypto').randomBytes(24).toString('hex');
      const safe = ref.path.split('/').pop().replace(/[^a-zA-Z0-9._-]/g, '_');
      await c.query(`INSERT INTO documents (token, path, name, content_type, size, bytes, uploaded_by)
                     VALUES ($1, $2, $3, $4, $5, $6, 'import-firebase') ON CONFLICT (path) DO NOTHING`,
                    [token, ref.path, ref.name || safe, contentType, bytes.length, bytes]);
      const { rows } = await c.query('SELECT token FROM documents WHERE path = $1', [ref.path]);
      ref.url = `/files/${rows[0].token}/${encodeURIComponent(safe)}`;
    }
    for (const [name, value] of Object.entries(main)) {
      await c.query('INSERT INTO fields (name, value) VALUES ($1, $2)', [name, JSON.stringify(value)]);
    }
    for (const u of users) await c.query('INSERT INTO users (uid, data) VALUES ($1, $2)', [u.uid, JSON.stringify(u.data)]);
    for (const a of activity) {
      const { id, at, uid, email, ...rest } = a;
      await c.query('INSERT INTO activity_log (id, at, uid, email, data) VALUES ($1, $2, $3, $4, $5)',
                    [id, at && at.toDate ? at.toDate() : new Date(rest.clientAt || 0), uid || '', email || '', JSON.stringify(plain(rest))]);
    }
  });

  // Same aggregation rules on both copies must give the same answer
  const shim = { collection: () => ({ doc: id => ({ get: async () => {
    const { fields } = await store.getFields();
    const data = id === 'movements' ? { movements: fields.movements } : { ...fields, movements: undefined, movementsSplit: true };
    return { exists: true, data: () => data };
  } }) }) };
  const [a, b] = await Promise.all([loadInventory(fsdb), loadInventory(shim)]);
  const from = Date.parse('2020-01-01'), to = Date.now() + 86400000;
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const checks = {
    metrics: same(computeMetrics(a, from, to), computeMetrics(b, from, to)),
    deployedByCompany: same(computeDeployedByCompany(a), computeDeployedByCompany(b)),
    movements: a.movements.length === b.movements.length,
  };

  const m = computeMetrics(b, from, to);
  console.log(`Imported ${Object.keys(main).length} fields (${main.movements?.length || 0} movements, ${main.auditRecords?.length || 0} audits), ` +
              `${users.length} users, ${activity.length} activity entries, ${files.length}/${refs.length} files.`);
  console.log('Stock summary:', JSON.stringify({ stock: m.stock.units, deployed: m.deployed.units, inTransit: m.inTransit.units }));
  console.log('Firebase vs Postgres:', Object.entries(checks).map(([k, ok]) => `${k} ${ok ? 'match' : 'DIFFER'}`).join(', '));
  await pool.end();
  if (!Object.values(checks).every(Boolean)) process.exit(1);
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
