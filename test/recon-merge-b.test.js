// Follow-up data fix server/scripts/recon-merge-2026-12-23b.js against a throwaway
// Postgres: rename customer "Little Arabia" → "Choco Crepe (2001)" everywhere it is
// stored, stock in the returned printer; preconditions abort with nothing written,
// dry run rolls back with no NOTIFY, commit verifies, a second commit refuses.
//
//   Run: TEST_DATABASE_URL=postgres://… node test/recon-merge-b.test.js
const root = require('path').resolve(__dirname, '..');
const { spawnSync } = require('child_process');
const { runMergeB, FROM, TO, PRINTER } = require(root + '/server/scripts/recon-merge-2026-12-23b.js');
const { PreconditionError, ACTOR } = require(root + '/server/scripts/recon-merge-2026-12-23.js');
const { computeSerialRecords } = require(root + '/functions/inventoryStats.js');

let pass = 0, fail = 0;
const eq = (name, a, b) => { const good = JSON.stringify(a) === JSON.stringify(b); good ? pass++ : fail++; console.log(`  ${good ? '✓' : '✗'} ${name}${good ? '' : ` (${JSON.stringify(a)} !== ${JSON.stringify(b)})`}`); };

if (!process.env.TEST_DATABASE_URL) { console.log('  (set TEST_DATABASE_URL to an empty, throwaway Postgres to run this test)'); process.exit(0); }

const SJ = 'San Jose Office', SF = 'SF Warehouse', D0 = '2026-10-01T10:00:00.000Z', D1 = '2026-11-01T10:00:00.000Z';
const IN = (id, product, category, location, serials, extra = {}) => ({ id, type: 'IN', product, category, location, supplier: 'Sunmi', receivedBy: 'Peter', condition: '', used: false, poNumber: '', serials, date: D0, ...extra });
const OUT = (id, product, category, location, customer, serials) => ({ id, type: 'OUT', product, category, location, customer, by: 'Peter', ref: 'INV-1', serials, date: D1 });

function fixture() {
  return {
    productRecords: [], shipments: [], transfers: [], orders: [{ id: 1, poNumber: 'PO-1', supplier: 'Sunmi', notes: 'for SF' }],
    serialCosts: { 'LA-1': 100 },
    movements: [
      IN(1, 'Sunmi D2s KDS', 'Kitchen Display System', SF, ['LA-1', 'LA-2', 'LA-3']),
      OUT(2, 'Sunmi D2s KDS', 'Kitchen Display System', SF, FROM, ['LA-1', 'LA-2', 'LA-3']),
      IN(3, 'AIO Nugget (Tableside AI)', 'Tableside AI Device', SF, ['LA-4']),
      OUT(4, 'AIO Nugget (Tableside AI)', 'Tableside AI Device', SF, FROM + ' ', ['LA-4']),          // trailing space
      IN(5, 'Other', 'Other', SF, ['LA-OLD']),
      OUT(6, 'Other', 'Other', SF, FROM, ['LA-OLD']),
      IN(7, 'Other', 'Other', SJ, ['LA-OLD'], { supplier: 'Churned: ' + FROM, condition: 'needs-testing', used: true }),
      IN(8, 'Other', 'Other', SF, ['NV-1', 'RK-1', 'PD-1']),
      OUT(9, 'Other', 'Other', SF, 'Little Arabia (3001)', ['NV-1']),                                   // near-variant: left alone
      OUT(10, 'Other', 'Other', SF, 'Rookies Sports Lodge', ['RK-1']),
    ],
    pendingDeployments: [{ id: 50, product: 'Other', category: 'Other', location: SF, customer: FROM, by: 'Peter', ref: '', serials: ['PD-1'], stagedAt: D1 }],
    deviceLocationMap: { 'Rookies Sports Lodge': { businessId: 7, restaurantId: 1500, name: 'Rookies' }, [FROM]: { businessId: 9, restaurantId: 2001, name: 'Choco Crepe' }, Zed: { businessId: 1, restaurantId: 1, name: 'Zed' } },
    hubspotCompanyMap: { A: '1', [FROM]: '123', Z: '9' },
    hubspotIgnored: ['SF Warehouse'],
  };
}

