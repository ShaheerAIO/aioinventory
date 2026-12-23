// Discrepant serial flags: DB.getSerialFlag / isSerialDiscrepant / clearSerialDiscrepant,
// rename carry-over, and the MDM API's `discrepant` field. db.js is a browser IIFE, so
// the functions are lifted out as text and run against a plain data object.
//
//   Run: node test/serial-flags.test.js
const fs = require('fs');
const root = require('path').resolve(__dirname, '..');
const dbSrc = fs.readFileSync(root + '/js/db.js', 'utf8');
const stats = require(root + '/functions/inventoryStats.js');

const d = { movements: [], serialCosts: {}, serialPOs: {}, serialConditions: {}, serialEvents: {}, serialFlags: {} };
const persisted = [];
const grab = n => dbSrc.match(new RegExp('  function ' + n + '[\\s\\S]*?\\n  }\\n'))[0];
const names = ['getSerialFlag', 'isSerialDiscrepant', 'clearSerialDiscrepant', 'editSerialProperties', 'renameSerial'];
const lib = new Function('_data', 'SAVE_FIELDS', '_persist',
  names.map(grab).join('\n') + '\nreturn { ' + names.join(', ') + ' };')(d, [], f => { persisted.push(f); return Promise.resolve(); });

let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.error('FAIL', m); } };

d.serialFlags.N1 = { discrepant: true, note: 'x', by: 'Recon', at: '2026-12-23T00:00:00Z' };
ok(lib.isSerialDiscrepant('N1') === true, 'discrepant true');
ok(lib.isSerialDiscrepant('n1') === true, 'case-insensitive');
ok(lib.isSerialDiscrepant('N2') === false, 'unflagged false');
ok(lib.getSerialFlag('n1').note === 'x', 'getSerialFlag');

// rename carries the flag
d.movements = [{ id: 1, type: 'IN', product: 'P', location: 'L', date: '2026-01-01', serials: ['N1'] }];
lib.editSerialProperties('N1', { serial: 'N9' }, 'typo');
ok(lib.isSerialDiscrepant('N9') && !lib.isSerialDiscrepant('N1'), 'rename carries flag');

d.serialCosts = {};
lib.renameSerial('N9', 'N10');
ok(lib.isSerialDiscrepant('N10') && !lib.isSerialDiscrepant('N9'), 'renameSerial carries flag');
lib.renameSerial('N10', 'N9');

lib.clearSerialDiscrepant('n9');
ok(!lib.isSerialDiscrepant('N9') && !('N9' in d.serialFlags), 'clear removes key');
ok(persisted.some(f => f.includes('serialFlags')), 'clear persists serialFlags');

// MDM API record
const movements = [{ id: 1, type: 'IN', product: 'P', category: 'C', location: 'L', date: '2026-01-01', serials: ['A1', 'B2'] }];
const recs = stats.computeSerialRecords({ data: { serialFlags: { A1: { discrepant: true } } }, movements });
const by = Object.fromEntries(recs.map(r => [r.serial, r]));
ok(by.A1 && by.A1.discrepant === true, 'record discrepant true');
ok(by.B2 && by.B2.discrepant === false, 'record discrepant false');

console.log(fail ? fail + ' failed' : 'all passed');
process.exit(fail ? 1 : 0);
