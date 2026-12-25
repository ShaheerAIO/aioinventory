// AWS server: the permission rules that replaced firestore.rules (server/rules.js),
// first-sign-in profile resolution, dev sign-in staying out of production
// (server/auth.js), and the shim that runs functions/index.js on Postgres
// (server/functions-shim.js) — all against fakes, no database needed. Also the
// stage site's password sign-in, with POST /api/login on a real local port.
//
// With TEST_DATABASE_URL set (an empty, throwaway Postgres), it also runs the
// store against it: append dedupe, record upsert/remove, change versions.
//
//   Run: node test/aws-server.test.js
const root = require('path').resolve(__dirname, '..');
const R = require(root + '/server/rules.js');
const crypto = require('crypto');
const { createAuth } = require(root + '/server/auth.js');
const { createApp } = require(root + '/server/index.js');
const { loadFunctions } = require(root + '/server/functions-shim.js');
const { recKey } = require(root + '/server/store.js');

let pass = 0, fail = 0;
const eq = (name, a, b) => { const good = JSON.stringify(a) === JSON.stringify(b); good ? pass++ : fail++; console.log(`  ${good ? '✓' : '✗'} ${name}${good ? '' : ` (${JSON.stringify(a)} !== ${JSON.stringify(b)})`}`); };

const SUPER = { role: 'superadmin' }, ADMIN = { role: 'admin' }, EDIT = { role: 'edit' }, VIEW = { role: 'view' };

// A fake store + transaction client over plain objects, enough for resolveProfile
function fakeDb(users, pendingUsers) {
  const store = {
    getUser: async uid => users[uid] || null,
    putUser: async (uid, data) => { users[uid] = data; },
  };
  const c = {
    async query(sql, args) {
      if (sql.includes('FROM users')) {
        const [email, uid] = args;
        const rows = Object.entries(users)
          .filter(([u, d]) => u !== uid && String(d.email).toLowerCase() === email && !('migratedTo' in d))
          .map(([u, d]) => ({ uid: u, data: d }));
        return { rows };
      }
      if (sql.includes("name = 'pendingUsers'") && sql.startsWith('SELECT')) return { rows: pendingUsers ? [{ value: pendingUsers.v }] : [] };
      if (sql.startsWith('UPDATE fields')) { pendingUsers.v = JSON.parse(args[0]); return { rows: [] }; }
      throw new Error('unexpected SQL ' + sql);
    },
  };
  return { store, c };
}

