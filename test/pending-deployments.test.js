// Staging and confirming deployments (Stock Out → Stage, Stock Deployed → Confirm)
// against the real js/inventory.js with a fake DB, as in transfer-protocol.test.js.
//
//   Run: node test/pending-deployments.test.js
const fs = require('fs');
const path = require('path').resolve(__dirname, '..');
const src = fs.readFileSync(path + '/js/inventory.js', 'utf8');

const d = { movements: [], thresholds: {}, shipments: [], transfers: [], serialCosts: {}, serialConditions: {},
            purchaseOrders: {}, serialPOs: {}, customLocations: [], productRecords: [], pendingDeployments: [] };
const DB = {
  onReady: fn => fn(), getData: () => d,
  addMovement: mv => d.movements.push(mv),
  addMovements: mvs => d.movements.push(...mvs),
  setThreshold: (k, v) => { d.thresholds[k] = v; }, getThreshold: k => d.thresholds[k] ?? 3,
  setSerialCost: (s, c) => { d.serialCosts[s.toUpperCase()] = c; }, getSerialCost: s => d.serialCosts[s.toUpperCase()] ?? null,
  setSerialPO: (s, po) => { d.serialPOs[s.toUpperCase()] = po; }, getSerialPO: s => d.serialPOs[s.toUpperCase()] || null,
  getSerialCondition: () => null, getPOUnitCost: () => null, getPO: () => null, savePO: () => {},
  getProductRecords: () => d.productRecords, getSupplierRecords: () => [],
  getCustomLocations: () => d.customLocations, addCustomLocation: n => { if (!d.customLocations.includes(n)) d.customLocations.push(n); },
  getCustomSuppliers: () => [], getTransfers: () => d.transfers, getOrders: () => [], updateOrder: () => {},
  getPendingDeployments: () => d.pendingDeployments,
  addPendingDeployment: pd => d.pendingDeployments.push(pd),
  removePendingDeployment: id => { d.pendingDeployments = d.pendingDeployments.filter(p => p.id !== id); },
  updatePendingDeployment: (id, u) => { const i = d.pendingDeployments.findIndex(p => p.id === id); if (i > -1) d.pendingDeployments[i] = { ...d.pendingDeployments[i], ...u }; },
};
const { Inventory } = new Function('DB', src + '\n; return { Inventory };')(DB);

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name, extra ?? ''); } };
const eq = (name, a, b) => ok(name + ` (${JSON.stringify(a)} === ${JSON.stringify(b)})`, JSON.stringify(a) === JSON.stringify(b));
const throws = (name, fn, match) => {
  try { fn(); fail++; console.log('  ✗ ' + name + ' — no error thrown'); }
  catch (e) { if (!match || e.message.includes(match)) { pass++; console.log('  ✓ ' + name + ' → "' + e.message + '"'); } else { fail++; console.log('  ✗ ' + name + ' — wrong error: ' + e.message); } }
};
const outs = sn => d.movements.filter(m => m.type === 'OUT' && m.serials.includes(sn)).length;

Inventory.stockIn({ supplier: 'Sunmi', location: 'San Jose', receivedBy: 'Ann', condition: '',
  products: [{ product: 'Sunmi D3 Pro', category: 'POS', serials: ['POS-1', 'POS-2'], unitCost: 500 },
             { product: 'Cash Drawer', category: 'Peripheral', serials: ['CD-1'], unitCost: 50 }] });

console.log('\nStaging two rows in the same millisecond gives every record its own id');
const realNow = Date.now; Date.now = () => 1796689401299;
Inventory.stagePendingDeployment({ customer: 'Belmont', serials: ['POS-1'] });
Inventory.stagePendingDeployment({ customer: 'Belmont', serials: ['CD-1'] });
Date.now = realNow;
const ids = d.pendingDeployments.map(p => p.id);
eq('two records', ids.length, 2);
ok('ids are different', new Set(ids).size === 2, ids);

console.log('\nA confirmed record that comes back (stale snapshot) does not deploy twice');
const pd = d.pendingDeployments.find(p => p.serials.includes('POS-1'));
const copy = JSON.parse(JSON.stringify(pd));
Inventory.confirmDeployment(pd.id, ['POS-1']);
eq('one OUT for POS-1', outs('POS-1'), 1);
ok('record removed', !d.pendingDeployments.some(p => p.id === pd.id));
d.pendingDeployments.push(copy);                    // what the stale snapshot did
Inventory.confirmDeployment(copy.id, ['POS-1']);    // the second click
eq('still one OUT for POS-1', outs('POS-1'), 1);
ok('record removed again', !d.pendingDeployments.some(p => p.id === copy.id));

console.log('\nStage all is all-or-nothing');
const before = d.pendingDeployments.length;
throws('one bad serial stops every row', () => Inventory.checkStageable(['POS-2', 'NOPE-9']), 'Not in Stock Holding: NOPE-9');
throws('a serial in two rows is caught', () => Inventory.checkStageable(['POS-2', 'POS-2']), 'more than once: POS-2');
throws('an already-staged serial is caught', () => Inventory.checkStageable(['POS-2', 'CD-1']), 'Already staged for deployment: CD-1');
eq('nothing new was staged', d.pendingDeployments.length, before);
Inventory.checkStageable(['POS-2']);
ok('a good list passes', true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
