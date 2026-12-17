// The MDM API's data: computeSerialRecords / computeIncoming in
// functions/inventoryStats.js, checked against the browser rules in
// js/inventory.js (getAllSerialRows, getDeployedSerialRows,
// getRmaTlDispatchedRows, getTotalLossRows). js/inventory.js is a browser IIFE,
// so it is loaded as text and evaluated with a fake DB, as in
// test/transfer-protocol.test.js.
//
//   Run: node test/mdm-api.test.js
//
// Exits non-zero if any assertion fails.
const fs = require('fs');
const path = require('path').resolve(__dirname, '..');
const src = fs.readFileSync(path + '/js/inventory.js', 'utf8');

function makeDB() {
  const d = { movements: [], thresholds: {}, shipments: [], transfers: [], serialCosts: {}, serialConditions: {},
              purchaseOrders: {}, serialPOs: {}, customLocations: [], productRecords: [], pendingDeployments: [],
              orders: [], hubspotCompanyMap: {}, deviceLocationMap: {} };
  return {
    _d: d,
    onReady: fn => fn(),
    getData: () => d,
    addMovement: mv => d.movements.push(mv),
    addMovements: mvs => d.movements.push(...mvs),
    setThreshold: (k, v) => { d.thresholds[k] = v; },
    getThreshold: k => d.thresholds[k] !== undefined ? d.thresholds[k] : 3,
    setSerialCost: (s, c) => { d.serialCosts[s.toUpperCase()] = c; },
    getSerialCost: s => d.serialCosts[s.toUpperCase()] ?? null,
    setSerialPO: (s, po) => { d.serialPOs[s.toUpperCase()] = po; },
    getSerialPO: s => d.serialPOs[s.toUpperCase()] || null,
    getSerialCondition: s => (s.toUpperCase() in d.serialConditions) ? d.serialConditions[s.toUpperCase()] : null,
    getPOUnitCost: () => null,
    getPO: po => d.purchaseOrders[po] || null,
    savePO: (po, rec) => { d.purchaseOrders[po] = { ...rec, poNumber: po }; },
    getProductRecords: () => d.productRecords,
    getSupplierRecords: () => [],
    getCustomLocations: () => d.customLocations,
    addCustomLocation: n => { if (!d.customLocations.includes(n)) d.customLocations.push(n); },
    getCustomSuppliers: () => [],
    getPendingDeployments: () => d.pendingDeployments,
    addPendingDeployment: pd => d.pendingDeployments.push(pd),
    addShipment: sh => d.shipments.push(sh),
    updateShipment: (id, u) => { const i = d.shipments.findIndex(x => x.id === id); if (i > -1) d.shipments[i] = { ...d.shipments[i], ...u }; },
    addTransfer: t => d.transfers.push(t),
    updateTransfer: (id, u) => { const i = d.transfers.findIndex(t => t.id === id); if (i > -1) d.transfers[i] = { ...d.transfers[i], ...u }; },
    getTransfers: () => d.transfers,
    addOrder: o => d.orders.push(o),
    getOrders: () => d.orders,
    updateOrder: (id, u) => { const i = d.orders.findIndex(o => o.id === id); if (i > -1) d.orders[i] = { ...d.orders[i], ...u }; },
  };
}