(async () => {
  const { Pool, Client } = require(root + '/server/node_modules/pg');
  const { createStore } = require(root + '/server/store.js');
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const store = createStore(pool);
  await store.init();
  const seed = async fx => { await pool.query('TRUNCATE fields, users, activity_log, documents, meta'); await store.setFields(fx, 'seed'); };
  const dump = async () => ({
    fields: (await pool.query('SELECT name, value::text AS v, version FROM fields ORDER BY name')).rows,
    activity: Number((await pool.query('SELECT count(*) AS n FROM activity_log')).rows[0].n),
  });
  const quiet = () => {};
  const NOW = new Date('2026-12-23T21:30:00.000Z');
  const expectAbort = async (name, fx, re) => {
    await seed(fx);
    const s = await dump();
    let err = null;
    try { await runMergeB(pool, { commit: true, now: NOW, log: quiet }); } catch (e) { err = e; }
    eq(name, [err instanceof PreconditionError, re.test(err && err.message)], [true, true]);
    eq('...nothing written', await dump(), s);
  };

  console.log('Preconditions');
  let fx = fixture(); fx.movements.push(OUT(11, 'Other', 'Other', SF, 'choco  CREPE', ['RK-1']));
  await expectAbort('Choco Crepe variant already on record → abort', fx, /Choco Crepe" is already on record[\s\S]*movements\[10\]\.customer/);
  fx = fixture(); fx.deviceLocationMap[FROM].restaurantId = 2002;
  await expectAbort('dashboard link pointing elsewhere → abort', fx, /points at restaurant 2002/);
  fx = fixture(); fx.orders[0].notes = FROM;
  await expectAbort('"Little Arabia" in a place the script does not know → abort with the path', fx, /orders\[0\]\.notes/);
  fx = fixture(); fx.serialCosts[PRINTER.serial] = 50;
  await expectAbort('printer serial already exists → abort', fx, /N451254710213 already exists: serialCosts\.N451254710213/);

  fx = fixture(); fx.movements.push(IN(12, PRINTER.product, 'Kitchen Printer', SJ, [PRINTER.serial]));
  await expectAbort('printer serial in movements → abort', fx, /N451254710213 already exists: movements\[10\]\.serials\[0\]/);
  fx = fixture(); fx.auditRecords = [{ id: 1, scope: 'x', matchedSerials: [PRINTER.serial] }]; fx.serialPOs = { [PRINTER.serial]: 'PO-9' }; fx.serialEvents = { [PRINTER.serial]: [] };
  await expectAbort('in auditRecords + serialPOs but also serialEvents → abort naming only serialEvents', fx, /already exists: serialEvents\.N451254710213 \(key\)$/m);

  console.log('Allowed history: auditRecords + serialPOs');
  fx = fixture();
  fx.auditRecords = [{ id: 1, scope: `${PRINTER.product} @ ${SJ}`, matchedSerials: ['X', PRINTER.serial], _scanned: { [`${PRINTER.product}||${SJ}`]: { matched: [PRINTER.serial] } } }];
  fx.serialPOs = { [PRINTER.serial]: 'PO-9' };
  await seed(fx);
  await pool.query(`INSERT INTO activity_log (id, at, uid, email, data) VALUES ('old-1', '2026-11-02T10:00:00Z', 'u1', 'peter@aioapp.com', $1)`, [JSON.stringify({ summary: `2 serial(s) deleted`, serials: [PRINTER.serial, 'Y'] })]);
  const audBefore = (await store.getFields()).fields;
  const ra = await runMergeB(pool, { commit: true, now: NOW, log: quiet });
  const af = (await store.getFields()).fields;
  const raMv = af.movements[af.movements.length - 1];
  eq('committed, PO carried onto the new IN', [ra.committed, ra.printerPO, raMv.poNumber, raMv.serials], [true, 'PO-9', 'PO-9', [PRINTER.serial]]);
  eq('serialPOs and auditRecords untouched', [af.serialPOs, af.auditRecords], [audBefore.serialPOs, audBefore.auditRecords]);
  eq('prior traces reported', ra.printerHistory.sort(), ['auditRecords[0]._scanned.Sunmi 80mm Kitchen Cloud Printer||San Jose Office.matched[0]', 'auditRecords[0].matchedSerials[1]', 'serialPOs.N451254710213 (key)']);
  eq('earlier activity rows mentioning it printed (not this run\'s)', [ra.printerActivity.map(h => [h.id, h.email, h.summary]), ra.report.some(l => l.includes('old-1') && l.includes('2 serial(s) deleted'))], [[['old-1', 'peter@aioapp.com', '2 serial(s) deleted']], true]);
  const rec = computeSerialRecords({ data: af, movements: af.movements, serialCosts: af.serialCosts }).find(r => r.serial === PRINTER.serial);
  eq('record shows the PO', [rec.status, rec.poNumber], ['in-stock', 'PO-9']);

  console.log('Dry run');
  await seed(fixture());
  const s0 = await dump();
  const notes = [];
  const listener = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await listener.connect();
  await listener.query('LISTEN changes');
  listener.on('notification', n => notes.push(JSON.parse(n.payload)));
  const settle = () => new Promise(r => setTimeout(r, 300));
  const r1 = await runMergeB(pool, { now: NOW, log: quiet });
  await settle();
  eq('not committed', r1.committed, false);
  eq('fields it would change', r1.changedFields.sort(), ['deviceLocationMap', 'hubspotCompanyMap', 'movements', 'pendingDeployments']);
  eq('places counted', r1.counts, { 'movements[].customer': 3, 'movements[].supplier (Churned: …)': 1, 'pendingDeployments[].customer': 1, 'deviceLocationMap{key}': 1, 'hubspotCompanyMap{key}': 1 });
  eq('near-variant reported', r1.near, ['movements[8].customer = "Little Arabia (3001)"']);
  eq('database unchanged, no NOTIFY', [await dump(), notes.length], [s0, 0]);
  const cli = spawnSync(process.execPath, [root + '/server/scripts/recon-merge-2026-12-23b.js'], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, PGHOST: '' }, encoding: 'utf8' });
  eq('CLI dry run exits 0 and changes nothing', [cli.status, /DRY RUN — rolled back/.test(cli.stdout), await dump()], [0, true, s0]);

  console.log('Commit');
  const r2 = await runMergeB(pool, { commit: true, now: NOW, log: quiet });
  await settle();
  eq('committed, one NOTIFY', [r2.committed, notes.map(n => n.fields.sort())], [true, [r2.changedFields.sort()]]);
  const { fields } = await store.getFields();
  const m = {};
  computeSerialRecords({ data: fields, movements: fields.movements, serialCosts: fields.serialCosts }).forEach(r => { m[r.serial] = r; });
  eq('4 units now deployed to Choco Crepe (2001), same dashboard link and HubSpot id', ['LA-1', 'LA-2', 'LA-3', 'LA-4'].map(S => [m[S].status, m[S].customer, m[S].restaurantId, m[S].hubspotCompanyId]), Array(4).fill(['deployed', TO, 2001, '123']));
  eq('moved serials listed', r2.movedSerials.sort(), ['LA-1', 'LA-2', 'LA-3', 'LA-4']);
  eq('returned unit unchanged (in stock), its churn label renamed', [m['LA-OLD'].status, fields.movements.find(mv => mv.id === 7).supplier, fields.movements.find(mv => mv.id === 6).customer], ['in-stock', 'Churned: ' + TO, TO]);
  eq('near-variant and other customers untouched', [m['NV-1'].customer, m['RK-1'].customer], ['Little Arabia (3001)', 'Rookies Sports Lodge']);
  eq('staged deployment renamed', fields.pendingDeployments[0].customer, TO);
  eq('maps re-keyed in place', [Object.keys(fields.deviceLocationMap), Object.keys(fields.hubspotCompanyMap), fields.deviceLocationMap[TO]], [['Rookies Sports Lodge', TO, 'Zed'], ['A', TO, 'Z'], { businessId: 9, restaurantId: 2001, name: 'Choco Crepe' }]);
  eq('no "Little Arabia" left (exact)', JSON.stringify(fields).match(/"Little Arabia ?"/g), null);
  const pr = m[PRINTER.serial];
  eq('returned printer in stock at San Jose, needs testing, not discrepant', [pr.product, pr.category, pr.status, pr.location, pr.condition, pr.used, pr.discrepant || false], [PRINTER.product, 'Kitchen Printer', 'in-stock', SJ, 'needs-testing', true, false]);
  const prMv = fields.movements[fields.movements.length - 1];
  eq('printer IN has recallToServicing\'s shape', [Object.keys(prMv), prMv.supplier, Number.isInteger(prMv.id)], [['id', 'type', 'product', 'category', 'location', 'supplier', 'receivedBy', 'serials', 'condition', 'used', 'date'], 'Recalled from deployment', true]);
  const acts = (await pool.query('SELECT uid, email, data FROM activity_log')).rows;
  eq('2 activity rows as the script user', [acts.length, acts.every(a => a.uid === ACTOR.uid && a.email === 'shaheer.hasnain@aioapp.com')], [2, true]);
  eq('rename row and printer row with the note', acts.map(a => a.data.actions[0]).sort(), ['addMovement', 'renameCustomer']);
  eq('printer row carries the note', acts.some(a => a.data.summary.includes(PRINTER.note)), true);

  console.log('Second commit');
  const s2 = await dump();
  let err = null;
  try { await runMergeB(pool, { commit: true, now: new Date(), log: quiet }); } catch (e) { err = e; }
  eq('refuses on preconditions', [err instanceof PreconditionError, /nothing to rename/.test(err && err.message), /already on record/.test(err && err.message), /already exists/.test(err && err.message)], [true, true, true, true]);
  eq('...writes nothing', await dump(), s2);
  const cli2 = spawnSync(process.execPath, [root + '/server/scripts/recon-merge-2026-12-23b.js', '--commit'], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, PGHOST: '' }, encoding: 'utf8' });
  eq('CLI --commit again exits 2, writes nothing', [cli2.status, await dump()], [2, s2]);

  await listener.end();
  await pool.end();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
