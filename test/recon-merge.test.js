// One-off data fix server/scripts/recon-merge-2026-12-23.js against a throwaway
// Postgres: preconditions abort with nothing written, dry run rolls back (and
// sends no NOTIFY), commit produces the app's records + activity rows + discrepant
// flags, and a second commit refuses.
//
//   Run: TEST_DATABASE_URL=postgres://… node test/recon-merge.test.js
const root = require('path').resolve(__dirname, '..');
const { spawnSync } = require('child_process');
const { runMerge, PreconditionError, ACTOR, FLAG_NOTE, DEFAULT_INPUT } = require(root + '/server/scripts/recon-merge-2026-12-23.js');
const { computeSerialRecords } = require(root + '/functions/inventoryStats.js');
const INPUT = require(DEFAULT_INPUT);

let pass = 0, fail = 0;
const eq = (name, a, b) => { const good = JSON.stringify(a) === JSON.stringify(b); good ? pass++ : fail++; console.log(`  ${good ? '✓' : '✗'} ${name}${good ? '' : ` (${JSON.stringify(a)} !== ${JSON.stringify(b)})`}`); };

if (!process.env.TEST_DATABASE_URL) { console.log('  (set TEST_DATABASE_URL to an empty, throwaway Postgres to run this test)'); process.exit(0); }

const SJ = 'San Jose Office', SF = 'SF Warehouse', D0 = '2026-10-01T10:00:00.000Z', D1 = '2026-11-01T10:00:00.000Z';
// Shapes as Inventory.stockIn / stockOut write them
const IN = (id, product, category, location, serials, extra = {}) => ({ id, type: 'IN', product, category, location, supplier: 'Sunmi', receivedBy: 'Peter', condition: '', used: false, poNumber: '', serials, date: D0, ...extra });
const OUT = (id, product, category, location, customer, serials) => ({ id, type: 'OUT', product, category, location, customer, by: 'Peter', ref: 'INV-1', serials, date: D1 });

const MH = 'Mission Hill Creamery';
function fixture() {
  return {
    productRecords: [{ id: 1, name: 'Sunmi Sticky Printer', category: 'Other' }],
    shipments: [], transfers: [], pendingDeployments: [],
    serialCosts: { ADRB0AAPQ00005: 120, '1C6A1B7CCE4A': 99 },
    serialConditions: { ADRB0AAPQ00005: { condition: '', testedBy: 'Peter', testedAt: D0, testNotes: 'ok' } },
    serialPOs: { ADRB0AAPQ00005: 'PO-7' },
    movements: [
      IN(100, 'Sunmi Sticky Printer', 'Other', SJ, ['N50726AF99999']),
      IN(101, 'AIO Nugget (Tableside AI)', 'Tableside AI Device', SJ, ['AT070AABU00655', 'AT070AABU00703', 'AT070AABU00864', 'AT070AABU00999']),
      IN(102, 'Sunmi D2s KDS', 'Kitchen Display System', SF, ['DK19256F40498', 'DK19256F40111']),
      IN(103, 'AIO Nugget (Tableside AI)', 'Tableside AI Device', SF, ['AK270AABU00042']),
      OUT(104, 'Sunmi D2s KDS', 'Kitchen Display System', SF, 'Little Arabia', ['DK19256F40498', 'DK19256F40111']),
      OUT(105, 'AIO Nugget (Tableside AI)', 'Tableside AI Device', SF, 'Little Arabia', ['AK270AABU00042']),
      IN(106, 'Other', 'Other', SF, ['CC-1']), OUT(107, 'Other', 'Other', SF, 'Choco Crepe (2001)', ['CC-1']),
      IN(108, 'Other', 'Other', SF, ['FL-1']), OUT(109, 'Other', 'Other', SF, 'Flights Las Vegas (4)', ['FL-1']),
      IN(110, 'Sunmi D3 Pro Separate Monitor', 'Customer-Facing Display', SJ, ['ADRB0AAPQ00005']),
      IN(111, 'AIO Kiosk', 'Kiosk', SF, ['NS-KIOSKADY-1774912297526-4', 'NS-AIOKIOSK-1774889240023-4', 'NS-KIOSKBAS-1782255875895-1']),
      IN(112, 'Ubiquiti U7-Lite', 'Wi-Fi Access Point', SF, ['1C6A1B7CCE4A', '9041B27691CB']),
      IN(113, 'Sunmi D2s KDS', 'Kitchen Display System', SF, ['DK19256G40487']),
      IN(114, 'Sunmi 80mm Kitchen Cloud Printer', 'Kitchen Printer', SF, ['N439257311370']),
      IN(115, 'Ubiquiti Express 7 (UX7)', 'Gateway/Router', SF, ['174253988360']),
      IN(116, 'Adyen AMS1', 'Payment Terminal', SF, ['000168254080961', '000168254080962'], { condition: 'needs-testing', used: true }),
      IN(117, 'Other', 'Other', SF, ['MH-STAY-1']),
      OUT(118, 'AIO Kiosk', 'Kiosk', SF, MH, ['NS-KIOSKADY-1774912297526-4', 'NS-AIOKIOSK-1774889240023-4', 'NS-KIOSKBAS-1782255875895-1']),
      OUT(119, 'Ubiquiti U7-Lite', 'Wi-Fi Access Point', SF, MH, ['1C6A1B7CCE4A', '9041B27691CB']),
      OUT(120, 'Sunmi D2s KDS', 'Kitchen Display System', SF, MH, ['DK19256G40487']),
      OUT(121, 'Sunmi 80mm Kitchen Cloud Printer', 'Kitchen Printer', SF, MH, ['N439257311370']),
      OUT(122, 'Ubiquiti Express 7 (UX7)', 'Gateway/Router', SF, MH, ['174253988360']),
      OUT(123, 'Adyen AMS1', 'Payment Terminal', SF, MH, ['000168254080961']),
      OUT(124, 'Other', 'Other', SF, MH, ['MH-STAY-1']),
    ],
  };
}