(async () => {
  console.log('Role checks');
  eq('view cannot edit', R.canEdit(VIEW), false);
  eq('edit can edit', R.canEdit(EDIT), true);
  eq('admin is admin, not super', [R.isAdmin(ADMIN), R.isSuper(ADMIN)], [true, false]);
  eq('no profile → nothing', [R.canEdit(null), R.isAdmin(undefined)], [false, false]);

  console.log('pendingUsers');
  const before = { 'a@x': { role: 'edit' } };
  eq('unchanged → ok for an editor', R.pendingUsersChangeOk(EDIT, before, { ...before }), true);
  eq('editor adding a pre-assignment → refused', R.pendingUsersChangeOk(EDIT, before, { ...before, 'b@x': { role: 'admin' } }), false);
  eq('editor changing a role → refused', R.pendingUsersChangeOk(EDIT, before, { 'a@x': { role: 'admin' } }), false);
  eq('admin may change it', R.pendingUsersChangeOk(ADMIN, before, {}), true);

  console.log('Changing users');
  const target = { role: 'edit', email: 't@x' };
  eq('super admin may grant super admin', R.userUpdateError(SUPER, target, { role: 'superadmin' }), null);
  eq('super admin may set perms', R.userUpdateError(SUPER, target, { perms: { forecast: true } }), null);
  eq('admin may change a role', R.userUpdateError(ADMIN, target, { role: 'view' }), null);
  eq('admin may remove a user', R.userUpdateError(ADMIN, target, { deleted: true, deletedAt: 'now' }), null);
  eq('admin may not grant super admin', R.userUpdateError(ADMIN, target, { role: 'superadmin' })?.status, 403);
  eq('admin may not touch a super admin', R.userUpdateError(ADMIN, { role: 'superadmin' }, { role: 'view' })?.status, 403);
  eq('admin may not set perms', R.userUpdateError(ADMIN, target, { perms: {} })?.status, 403);
  eq('editor may not change users', R.userUpdateError(EDIT, target, { role: 'view' })?.status, 403);
  eq('unknown field refused', R.userUpdateError(SUPER, target, { email: 'other@x' })?.status, 400);
  eq('unknown role refused', R.userUpdateError(SUPER, target, { role: 'owner' })?.status, 400);
  eq('missing user → 404', R.userUpdateError(SUPER, null, { role: 'view' })?.status, 404);

  console.log('First sign-in');
  const NOW = '2026-12-01T00:00:00.000Z';
  let users = { 'cog-1': { name: 'Own', email: 'own@x', role: 'admin' } };
  let { store, c } = fakeDb(users);
  eq('own profile used as is', (await R.resolveProfile(store, c, { uid: 'cog-1', email: 'own@x', name: 'n' }, NOW)).profile.role, 'admin');
  users['cog-1'].deleted = true;
  eq('removed user is refused', await R.resolveProfile(store, c, { uid: 'cog-1', email: 'own@x', name: 'n' }, NOW), { revoked: true });

  users = { 'fb-old': { name: 'Old Name', email: 'Mover@X', role: 'superadmin', perms: { forecast: true }, createdAt: 'then' } };
  ({ store, c } = fakeDb(users));
  const joined = await R.resolveProfile(store, c, { uid: 'cog-2', email: 'mover@x', name: 'Token Name' }, NOW);
  eq('older profile with the same email is joined (role, perms, name kept)', joined.profile,
     { name: 'Old Name', email: 'mover@x', role: 'superadmin', createdAt: 'then', joinedFrom: 'fb-old', joinedAt: NOW, perms: { forecast: true } });
  eq('...and the old one is retired', [users['fb-old'].migratedTo, users['fb-old'].migratedAt], ['cog-2', NOW]);
  users = { 'fb-gone': { email: 'gone@x', role: 'admin', deleted: true } };
  ({ store, c } = fakeDb(users));
  eq('older profile that was removed → refused', await R.resolveProfile(store, c, { uid: 'cog-3', email: 'gone@x', name: 'n' }, NOW), { revoked: true });

  const pending = { v: { 'new@x': { name: 'Pre Named', role: 'admin' }, 'boss@x': { role: 'superadmin' }, 'other@x': { role: 'edit' } } };
  users = {};
  ({ store, c } = fakeDb(users, pending));
  const pre = await R.resolveProfile(store, c, { uid: 'cog-4', email: 'NEW@x', name: 'Token' }, NOW);
  eq('pre-assigned role and name used', [pre.profile.role, pre.profile.name, pre.pendingUsed], ['admin', 'Pre Named', true]);
  eq('...and that entry (only) is cleared', Object.keys(pending.v).sort(), ['boss@x', 'other@x']);
  eq('super admin never comes from a pre-assignment', (await R.resolveProfile(store, c, { uid: 'cog-5', email: 'boss@x', name: 'B' }, NOW)).profile.role, 'view');
  eq('nobody knows you → view only', (await R.resolveProfile(store, c, { uid: 'cog-6', email: 'stranger@x', name: 'S' }, NOW)).profile,
     { name: 'S', email: 'stranger@x', role: 'view', createdAt: NOW });

  console.log('Sign-in tokens');
  let threw = null;
  try { createAuth({ AUTH_MODE: 'dev', NODE_ENV: 'production' }); } catch (e) { threw = e.message; }
  eq('dev sign-in refuses to start in production', !!threw, true);
  threw = null;
  try { createAuth({}); } catch (e) { threw = e.message; }
  eq('Cognito settings are required outside dev', /COGNITO_USER_POOL_ID/.test(threw || ''), true);
  const off = createAuth({ AUTH_MODE: 'off', NODE_ENV: 'production' });
  eq('off mode starts without Cognito and lets nobody in', [off.mode, await off.verify('dev:' + Buffer.from('{"email":"a@x"}').toString('base64url'))], ['off', null]);
  const dev = createAuth({ AUTH_MODE: 'dev' });
  const devTok = 'dev:' + Buffer.from(JSON.stringify({ email: 'Dev@X', name: 'Dev' })).toString('base64url');
  eq('dev token → identity', await dev.verify(devTok), { uid: 'dev-dev@x', email: 'Dev@X', name: 'Dev' });
  eq('anything else → nobody', [await dev.verify('eyJhbGciOi.x.y'), await dev.verify(''), await dev.verify('dev:%%%')], [null, null, null]);

  console.log('Password sign-in (AUTH_MODE=password)');
  const PW = 'correct-horse-battery', stageEnv = { AUTH_MODE: 'password', APP_ENV: 'stage', NODE_ENV: 'production', STAGE_LOGIN_USERNAME: 'boss', STAGE_LOGIN_PASSWORD: PW };
  const refuses = env => { try { createAuth({ ...stageEnv, ...env }); return null; } catch (e) { return e.message; } };
  eq('starts on stage, where NODE_ENV is production', refuses({}), null);
  eq('refuses to start with APP_ENV=production', /APP_ENV=production/.test(refuses({ APP_ENV: 'production' })), true);
  eq('needs a username', /STAGE_LOGIN_USERNAME/.test(refuses({ STAGE_LOGIN_USERNAME: '' })), true);
  eq('needs a password', /STAGE_LOGIN_PASSWORD/.test(refuses({ STAGE_LOGIN_PASSWORD: undefined })), true);
  eq('needs 16 characters', [/16/.test(refuses({ STAGE_LOGIN_PASSWORD: 'x'.repeat(15) })), refuses({ STAGE_LOGIN_PASSWORD: 'x'.repeat(16) })], [true, null]);

  const pw = createAuth(stageEnv);
  const STAGE = { uid: 'stage-superadmin', email: 'boss@stage.invalid', name: 'Stage admin' };
  const good = pw.login('boss', PW);
  const [h64, p64, sig] = good.token.split('.');
  const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url'), dec = t => JSON.parse(Buffer.from(t, 'base64url').toString());
  const { iat, exp, ...who } = dec(p64);
  eq('good login → a 12-hour token', [who, exp - iat, good.exp === exp], [{ sub: STAGE.uid, email: STAGE.email, name: STAGE.name }, 12 * 3600, true]);
  eq('...which is accepted', await pw.verify(good.token), STAGE);
  eq('...also after a restart', await createAuth(stageEnv).verify(good.token), STAGE);
  eq('wrong username → null', pw.login('Boss', PW), null);
  eq('wrong password → null', pw.login('boss', PW + 'x'), null);
  eq('anything but strings → null', [pw.login(), pw.login(['boss'], [PW]), pw.login({}, 1), pw.login('boss', null)], [null, null, null, null]);
  eq('a different password rejects the old token', await createAuth({ ...stageEnv, STAGE_LOGIN_PASSWORD: PW + '2' }).verify(good.token), null);
  eq('tampered payload → nobody', await pw.verify([h64, enc({ ...dec(p64), exp: exp + 1 }), sig].join('.')), null);
  eq('tampered signature → nobody', await pw.verify([h64, p64, (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1)].join('.')), null);
  // Signed with the real key, so only the check being tested can refuse it
  const key = crypto.scryptSync(PW, 'aio-inventory stage session v1', 32);
  const forge = (h, p) => { const b = enc(h) + '.' + enc(p); return b + '.' + crypto.createHmac('sha256', key).update(b).digest('base64url'); };
  const HS = { alg: 'HS256', typ: 'JWT' };
  eq('(the forging helper makes a valid token)', await pw.verify(forge(HS, dec(p64))), STAGE);
  eq('alg none → nobody', [await pw.verify(enc({ alg: 'none' }) + '.' + p64 + '.'), await pw.verify(forge({ alg: 'none' }, dec(p64)))], [null, null]);
  eq('any other alg → nobody', [await pw.verify(forge({ alg: 'hs256' }, dec(p64))), await pw.verify(forge({}, dec(p64)))], [null, null]);
  eq('expired → nobody', await pw.verify(forge(HS, { ...dec(p64), exp: Math.floor(Date.now() / 1000) - 1 })), null);
  eq('no usable exp → nobody', [await pw.verify(forge(HS, { sub: STAGE.uid })), await pw.verify(forge(HS, { sub: STAGE.uid, exp: '9999999999' }))], [null, null]);
  eq('someone else as sub → nobody', await pw.verify(forge(HS, { ...dec(p64), sub: 'cog-1' })), null);
  const garbage = ['', null, undefined, 42, {}, 'x', '..', 'a.b.c', '%.%.%', good.token + '.x', h64 + '.' + p64, devTok, forge(null, null), forge(HS, null)];
  eq('garbage → nobody, never a throw', await Promise.all(garbage.map(t => pw.verify(t))), garbage.map(() => null));

  // The route, on a real port. Everything logged meanwhile is kept, to check no secret is in it.
  const serve = async auth => {
    const srv = createApp({ store: { getUser: async () => SUPER }, auth, functions: {}, env: {}, events: new Set() }).listen(0, '127.0.0.1');
    await new Promise(ok => srv.once('listening', ok));
    const url = `http://127.0.0.1:${srv.address().port}`;
    const post = async (body, xff, headers = {}, path = '/api/login') => {
      const res = await fetch(url + path, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(xff ? { 'X-Forwarded-For': xff } : {}), ...headers } });
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    return { post, close: () => { srv.closeAllConnections(); srv.close(); } };
  };
  const RIGHT = { username: 'boss', password: PW }, WRONG = { username: 'boss', password: 'wrong-' + PW };
  const logged = [], realLog = console.log, realError = console.error, realNow = Date.now;
  console.log = console.error = (...a) => logged.push(require('util').inspect(a, { depth: 9 }));
  const got = {};
  const site = await serve(pw);
  try {
    got.right = await site.post(RIGHT, '9.9.9.1');
    got.wrong = await site.post(WRONG, '9.9.9.1');
    got.signedIn = await site.post({}, '9.9.9.1', { Authorization: 'Bearer ' + got.right.body.token }, '/api/nothing');
    got.odd = [];
    for (const b of [{}, [], { username: ['boss'], password: { a: 1 } }, { username: 'boss' }]) got.odd.push((await site.post(b, '9.9.9.2')).status);
    got.odd.push((await site.post('boss ' + PW, '9.9.9.2', { 'Content-Type': 'text/plain' })).status);
    got.broken = [(await site.post(`{"username":"boss","password":"${PW}"`, '9.9.9.2')).status, (await site.post(PW, '9.9.9.2')).status,
                  (await site.post({ ...RIGHT, pad: 'x'.repeat(9000) }, '9.9.9.2')).status];
    got.ten = [];
    for (let i = 0; i < 10; i++) got.ten.push((await site.post(WRONG, `10.0.0.${i}, 5.5.5.5`)).status);
    got.eleventh = [(await site.post(WRONG, '10.0.0.99, 5.5.5.5')).status, (await site.post(RIGHT, '5.5.5.6, 5.5.5.5')).status];
    got.other = (await site.post(RIGHT, '5.5.5.5, 5.5.5.6')).status;
    got.socket = [];
    for (let i = 0; i < 11; i++) got.socket.push((await site.post(WRONG)).status);
    Date.now = () => realNow() + 15 * 60 * 1000 + 1000;
    got.later = (await site.post(RIGHT, '5.5.5.5')).status;
  } finally {
    Date.now = realNow; console.log = realLog; console.error = realError; site.close();
  }
  eq('POST /api/login → 200 { token, exp }', [got.right.status, Object.keys(got.right.body), await pw.verify(got.right.body.token)], [200, ['token', 'exp'], STAGE]);
  eq('...and the token gets past the /api sign-in check', got.signedIn.status, 404);
  eq('wrong login → 401 { error }', [got.wrong.status, Object.keys(got.wrong.body)], [401, ['error']]);
  eq('missing or non-string fields → 401', got.odd, [401, 401, 401, 401, 401]);
  eq('unparseable or oversized body → 400', got.broken, [400, 400, 400]);
  eq('ten failures from one address, whatever it claims to be → 401 each', got.ten, Array(10).fill(401));
  eq('...then 429, even for the right password', got.eleventh, [429, 429]);
  eq('...but not for another address', got.other, 200);
  eq('...until 15 minutes have passed', got.later, 200);
  eq('no X-Forwarded-For → counted by socket address', got.socket, [...Array(10).fill(401), 429]);
  eq('requests were logged, without password, username or token', [logged.length > 0, logged.some(l => l.includes(PW) || l.includes('boss') || l.includes(got.right.body.token))], [true, false]);

  const cognito = createAuth({ COGNITO_USER_POOL_ID: 'us-east-1_abcdefghi', COGNITO_CLIENT_ID: 'c', COGNITO_IDP_NAME: 'Entra', STAGE_LOGIN_USERNAME: 'boss', STAGE_LOGIN_PASSWORD: PW });
  eq('Cognito mode has no password login', [cognito.mode, cognito.login], ['cognito', undefined]);
  const signedOut = await serve(cognito), signedIn = await serve({ mode: 'cognito', fromRequest: async () => STAGE });
  console.log = () => {};
  const absent = [await signedOut.post(RIGHT), await signedIn.post(RIGHT)];
  console.log = realLog; signedOut.close(); signedIn.close();
  eq('...and no /api/login: 401 like any /api path, 404 once signed in', [absent[0].status, absent[0].body, absent[1].status], [401, { error: 'Signed out' }, 404]);

  console.log('Cloud Functions on Postgres (functions-shim)');
  const fields = { movements: [{ id: 1, type: 'IN', serials: ['A'] }], deviceLocationMap: { Cafe: { businessId: 1 } } };
  const fakeStore = {
    getFields: async () => ({ fields: JSON.parse(JSON.stringify(fields)) }),
    getField: async (n, d) => fields[n] ?? d,
    getUser: async uid => (uid === 'u1' ? { role: 'admin' } : null),
  };
  const fakeAuth = { verify: async t => (t === 'good' ? { uid: 'u1', email: 'u@x' } : null) };
  const fns = loadFunctions(fakeStore, fakeAuth);
  eq('every Cloud Function is loaded', ['aioDevices', 'aioBuddyAccess', 'hubspotCompanySearch', 'hubspotCompanyDocs', 'hardwareForecast', 'poImport', 'metrics', 'deployedByCompany', 'hubspotSyncManual'].every(n => typeof fns[n] === 'function'), true);
  eq('the nightly sync keeps its schedule', [fns.hubspotNightlySync.schedule, fns.hubspotNightlySync.timeZone], ['0 2 * * *', 'America/Chicago']);
  eq('the real firebase-admin is never loaded', !!Object.keys(require.cache).find(k => k.includes('/node_modules/firebase-admin/')), false);
  // Call a function the way the browser does: no token → 401, good token → role check runs
  const res = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
  const req = (auth, query = {}) => ({ get: h => (h === 'Authorization' ? auth : ''), query, method: 'GET', body: {} });
  let r = res(); await fns.hardwareForecast(req(''), r);
  eq('no token → 401', r.code, 401);
  r = res(); await fns.hardwareForecast(req('Bearer bad'), r);
  eq('bad token → 401', r.code, 401);
  delete process.env.MANUAL_TRIGGER_KEY;
  r = res(); r.send = () => r; await fns.hubspotSyncManual(req('', { key: '' }), r);
  eq('manual HubSpot sync with no trigger key configured → 403 for an empty key', r.code, 403);
  r = res(); await fns.hardwareForecast(req('Bearer good', {}), r);
  eq('admin without the forecast permission → 403 (profile read from Postgres)', r.code, 403);
  r = res(); await fns.aioDevices(req('Bearer good', { action: 'nope' }), r);
  eq('admin reaches aioDevices (unknown action → 400)', r.code, 400);

  if (process.env.TEST_DATABASE_URL) {
    console.log('Store against TEST_DATABASE_URL');
    const { Pool } = require(root + '/server/node_modules/pg');
    const { createStore } = require(root + '/server/store.js');
    const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const s = createStore(pool);
    await s.init();
    await pool.query('TRUNCATE fields, users, activity_log, documents, meta');
    const v1 = (await s.applyOp('append', 'movements', [{ id: 1 }, { id: 2 }], 'c')).version;
    eq('append adds', (await s.getField('movements')).map(r => r.id), [1, 2]);
    eq('append again adds nothing', (await s.applyOp('append', 'movements', [{ id: 2 }, { id: 3 }], 'c')).added, 1);
    eq('...only the new one', (await s.getField('movements')).map(r => r.id), [1, 2, 3]);
    await Promise.all([1, 2, 3, 4, 5].map(i => s.applyOp('append', 'rfqs', [{ id: 'r' + i }], 'c' + i)));
    eq('five people appending at once all land', (await s.getField('rfqs')).length, 5);
    await s.applyOp('upsert', 'auditRecords', { id: 7, n: 1 }, 'c');
    await s.applyOp('upsert', 'auditRecords', { id: 7, n: 2 }, 'c');
    eq('upsert replaces by id', await s.getField('auditRecords'), [{ id: 7, n: 2 }]);
    await s.applyOp('remove', 'auditRecords', 7, 'c');
    eq('remove by id', await s.getField('auditRecords'), []);
    await s.setFields({ thresholds: { a: 1 } }, 'c');
    const since = await s.getFields({ since: v1 });
    eq('since=version lists only later changes', Object.keys(since.fields).sort(), ['auditRecords', 'movements', 'rfqs', 'thresholds']);
    await s.replaceAll({ movements: [] }, 'c');
    eq('replaceAll drops fields missing from the backup', Object.keys((await s.getFields()).fields), ['movements']);
    eq('recKey falls back to JSON for id-less records', recKey({ a: 1 }), 'j{"a":1}');
    await pool.end();
  } else {
    console.log('  (set TEST_DATABASE_URL to also test the store against Postgres)');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