const DB = makeDB();
const { Inventory } = new Function('DB', src + '\n; return { Inventory };')(DB);
const stats = require(path + '/functions/inventoryStats.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name, extra ?? ''); } };
const eq = (name, a, b) => ok(name + ` (${JSON.stringify(a)} === ${JSON.stringify(b)})`, JSON.stringify(a) === JSON.stringify(b));

const POS = { product: 'Sunmi D3 Pro Data Processing Machine', category: 'POS Terminal' };
const KIOSK = { product: 'AIO Kiosk', category: 'Kiosk' };
const stockIn = (serials, o = {}) => Inventory.stockIn({ supplier: o.supplier || 'Acme', location: o.location || 'San Jose',
  receivedBy: 'Ann', condition: o.condition || '', poNumber: o.poNumber || '',
  products: [{ ...(o.p || POS), serials, unitCost: o.cost ?? 300 }] });
const out = (serials, customer, ref = '') => Inventory.stockOut({ customer, by: 'Pete', ref, serials });

// ── Dataset, built through the real Inventory API ─────────────────────
console.log('\nBuild the dataset');
stockIn(['A-1', 'A-2', 'A-3'], { supplier: 'Sunmi', poNumber: 'PO-100' });
out(['A-1'], 'Taco Place', 'INV-1');                          // deployed, mapped customer
out(['A-2'], 'Burger Barn');                                   // deployed, then ...
Inventory.recallToServicing('A-2', 'San Jose', 'needs-testing', 'Ann');   // ... back in stock
stockIn(['R-1'], { condition: 'rma', cost: 250 });
out(['R-1'], 'Sunmi RMA');                                     // RMA dispatch
stockIn(['T-1'], { condition: 'fail-tl' });
out(['T-1'], 'Write-off');                                     // total loss, dispatched
stockIn(['T-2']);
DB._d.serialConditions['T-2'] = { condition: 'fail-tl' };      // total loss, still in stock
stockIn(['K-1'], { p: KIOSK, cost: 500 });
Inventory.dispatchTransfer({ serials: ['K-1'], toLocation: 'Reno', by: 'Pete' });   // in flight
// deployed → recalled → sent out as RMA: in BOTH the deployed and RMA lists
stockIn(['D-1']);
out(['D-1'], 'Old Cafe');
Inventory.recallToServicing('D-1', 'San Jose', 'rma', 'Ann');
out(['D-1'], 'Sunmi RMA', 'RMA-9');
// deployed → recalled → on a truck: getDeployedSerialRows still lists it
stockIn(['X-1']);
out(['X-1'], 'Old Cafe');
Inventory.recallToServicing('X-1', 'San Jose', 'needs-testing', 'Ann');
Inventory.dispatchTransfer({ serials: ['X-1'], toLocation: 'Dallas', by: 'Pete' });
// supplier shipment with a real serial and an NS- placeholder
Inventory.createShipment({ supplier: 'Epson', location: 'Los Angeles', expectedBy: '2026-12-30', poNumber: 'PO-400',
  products: [{ product: 'Epson TM-L90 Label Printer', category: 'Receipt/Label Printer', serials: ['EP-1', 'NS-EPSON-1-1'], unitCost: 120 }] });
// a movement with no product must not be exported
DB._d.movements.push({ id: 1, type: 'IN', product: '', category: '', location: 'San Jose', serials: ['NOPROD-1'], date: new Date().toISOString() });
// orders: one of each status
['PO-200', 'PO-201', 'PO-202', 'PO-203', 'PO-204'].forEach((po, i) => Inventory.createOrder({ supplier: 'Sunmi', poNumber: po,
  expectedBy: i === 0 ? '2027-01-15' : '', products: [i === 0 ? { ...KIOSK, qty: 2, unitCost: 500 } : { ...POS, qty: 3, unitCost: 300 }] }));
DB._d.orders.forEach((o, i) => { o.id = i + 1; });   // createOrder ids are Date.now(), so they collide here
DB.updateOrder(2, { status: 'partial' });
DB.updateOrder(3, { status: 'in-transit' });
DB.updateOrder(4, { status: 'received' });
DB.updateOrder(5, { status: 'cancelled' });
DB._d.hubspotCompanyMap['Taco Place'] = '9001';
DB._d.deviceLocationMap['Taco Place'] = { businessId: 7, restaurantId: 42, name: 'Taco Place Main' };

const input = { data: DB._d, movements: DB._d.movements, serialCosts: DB._d.serialCosts };
const httpFields = JSON.parse(JSON.stringify(DB._d));   // snapshot for the HTTP API section
const records = stats.computeSerialRecords(input);
const rec = sn => records.find(r => r.serial === sn);

// ── Agreement with the browser lists ──────────────────────────────────
console.log('\nStatus per serial agrees with js/inventory.js');
const all = Inventory.getAllSerialRows();
const deployed = Inventory.getDeployedSerialRows();
const rmaTl = Inventory.getRmaTlDispatchedRows();
const totalLoss = new Set(Inventory.getTotalLossRows().map(r => r.serial));
const inBoth = new Set(deployed.map(r => r.serial).filter(s => rmaTl.some(r => r.serial === s)));
ok('fixture really has a serial on both dispatch lists', inBoth.has('D-1'), [...inBoth]);
ok('fixture really has a deployed serial on a truck', deployed.some(r => r.serial === 'X-1') && all.some(r => r.serial === 'X-1' && r.transferId));

// Expected map, in the precedence documented on computeSerialRecords
const tuple = (status, r, location, customer) => [status, r.product, location, customer, r.cost];
const exp = new Map();
const put = (sn, t) => { if (!exp.has(sn)) exp.set(sn, t); };
all.filter(r => r.transferId).forEach(r => put(r.serial, tuple('in-transit', r, r.location, '')));
all.filter(r => r.status === 'in-stock' && r.product).forEach(r =>
  put(r.serial, tuple(totalLoss.has(r.serial) ? 'total-loss' : 'in-stock', r, r.location, '')));
all.filter(r => r.shipmentId).forEach(r => put(r.serial, tuple('in-transit', r, r.location, '')));
deployed.filter(r => !inBoth.has(r.serial)).forEach(r => put(r.serial, tuple('deployed', r, '', r.customer)));
rmaTl.filter(r => !inBoth.has(r.serial)).forEach(r =>
  put(r.serial, tuple(r.rmaTlType === 'fail-tl' ? 'total-loss' : 'rma', r, '', r.customer)));

const got = new Map(records.map(r => [r.serial, [r.status, r.product, r.location, r.customer, r.cost]]));
for (const [sn, t] of exp) eq(sn, got.get(sn), t);
const extra = [...got.keys()].filter(sn => !exp.has(sn) && !inBoth.has(sn));
eq('no serials beyond the browser lists', extra, []);
eq('one record per serial', records.length, new Set(records.map(r => r.serial.toUpperCase())).size);
ok('serial with no product left out', !rec('NOPROD-1'));

console.log('\nIn-stock fields match getAllSerialRows');
for (const r of all.filter(r => r.status === 'in-stock' && r.product)) {
  const m = rec(r.serial);
  eq(r.serial + ' condition/used/po/received', [m.condition, m.used, m.poNumber, m.receivedDate],
     [r.condition, r.used, r.poNumber, r.receivedDate || null]);
}

// ── Conflicts ─────────────────────────────────────────────────────────
console.log('\nSerials on more than one list');
eq('D-1: latest dispatch (RMA) wins over the stale deployment',
   [rec('D-1').status, rec('D-1').customer, rec('D-1').deployRef], ['rma', 'Sunmi RMA', 'RMA-9']);
eq('X-1: on the truck, not deployed to its old customer',
   [rec('X-1').status, rec('X-1').location, rec('X-1').customer], ['in-transit', 'Dallas', '']);
eq('X-1 agrees with Serial Lookup', Inventory.getSerialInfo('X-1').status, 'in-transit');

// ── Individual records ────────────────────────────────────────────────
console.log('\nRecords');
const a1 = rec('A-1');
eq('A-1 deployed to Taco Place', [a1.status, a1.customer, a1.deployRef], ['deployed', 'Taco Place', 'INV-1']);
eq('A-1 joins HubSpot + AIO dashboard', [a1.hubspotCompanyId, a1.restaurantId, a1.businessId], ['9001', 42, 7]);
ok('A-1 deployedAt is the dispatch date', a1.deployedAt === deployed.find(r => r.serial === 'A-1').date);
eq('A-1 supplier from its PO', [a1.poNumber, a1.supplier], ['PO-100', 'Sunmi']);
eq('A-1 cost', a1.cost, 300);
eq('unmapped customer joins to nulls', [rec('R-1').hubspotCompanyId, rec('R-1').restaurantId, rec('R-1').businessId], [null, null, null]);
eq('A-2 recalled: back in stock, PO supplier kept', [rec('A-2').status, rec('A-2').customer, rec('A-2').supplier, rec('A-2').condition],
   ['in-stock', '', 'Sunmi', 'needs-testing']);
eq('D-1 supplier skips the recall label', rec('D-1').supplier, 'Acme');
eq('R-1 rma', [rec('R-1').status, rec('R-1').cost], ['rma', 250]);
eq('T-1 total loss (dispatched)', rec('T-1').status, 'total-loss');
eq('T-2 total loss (in stock, by serial condition)', [rec('T-2').status, rec('T-2').location, rec('T-2').condition], ['total-loss', 'San Jose', 'fail-tl']);
eq('K-1 in flight to Reno, provenance kept', [rec('K-1').status, rec('K-1').location, rec('K-1').category, rec('K-1').cost],
   ['in-transit', 'Reno', 'Kiosk', 500]);
const ep = rec('EP-1');
eq('EP-1 on the Epson shipment', [ep.status, ep.location, ep.poNumber, ep.supplier, ep.receivedDate, ep.cost],
   ['in-transit', 'Los Angeles', 'PO-400', 'Epson', null, 120]);
ok('serials keep their stored case', records.every(r => r.serial === r.serial.trim()));

// ── Incoming ──────────────────────────────────────────────────────────
console.log('\ncomputeIncoming');
const inc = stats.computeIncoming(input);
eq('one in-transit shipment', inc.shipments.length, 1);
const sh = inc.shipments[0];
eq('shipment header', [sh.poNumber, sh.supplier, sh.location, sh.expectedDate], ['PO-400', 'Epson', 'Los Angeles', '2026-12-30']);
eq('shipment line: NS- counted, not listed', sh.products, [{ product: 'Epson TM-L90 Label Printer', category: 'Receipt/Label Printer', quantity: 2, serials: ['EP-1'], unitCost: 120 }]);
eq('open orders are pending + partial', inc.orders.map(o => [o.poNumber, o.status]), [['PO-200', 'pending'], ['PO-201', 'partial']]);
eq('order line', inc.orders[0].products, [{ product: 'AIO Kiosk', quantity: 2, unitCost: 500 }]);
eq('order expected date', [inc.orders[0].expectedDate, inc.orders[1].expectedDate], ['2027-01-15', null]);
eq('order supplier', inc.orders[0].supplier, 'Sunmi');
Inventory.receiveShipment(DB._d.shipments[0].id, 'Ann');
eq('received shipment drops out', stats.computeIncoming(input).shipments.length, 0);
eq('received serial now in stock', stats.computeSerialRecords(input).find(r => r.serial === 'EP-1').status, 'in-stock');

// ── HTTP API ──────────────────────────────────────────────────────────
(async () => {
  console.log('\nHTTP API');
  const express = require(path + '/server/node_modules/express');
  const { createMdmApi } = require(path + '/server/mdm-api.js');
  const store = { getFields: async () => ({ fields: httpFields }) };
  const serve = (env) => new Promise(resolve => {
    const app = express();
    app.use('/mdm/v1', createMdmApi({ store, env }));
    const srv = app.listen(0, () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}/mdm/v1` }));
  });
  const KEY = 'test-key-123';
  const { srv, base } = await serve({ MDM_API_KEY: KEY });
  const open = await serve({});
  const auth = { headers: { Authorization: 'Bearer ' + KEY } };
  const get = async (p, init = auth) => { const r = await fetch(base + p, init); return { status: r.status, body: await r.json() }; };
  try {
    eq('no header -> 401', (await get('/serials', {})).status, 401);
    eq('wrong key -> 401', (await get('/serials', { headers: { Authorization: 'Bearer nope' } })).status, 401);
    eq('key unset in env -> 401 even with a header', (await fetch(open.base + '/serials', { headers: { Authorization: 'Bearer ' + KEY } })).status, 401);
    const all = await get('/serials');
    eq('right key -> 200', all.status, 200);
    eq('count matches computeSerialRecords', [all.body.count, all.body.serials.length], [records.length, records.length]);
    const dep = await get('/serials?status=deployed');
    ok('?status=deployed filters', dep.body.count > 0 && dep.body.count < all.body.count && dep.body.serials.every(r => r.status === 'deployed'));
    const rest = await get('/serials?restaurantId=42');
    ok('?restaurantId=42 filters', rest.body.count > 0 && rest.body.serials.every(r => r.restaurantId === 42 && r.customer === 'Taco Place'));
    const one = await get('/serials/' + encodeURIComponent(' a-1 '));
    eq('lowercased serial -> record with cost', [one.status, one.body.serial, one.body.cost], [200, 'A-1', 300]);
    eq('unknown serial -> 404', (await get('/serials/NOPE-0')).status, 404);
    const incoming = await get('/incoming');
    eq('/incoming has the shipment', [incoming.status, incoming.body.shipments.map(s => s.poNumber)], [200, ['PO-400']]);
    eq('POST -> 405', (await get('/serials', { ...auth, method: 'POST' })).status, 405);
  } finally { srv.close(); open.srv.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