(async () => {
  const { Pool, Client } = require(root + '/server/node_modules/pg');
  const { createStore } = require(root + '/server/store.js');
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const store = createStore(pool);
  await store.init();
  await pool.query('TRUNCATE fields, users, activity_log, documents, meta');
  await store.setFields(fixture(), 'seed');

  const dump = async () => ({
    fields: (await pool.query('SELECT name, value::text AS v, version FROM fields ORDER BY name')).rows,
    activity: Number((await pool.query('SELECT count(*) AS n FROM activity_log')).rows[0].n),
  });
  const records = async () => {
    const { fields } = await store.getFields();
    const m = {};
    computeSerialRecords({ data: fields, movements: fields.movements, serialCosts: fields.serialCosts || {} }).forEach(r => { m[r.serial.toUpperCase()] = r; });
    return { m, fields };
  };
  const notes = [];
  const listener = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await listener.connect();
  await listener.query('LISTEN changes');
  listener.on('notification', n => notes.push(JSON.parse(n.payload)));
  const settle = () => new Promise(r => setTimeout(r, 300));
  const quiet = () => {};
  const NOW = new Date('2026-12-23T18:00:00.000Z');

  console.log('Preconditions');
  const s0 = await dump();
  let err = null;
  try { await runMerge(pool, { ...INPUT, markLost: [{ ...INPUT.markLost[0], customer: 'Somebody Else' }] }, { commit: true, now: NOW, log: quiet }); } catch (e) { err = e; }
  eq('wrong current state → PreconditionError', err instanceof PreconditionError, true);
  eq('...naming the serial', /000168254080961/.test(err && err.message), true);
  eq('...and nothing written (no serialFlags row either)', await dump(), s0);

  console.log('Dry run');
  const r1 = await runMerge(pool, INPUT, { now: NOW, log: quiet });
  await settle();
  eq('reports not committed', r1.committed, false);
  eq('lists the fields it would change', r1.changedFields.sort(), ['movements', 'serialConditions', 'serialCosts', 'serialFlags', 'serialPOs']);
  eq('database unchanged', await dump(), s0);
  eq('no NOTIFY sent', notes.length, 0);
  eq('report has no MISMATCH', r1.report.some(l => l.includes('MISMATCH')), false);

  const cli = spawnSync(process.execPath, [root + '/server/scripts/recon-merge-2026-12-23.js'], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, PGHOST: '' }, encoding: 'utf8' });
  eq('CLI without --commit exits 0', cli.status, 0);
  eq('...says DRY RUN', /DRY RUN — rolled back/.test(cli.stdout), true);
  eq('...and changes nothing', await dump(), s0);

  console.log('Commit');
  await store.setFields({ serialFlags: { 'OLD-SERIAL': { discrepant: true, note: 'earlier', by: 'x', at: D0 } } }, 'seed');
  await settle(); notes.length = 0;
  const r2 = await runMerge(pool, INPUT, { commit: true, now: NOW, log: quiet });
  await settle();
  eq('committed', r2.committed, true);
  eq('one NOTIFY listing the changed fields', notes.map(n => n.fields.sort()), [r2.changedFields.sort()]);
  const { m, fields } = await records();
  const st = S => m[S] && { product: m[S].product, status: m[S].status, location: m[S].location, customer: m[S].customer, condition: m[S].condition };

  const sticky = INPUT.stockIn[0].serials, kp = INPUT.stockIn[1].serials, kds = INPUT.stockIn[2].serials;
  eq('40 sticky printers in stock at San Jose', sticky.every(S => m[S] && m[S].status === 'in-stock' && m[S].location === SJ && m[S].product === 'Sunmi Sticky Printer' && m[S].category === 'Other'), true);
  eq('28 kitchen printers in stock, category from the catalog', kp.every(S => m[S] && m[S].status === 'in-stock' && m[S].location === SJ && m[S].category === 'Kitchen Printer'), true);
  eq('24 KDS in stock, category from the catalog', kds.every(S => m[S] && m[S].status === 'in-stock' && m[S].location === SJ && m[S].category === 'Kitchen Display System'), true);
  const inMvs = fields.movements.filter(mv => mv.receivedBy === 'Recon merge' && mv.supplier === '');
  eq('stock-in movements have Inventory.stockIn\'s shape', inMvs.map(mv => Object.keys(mv)), Array(3).fill(['id', 'type', 'product', 'category', 'location', 'supplier', 'receivedBy', 'condition', 'used', 'poNumber', 'serials', 'date']));
  const flags = fields.serialFlags;
  eq('52 discrepant flags + the existing one kept', Object.keys(flags).length, 53);
  eq('existing flag untouched', flags['OLD-SERIAL'].note, 'earlier');
  eq('flag shape is the UI contract', flags[kp[0]], { discrepant: true, note: FLAG_NOTE, by: 'Recon merge', at: NOW.toISOString() });
  eq('every kitchen printer and KDS flagged, no sticky printer', [kp.concat(kds).every(S => flags[S] && flags[S].discrepant === true), sticky.some(S => flags[S])], [true, false]);
  if ('discrepant' in (m[kp[0]] || {})) eq('computeSerialRecords reports discrepant', [m[kp[0]].discrepant, m[sticky[0]].discrepant], [true, false]);

  eq('3 nuggets deployed to Flights Las Vegas (4)', INPUT.stockOutToCustomer[0].serials.map(st), Array(3).fill({ product: 'AIO Nugget (Tableside AI)', status: 'deployed', location: '', customer: 'Flights Las Vegas (4)', condition: '' }));
  eq('the 4th nugget stays in stock', st('AT070AABU00999').status, 'in-stock');
  const outMv = fields.movements.find(mv => mv.type === 'OUT' && mv.customer === 'Flights Las Vegas (4)' && mv.ref === 'Recon merge 2026-12-23');
  eq('stock-out movement has Inventory.stockOut\'s shape', outMv && Object.keys(outMv), ['id', 'type', 'product', 'category', 'location', 'customer', 'by', 'ref', 'serials', 'date']);

  eq('Little Arabia units now at Choco Crepe (2001)', ['DK19256F40498', 'AK270AABU00042'].map(S => [st(S).status, st(S).customer]), [['deployed', 'Choco Crepe (2001)'], ['deployed', 'Choco Crepe (2001)']]);
  eq('batch-mate stays at Little Arabia', st('DK19256F40111').customer, 'Little Arabia');
  const split = fields.movements.find(mv => mv.splitFrom === 104);
  eq('batch OUT split in place (editSerialProperties)', split && [split.serials, split.customer, fields.movements.findIndex(mv => mv === split) - fields.movements.findIndex(mv => mv.id === 104)], [['DK19256F40498'], 'Choco Crepe (2001)', 1]);
  eq('single-unit OUT edited in place', fields.movements.find(mv => mv.id === 105).customer, 'Choco Crepe (2001)');

  eq('renamed serial keeps its record', st('ADRB0AAPQ0005'), { product: 'Sunmi D3 Pro Separate Monitor', status: 'in-stock', location: SJ, customer: '', condition: '' });
  eq('old serial gone', m.ADRB0AAPQ00005, undefined);
  eq('cost, PO and condition moved to the new serial', [fields.serialCosts.ADRB0AAPQ0005, fields.serialPOs.ADRB0AAPQ0005, fields.serialConditions.ADRB0AAPQ0005.testNotes, 'ADRB0AAPQ00005' in fields.serialCosts], [120, 'PO-7', 'ok', false]);

  const ret = INPUT.returnFromCustomer[0].serials;
  eq('8 Mission Hill units back in stock at San Jose, needs testing', ret.every(S => m[S].status === 'in-stock' && m[S].location === SJ && m[S].condition === 'needs-testing' && m[S].used === true), true);
  const recallMv = fields.movements.find(mv => mv.supplier === 'Recalled from deployment' && mv.serials[0] === '1C6A1B7CCE4A');
  eq('recall movement has recallToServicing\'s shape', recallMv && [Object.keys(recallMv), recallMv.product, Number.isInteger(recallMv.id)], [['id', 'type', 'product', 'category', 'location', 'supplier', 'receivedBy', 'serials', 'condition', 'used', 'date'], 'Ubiquiti U7-Lite', true]);
  eq('cost kept', fields.serialCosts['1C6A1B7CCE4A'], 99);
  eq('other Mission Hill unit still deployed there', [st('MH-STAY-1').status, st('MH-STAY-1').customer], ['deployed', MH]);

  eq('lost AMS1 is total loss', st('000168254080961'), { product: 'Adyen AMS1', status: 'total-loss', location: SJ, customer: '', condition: 'fail-tl' });
  eq('...with the note on its condition', fields.serialConditions['000168254080961'], { condition: 'fail-tl', testedBy: 'Recon merge', testedAt: '2026-12-23T00:00:00.000Z', testNotes: INPUT.markLost[0].note });
  eq('batch-mate AMS1 still in stock where it was', [st('000168254080962').status, st('000168254080962').location], ['in-stock', SF]);

  const acts = (await pool.query('SELECT id, uid, email, data FROM activity_log ORDER BY id')).rows;
  eq('7 activity rows', acts.length, 7);
  eq('all as the script user', acts.every(a => a.uid === ACTOR.uid && a.email === 'shaheer.hasnain@aioapp.com'), true);
  eq('data has js/activity.js\'s shape', Object.keys(acts[0].data).sort(), ['actions', 'clientAt', 'detail', 'name', 'role', 'serials', 'summary']);
  eq('detail parses as the ops list', acts.every(a => Array.isArray(JSON.parse(a.data.detail)) && JSON.parse(a.data.detail).every(o => 'action' in o && 'text' in o)), true);
  eq('actions per row', acts.map(a => a.data.actions.join('+')).sort(), ['addMovement', 'addMovement', 'addMovement', 'addMovement+updateSerialCondition', 'editSerialProperties', 'renameSerial', 'setSerialFlags'].sort());
  const edit = acts.find(a => a.data.actions[0] === 'editSerialProperties');
  eq('super-admin edit logs customer before → after', JSON.parse(edit.data.detail)[0].detail.changes, { customer: ['Little Arabia', 'Choco Crepe (2001)'] });
  eq('listActivity returns them', (await store.listActivity({})).length, 7);

  console.log('Second commit');
  const s2 = await dump();
  err = null;
  try { await runMerge(pool, INPUT, { commit: true, now: new Date(), log: quiet }); } catch (e) { err = e; }
  eq('refuses on preconditions', err instanceof PreconditionError, true);
  eq('...because the stock-in serials exist', /already exists/.test(err && err.message), true);
  eq('...and writes nothing', await dump(), s2);
  const cli2 = spawnSync(process.execPath, [root + '/server/scripts/recon-merge-2026-12-23.js', '--commit'], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, PGHOST: '' }, encoding: 'utf8' });
  eq('CLI --commit again exits 2', cli2.status, 2);
  eq('...and writes nothing', await dump(), s2);

  console.log('Mismatch');
  // A batch-level fail-tl on the lost unit's IN: DB.updateSerialCondition scrubs it,
  // which would put the batch-mate back from total loss to in stock — must abort
  await pool.query('TRUNCATE fields, activity_log');
  const fx = fixture();
  fx.movements.find(mv => mv.id === 116).condition = 'fail-tl';
  await store.setFields(fx, 'seed');
  const s3 = await dump();
  const { MismatchError } = require(root + '/server/scripts/recon-merge-2026-12-23.js');
  const lines = [];
  err = null;
  try { await runMerge(pool, INPUT, { commit: true, now: NOW, log: l => lines.push(l) }); } catch (e) { err = e; }
  eq('non-target record change → MismatchError', err instanceof MismatchError, true);
  eq('...printed as MISMATCH for the batch-mate', lines.some(l => l.startsWith('MISMATCH 000168254080962')), true);
  eq('...and rolled back', await dump(), s3);

  await listener.end();
  await pool.end();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
