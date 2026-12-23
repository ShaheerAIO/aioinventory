#!/usr/bin/env node
/**
 * recon-merge-2026-12-23.js — one-off data fix from the MDM / AIO dashboard
 * reconciliation of 2026-12-23. Input: recon-merge-2026-12-23.json next to this file.
 *
 *   node server/scripts/recon-merge-2026-12-23.js            # dry run: report, then ROLLBACK
 *   node server/scripts/recon-merge-2026-12-23.js --commit   # same, then COMMIT (+ NOTIFY browsers)
 *
 * Connects like server/index.js: DATABASE_URL, or PGHOST/PGUSER/PGPASSWORD/PGDATABASE,
 * with DB_SSL_CA for verified TLS (RDS).
 *
 * Everything happens in ONE transaction with every `fields` row locked (FOR UPDATE).
 * Each change writes exactly the records the app writes for the same UI action
 * (js/inventory.js / js/db.js); the activity rows have the shape js/activity.js sends.
 *   stockIn            Inventory.stockIn            (Stock In form)
 *   serialFlags        the discrepant flag the UI reads (DB.getSerialFlag / isSerialDiscrepant)
 *   stockOutToCustomer Inventory.stockOut           (Stock Out form)
 *   changeCustomer     Inventory.superEditSerial → DB.editSerialProperties, { customer }
 *   renameSerial       DB.editSerialProperties' serial branch (+ serialFlags, as DB.renameSerial)
 *   returnFromCustomer Inventory.recallToServicing  (Recall to Servicing, condition needs-testing)
 *   markLost           Inventory.recallToServicing, then DB.updateSerialCondition 'fail-tl'
 *                      (Servicing → test outcome Total Loss)
 *
 * Preconditions are checked first; any failure aborts with nothing written, so a
 * second --commit refuses instead of applying twice. After applying, every target
 * serial's record (computeSerialRecords, re-read from the database inside the
 * transaction) must match the intent and no other serial's record may change;
 * otherwise it prints MISMATCH, rolls back and exits non-zero.
 */
const fs = require('fs');
const path = require('path');
const { computeSerialRecords } = require('../../functions/inventoryStats');

const ACTOR = { uid: 'script:recon-merge-2026-12-23', email: 'shaheer.hasnain@aioapp.com', name: 'Recon merge script', role: 'script' };
const BY = 'Recon merge';                       // the "by" / "receivedBy" / "testedBy" the app would show
const REF = 'Recon merge 2026-12-23';           // Stock Out reference
const FLAG_NOTE = 'Recon merge Dec 23 2026: not confirmed in MDM or AIO dashboard';
const DEFAULT_INPUT = path.join(__dirname, 'recon-merge-2026-12-23.json');

class PreconditionError extends Error {}
class MismatchError extends Error {}
const DRY_RUN = Symbol('dry run');

const up = s => String(s).trim().toUpperCase();
const clone = v => JSON.parse(JSON.stringify(v));

// The product catalog as js/inventory.js builds it (HARDCODED_PRODUCTS + productRecords,
// refreshProducts). Read from the browser file so the list can't drift.
function hardcodedProducts() {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'inventory.js'), 'utf8');
  const block = src.slice(src.indexOf('const HARDCODED_PRODUCTS'), src.indexOf('];', src.indexOf('const HARDCODED_PRODUCTS')));
  const out = {};
  for (const m of block.matchAll(/name:\s*'([^']+)',\s*category:\s*'([^']+)'/g)) out[m[1]] = m[2];
  if (!Object.keys(out).length) throw new Error('Could not read HARDCODED_PRODUCTS from js/inventory.js');
  return out;
}
function catalogCategory(product, productRecords, movements) {
  let cat = hardcodedProducts()[product];
  for (const r of productRecords || []) {
    if (r && r.name === product) cat = cat === undefined ? (r.category || 'Other') : (r.category || cat);
  }
  if (cat) return cat;
  // Not in the catalog: the form leaves category to the user — take what earlier receipts used
  const prev = movements.filter(m => m.type === 'IN' && m.product === product && m.category).pop();
  return prev ? prev.category : null;
}

// js/activity.js mvText
function mvText(mv) {
  const q = `${(mv.serials || []).length}× ${mv.product}`;
  if (mv.type === 'IN') return `Stock in: ${q} at ${mv.location || '—'}${mv.poNumber ? ` (PO ${mv.poNumber})` : ''}`;
  if (mv.isRmaTl) return `${mv.rmaTlType || 'RMA/TL'}: ${q}`;
  return `Stock out: ${q}${mv.customer ? ` → ${mv.customer}` : ''}`;
}

/**
 * Apply the merge. Returns { committed, report: string[], changedFields, activityIds }.
 * Throws PreconditionError (nothing written) or MismatchError (rolled back).
 */
async function runMerge(pool, input, { commit = false, now = new Date(), log = console.log } = {}) {
  const { createStore } = require('../store');
  const store = createStore(pool);
  input = clone(input);
  const report = [];
  const say = s => { report.push(s); log(s); };
  let result;

  try {
    await store.tx(async c => {
      // ── Load and lock ────────────────────────────────────────────────
      await c.query(`INSERT INTO fields (name, value) VALUES ('serialFlags', '{}') ON CONFLICT (name) DO NOTHING`);
      const { rows } = await c.query('SELECT name, value FROM fields ORDER BY name FOR UPDATE');
      const orig = {};
      rows.forEach(r => { orig[r.name] = r.value; });
      const d = clone(orig);
      ['movements', 'shipments', 'transfers', 'pendingDeployments', 'productRecords'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
      ['serialCosts', 'serialConditions', 'serialPOs', 'serialEvents', 'serialFlags'].forEach(k => { if (!d[k] || typeof d[k] !== 'object') d[k] = {}; });

      const recordsOf = data => {
        const flags = data.serialFlags || {};
        const m = new Map();
        computeSerialRecords({ data, movements: data.movements || [], serialCosts: data.serialCosts || {} }).forEach(r => {
          const S = up(r.serial);
          m.set(S, { serial: r.serial, product: r.product, category: r.category, status: r.status, location: r.location,
            customer: r.customer, condition: r.condition, discrepant: !!(flags[S] && flags[S].discrepant === true) });
        });
        return m;
      };
      const before = recordsOf(d);

      // Where a serial appears outside the movement ledger
      const inMovements = new Set(d.movements.flatMap(mv => (mv.serials || []).map(up)));
      const inShipments = new Set(d.shipments.flatMap(sh => (sh.products || []).flatMap(p => (p.serials || []).map(up))));
      const inTransfers = new Set(d.transfers.flatMap(t => (t.products || []).flatMap(p => (p.serials || []).map(up))));
      const inPending   = new Set(d.pendingDeployments.flatMap(p => (p.serials || []).map(up)));
      const customers   = new Set(d.movements.filter(m => m.customer).map(m => m.customer));   // Inventory.getCustomers

      // ── Preconditions ────────────────────────────────────────────────
      const problems = [];
      const seen = new Map();
      const claim = (serial, op) => {
        const S = up(serial);
        if (seen.has(S)) problems.push(`${S} appears in both ${seen.get(S)} and ${op}`);
        seen.set(S, op);
        return S;
      };
      const desc = r => r ? `${r.status}${r.location ? ' at ' + r.location : ''}${r.customer ? ' → ' + r.customer : ''} (${r.product})` : 'not on record';
      const needDeployed = (S, customer, op) => {
        const r = before.get(S);
        if (!r || r.status !== 'deployed' || r.customer !== customer) problems.push(`${op}: ${S} should be deployed to "${customer}", is ${desc(r)}`);
        if (inPending.has(S)) problems.push(`${op}: ${S} is staged in a pending deployment`);
      };

      const stockIn = input.stockIn || [];
      const intents = new Map();   // SERIAL -> { op, expect }
      stockIn.forEach(g => {
        const cat = catalogCategory(g.product, d.productRecords, d.movements);
        if (!cat) problems.push(`stockIn: no category for "${g.product}" — not in the catalog or any earlier receipt`);
        g.category = cat;
        g.serials.forEach(s => {
          const S = claim(s, 'stockIn');
          if (inMovements.has(S) || inShipments.has(S) || inTransfers.has(S) || inPending.has(S) || before.has(S))
            problems.push(`stockIn: ${S} already exists (${desc(before.get(S))}) — refusing to receive it again`);
          intents.set(S, { op: 'stockIn', expect: { product: g.product, status: 'in-stock', location: g.location, customer: '', discrepant: !!g.discrepant } });
        });
      });

      (input.stockOutToCustomer || []).forEach(g => {
        if (!customers.has(g.customer)) problems.push(`stockOutToCustomer: customer "${g.customer}" does not exist yet — check the spelling`);
        g.serials.forEach(s => {
          const S = claim(s, 'stockOutToCustomer');
          const r = before.get(S);
          if (!r || r.status !== 'in-stock' || r.location !== 'San Jose Office') problems.push(`stockOutToCustomer: ${S} should be in stock at San Jose Office, is ${desc(r)}`);
          else if (!/nugget/i.test(r.product)) problems.push(`stockOutToCustomer: ${S} is ${r.product}, expected an AIO Nugget`);
          if (inPending.has(S)) problems.push(`stockOutToCustomer: ${S} is staged in a pending deployment`);
          intents.set(S, { op: 'stockOut', expect: { product: r && r.product, status: 'deployed', location: '', customer: g.customer, discrepant: !!(r && r.discrepant) } });
        });
      });

      (input.changeCustomer || []).forEach(g => {
        if (!customers.has(g.to)) problems.push(`changeCustomer: customer "${g.to}" does not exist yet — check the spelling`);
        g.serials.forEach(s => {
          const S = claim(s, 'changeCustomer');
          needDeployed(S, g.from, 'changeCustomer');
          const r = before.get(S);
          intents.set(S, { op: 'changeCustomer', expect: { product: r && r.product, status: 'deployed', location: r && r.location, customer: g.to, discrepant: !!(r && r.discrepant) } });
        });
      });

      const renames = input.renameSerial || [];
      renames.forEach(({ from, to }) => {
        const F = claim(from, 'renameSerial'), T = claim(to, 'renameSerial');
        const r = before.get(F);
        if (!r || !inMovements.has(F)) problems.push(`renameSerial: ${F} is not on the movement ledger (${desc(r)})`);
        else if (!['in-stock', 'deployed', 'rma', 'total-loss'].includes(r.status)) problems.push(`renameSerial: ${F} is ${desc(r)} — only stock or dispatched units can be renamed`);
        if (inShipments.has(F) || inTransfers.has(F) || inPending.has(F)) problems.push(`renameSerial: ${F} is on a shipment, transfer or staged deployment — rename it there by hand first`);
        if (inMovements.has(T) || inShipments.has(T) || inTransfers.has(T) || inPending.has(T) || before.has(T)) problems.push(`renameSerial: target ${T} already exists (${desc(before.get(T))})`);
        ['serialCosts', 'serialPOs', 'serialConditions', 'serialEvents', 'serialFlags'].forEach(f => { if (d[f][T] !== undefined) problems.push(`renameSerial: ${f} already has an entry for ${T}`); });
        intents.set(F, { op: 'renameSerial (old)', expect: null });
        intents.set(T, { op: 'renameSerial (new)', expect: r ? { product: r.product, status: r.status, location: r.location, customer: r.customer, discrepant: r.discrepant } : null, was: F });
      });

      (input.returnFromCustomer || []).forEach(g => g.serials.forEach(s => {
        const S = claim(s, 'returnFromCustomer');
        needDeployed(S, g.customer, 'returnFromCustomer');
        const r = before.get(S);
        intents.set(S, { op: 'returnFromCustomer', expect: { product: r && r.product, status: 'in-stock', location: g.toLocation, customer: '', discrepant: !!(r && r.discrepant) } });
      }));

      const LOST_LOCATION = 'San Jose Office';
      (input.markLost || []).forEach(g => {
        const S = claim(g.serial, 'markLost');
        needDeployed(S, g.customer, 'markLost');
        const r = before.get(S);
        intents.set(S, { op: 'markLost', expect: { product: r && r.product, status: 'total-loss', location: LOST_LOCATION, customer: '', discrepant: !!(r && r.discrepant), condition: 'fail-tl' } });
      });

      if (problems.length) throw new PreconditionError('Preconditions failed — nothing was changed:\n  - ' + problems.join('\n  - '));

      // ── Apply, as the app would ──────────────────────────────────────
      const iso = now.toISOString();
      const nowMs = now.getTime();
      const usedIds = new Set(d.movements.map(m => m && m.id));
      const intId = () => { let id = nowMs; while (usedIds.has(id)) id++; usedIds.add(id); return id; };          // Date.now() / now + i
      const floatId = () => { let id; do { id = nowMs + Math.random(); } while (usedIds.has(id)); usedIds.add(id); return id; };  // Date.now() + Math.random()
      const entries = [];   // activity rows, each a list of ops { action, text, detail, serials }
      const mvsOf = S => d.movements.filter(mv => (mv.serials || []).some(x => up(x) === S));

      // Stock In — Inventory.stockIn: one IN per product row, no PO, no cost, condition ''
      if (stockIn.length) {
        const ops = stockIn.map(g => {
          const mv = {
            id: floatId(), type: 'IN',
            product: g.product, category: g.category, location: g.location,
            supplier: '', receivedBy: BY,
            condition: '', used: false,
            poNumber: '',
            serials: g.serials.map(up),
            date: iso,
          };
          d.movements.push(mv);
          return { action: 'addMovement', text: mvText(mv), detail: mv, serials: mv.serials };
        });
        entries.push(ops);

        // Discrepant flags — the contract with the UI (DB.getSerialFlag)
        const flagged = stockIn.filter(g => g.discrepant).flatMap(g => g.serials.map(up));
        if (flagged.length) {
          const flag = { discrepant: true, note: FLAG_NOTE, by: BY, at: iso };
          flagged.forEach(S => { d.serialFlags[S] = { ...flag }; });
          entries.push([{ action: 'setSerialFlags', text: `Marked discrepant: ${flagged.length} serial(s) — ${FLAG_NOTE}`, detail: { flag, serials: flagged }, serials: flagged }]);
        }
      }

      // Stock Out — Inventory.stockOut: one OUT per product||location bucket
      for (const g of input.stockOutToCustomer || []) {
        const buckets = {};   // getInventoryMap
        d.movements.forEach(mv => {
          const k = mv.product + '||' + (mv.location || '');
          if (!buckets[k]) buckets[k] = { product: mv.product, category: mv.category || '', location: mv.location || '', inStock: new Set() };
          mv.serials.forEach(s => (mv.type === 'IN' ? buckets[k].inStock.add(s) : buckets[k].inStock.delete(s)));
        });
        const groups = {};
        g.serials.forEach(want => {
          Object.values(buckets).forEach(v => {
            const s = [...v.inStock].find(x => up(x) === up(want));
            if (s === undefined) return;
            const k = v.product + '||' + v.location;
            if (!groups[k]) groups[k] = { product: v.product, location: v.location, category: v.category, serials: [] };
            groups[k].serials.push(s);
          });
        });
        // getSerialConditionMap — an RMA / total-loss unit goes out flagged
        const condOf = s => {
          const S = up(s);
          if (S in d.serialConditions) return d.serialConditions[S].condition || '';
          const inMv = d.movements.filter(m => m.type === 'IN' && m.serials.some(x => up(x) === S)).pop();
          return inMv && inMv.condition !== 'used' ? (inMv.condition || '') : '';
        };
        let i = 0;
        const ops = Object.values(groups).map(gr => {
          const isRmaTl = gr.serials.some(s => ['rma', 'fail-tl'].includes(condOf(s)));
          const rmaTlType = gr.serials.some(s => condOf(s) === 'fail-tl') ? 'fail-tl' : 'rma';
          const mv = { id: nowMs + (i++), type: 'OUT', product: gr.product, category: gr.category, location: gr.location, customer: g.customer, by: BY, ref: REF, serials: gr.serials, date: iso, ...(isRmaTl ? { isRmaTl: true, rmaTlType } : {}) };
          while (usedIds.has(mv.id)) mv.id = nowMs + (i++);
          usedIds.add(mv.id);
          d.movements.push(mv);
          return { action: 'addMovement', text: mvText(mv), detail: mv, serials: mv.serials };
        });
        entries.push(ops);
      }

      // getEditableProperties (dispatched unit) — the "before" js/activity.js logs for a super admin edit
      const editableProps = S => {
        const mine = mvsOf(S);
        const inMv = mine.filter(m => m.type === 'IN').pop() || {};
        const out = mine.filter(m => m.type === 'OUT').pop() || {};
        const sc = S in d.serialConditions ? d.serialConditions[S] : null;
        return {
          status: 'dispatched',
          serial: (mine[0] && mine[0].serials.find(x => up(x) === S)) || S,
          product: inMv.product || out.product || '',
          location: inMv.location || '',
          receivedDate: inMv.receivedDate || inMv.date || '',
          supplier: inMv.supplier || '',
          poNumber: inMv.poNumber || d.serialPOs[S] || '',
          cost: d.serialCosts[S] ?? null,
          used: inMv.used === true || inMv.condition === 'used',
          condition: sc ? (sc.condition || '') : (inMv.condition === 'used' ? '' : (inMv.condition || '')),
          testedBy: sc ? (sc.testedBy || '') : (inMv.testedBy || ''),
          testedAt: sc ? (sc.testedAt || '') : (inMv.testedAt || ''),
          testNotes: sc ? (sc.testNotes || '') : (inMv.testNotes || ''),
          customer: out.customer || '', deployedDate: out.date || '', ref: out.ref || '', by: out.by || '',
        };
      };

      // Change customer — DB.editSerialProperties(serial, { customer }, reason)
      for (const g of input.changeCustomer || []) {
        const reason = `Recon merge 2026-12-23: deployed at ${g.to}, not ${g.from} (MDM / AIO dashboard)`;
        const ops = g.serials.map(serial => {
          const S = up(serial);
          const beforeProps = editableProps(S);
          const movementsBefore = mvsOf(S).map(({ serials, ...m }) => ({ ...m, batchSize: (serials || []).length }));
          const mvs = d.movements;
          const idx = [];
          mvs.forEach((mv, i) => { if (mv.serials.some(x => up(x) === S)) idx.push(i); });
          const lastIn = [...idx].reverse().find(i => mvs[i].type === 'IN');
          const lastOut = [...idx].reverse().find(i => mvs[i].type === 'OUT');
          const deployed = lastOut != null && (lastIn == null || lastOut > lastIn);
          if (deployed) {
            const mv = mvs[lastOut];
            const mine = mv.serials.filter(x => up(x) === S);
            if (mine.length === mv.serials.length) mvs[lastOut] = { ...mv, customer: g.to };
            else mvs.splice(lastOut, 1,
              { ...mv, serials: mv.serials.filter(x => up(x) !== S) },
              { ...mv, customer: g.to, id: floatId(), splitFrom: mv.id, serials: mine });
          }
          const show = v => v == null || v === '' ? '—' : String(v);
          return {
            action: 'editSerialProperties',
            text: `SUPER ADMIN edit of ${beforeProps.serial} — customer: ${show(beforeProps.customer)} → ${show(g.to)} — reason: ${reason}`,
            detail: { serial: beforeProps.serial, reason, changes: { customer: [beforeProps.customer ?? null, g.to] }, before: beforeProps, movementsBefore },
            serials: [beforeProps.serial],
          };
        });
        entries.push(ops);
      }

      // Rename — editSerialProperties' serial branch, plus serialFlags as DB.renameSerial now does
      for (const { from, to } of renames) {
        const F = up(from), T = up(to);
        const touched = [];
        let n = 0;
        d.movements = d.movements.map(mv => mv.serials.some(x => up(x) === F)
          ? (n++, { ...mv, serials: mv.serials.map(x => up(x) === F ? T : x) }) : mv);
        touched.push(`movements (${n})`);
        ['serialCosts', 'serialPOs', 'serialConditions', 'serialEvents', 'serialFlags'].forEach(f => {
          if (d[f][F] !== undefined) { d[f][T] = d[f][F]; delete d[f][F]; touched.push(f); }
        });
        entries.push([{ action: 'renameSerial', text: `Serial renamed: ${F} → ${T}`, detail: { from: F, to: T, reason: 'Typo fix (recon merge 2026-12-23)', fields: touched }, serials: [F, T] }]);
      }

      // Recall to Servicing — Inventory.recallToServicing
      const recall = (serial, location, condition) => {
        const S = up(serial);
        const origIn = [...d.movements].reverse().find(m => m.type === 'IN' && m.serials.map(up).includes(S));
        if (!origIn) throw new PreconditionError(`Cannot find original stock-in record for ${S} — nothing was changed`);
        const mv = {
          id: intId(), type: 'IN',
          product: origIn.product, category: origIn.category,
          location,
          supplier: 'Recalled from deployment',
          receivedBy: BY,
          serials: [S],
          condition: condition || 'needs-testing',
          used: true,
          date: iso,
        };
        d.movements.push(mv);
        // recallToServicing then re-sets serialCosts[S] to the value it already has — no change
        return { action: 'addMovement', text: mvText(mv), detail: mv, serials: [S] };
      };

      for (const g of input.returnFromCustomer || []) {
        entries.push(g.serials.map(s => recall(s, g.toLocation, 'needs-testing')));
      }

      // Lost — recalled, then the Servicing test outcome "Total Loss" (DB.updateSerialCondition)
      for (const g of input.markLost || []) {
        const S = up(g.serial);
        const op1 = recall(S, LOST_LOCATION, 'needs-testing');
        const testedDate = iso.slice(0, 10);
        d.serialConditions[S] = { condition: 'fail-tl', testedBy: BY, testedAt: testedDate + 'T00:00:00.000Z', testNotes: g.note };
        const scrubbed = [];
        d.movements = d.movements.map(mv => {
          if (mv.type === 'IN' && (mv.condition || '') !== '' && mv.serials.some(x => up(x) === S)) { scrubbed.push(mv.id); return { ...mv, condition: '' }; }
          return mv;
        });
        entries.push([op1, {
          action: 'updateSerialCondition', text: `Condition of ${S} set to fail-tl`,
          detail: { testedBy: BY, testedDate, notes: g.note, customer: g.customer, scrubbedMovementConditions: scrubbed }, serials: [S],
        }]);
      }

      // ── Write ────────────────────────────────────────────────────────
      // (a field missing from the database that is still just the empty default above is not a change)
      const isEmpty = v => (Array.isArray(v) ? v : Object.keys(v || {})).length === 0;
      const changedFields = Object.keys(d).filter(k => JSON.stringify(d[k]) !== JSON.stringify(orig[k]) && !(orig[k] === undefined && isEmpty(d[k])));
      let version = 0;
      for (const name of changedFields) {
        // Same statement as store.js _write (not exported; it must run on this transaction)
        const { rows: [w] } = await c.query(
          `INSERT INTO fields (name, value) VALUES ($1, $2)
           ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, version = nextval('change_seq'), updated_at = now()
           RETURNING version`, [name, JSON.stringify(d[name])]);
        version = Math.max(version, Number(w.version));
      }
      const activityIds = [];
      for (const ops of entries) {
        const serials = [...new Set(ops.flatMap(o => o.serials || []).filter(Boolean).map(s => String(s).toUpperCase()))];
        let detail = JSON.stringify(ops.map(o => ({ action: o.action, text: o.text, detail: o.detail ?? null })));
        if (detail.length > 200000) detail = detail.slice(0, 200000) + '…[truncated]';
        const id = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
        activityIds.push(id);
        const data = {
          clientAt: iso, name: ACTOR.name, role: ACTOR.role,
          summary: ops.map(o => o.text).join(' · ').slice(0, 1000),
          actions: [...new Set(ops.map(o => o.action))],
          serials: serials.slice(0, 2000),
          detail,
        };
        await c.query('INSERT INTO activity_log (id, uid, email, data) VALUES ($1, $2, $3, $4)', [id, ACTOR.uid, ACTOR.email, JSON.stringify(data)]);
      }
      // Delivered only if the transaction commits (store.js notify payload)
      if (changedFields.length) await c.query('SELECT pg_notify($1, $2)', ['changes', JSON.stringify({ fields: changedFields, version, clientId: null })]);

      // ── Verify against what is now in the database ───────────────────
      const { rows: rows2 } = await c.query('SELECT name, value FROM fields');
      const written = {};
      rows2.forEach(r => { written[r.name] = r.value; });
      const after = recordsOf(written);
      const pick = r => r ? { product: r.product, status: r.status, location: r.location, customer: r.customer, discrepant: r.discrepant } : null;
      const fmt = r => r ? JSON.stringify({ ...pick(r), condition: r.condition }) : '—';

      const mismatches = [];
      say(`Recon merge 2026-12-23 — ${commit ? 'COMMIT' : 'DRY RUN'} at ${iso}`);
      say('');
      say('Per serial (before → after):');
      for (const [S, it] of intents) {
        const b = it.op === 'renameSerial (new)' ? before.get(it.was) : before.get(S);
        const a = after.get(S);
        let bad = '';
        if (it.expect === null) { if (a) bad = 'should no longer exist'; }
        else if (!a) bad = 'missing after';
        else {
          const diff = Object.keys(it.expect).filter(k => (it.expect[k] ?? '') !== (a[k] ?? ''));
          if (diff.length) bad = diff.map(k => `${k}: want ${JSON.stringify(it.expect[k])}, got ${JSON.stringify(a[k])}`).join('; ');
        }
        if (bad) mismatches.push(`${S} [${it.op}] ${bad}`);
        say(`  ${bad ? 'MISMATCH ' : ''}${S.padEnd(28)} ${it.op.padEnd(20)} ${fmt(b)} → ${fmt(a)}${bad ? '   ← ' + bad : ''}`);
      }
      // Nothing else may move
      const keys = new Set([...before.keys(), ...after.keys()]);
      for (const S of keys) {
        if (intents.has(S)) continue;
        if (JSON.stringify(pick(before.get(S))) !== JSON.stringify(pick(after.get(S))))
          mismatches.push(`${S} [not a target] changed: ${fmt(before.get(S))} → ${fmt(after.get(S))}`);
      }
      const totals = m => { const t = {}; for (const r of m.values()) t[r.status] = (t[r.status] || 0) + 1; return t; };
      const tb = totals(before), ta = totals(after);
      say('');
      say('Totals by status (before → after):');
      [...new Set([...Object.keys(tb), ...Object.keys(ta)])].sort().forEach(s => say(`  ${s.padEnd(12)} ${tb[s] || 0} → ${ta[s] || 0}`));
      say(`  discrepant   ${[...before.values()].filter(r => r.discrepant).length} → ${[...after.values()].filter(r => r.discrepant).length}`);
      say('');
      say(`Fields changed: ${changedFields.join(', ') || '(none)'}`);
      say(`Activity rows: ${activityIds.length} (uid ${ACTOR.uid})`);

      if (mismatches.length) {
        say('');
        mismatches.forEach(m => say('MISMATCH ' + m));
        throw new MismatchError(`${mismatches.length} mismatch(es) — rolled back, nothing was changed`);
      }
      result = { committed: commit, report, changedFields, activityIds };
      if (!commit) throw DRY_RUN;
    });
  } catch (e) {
    if (e !== DRY_RUN) throw e;
    say('');
    say('DRY RUN — rolled back. Run again with --commit to apply.');
    return result;
  }
  say('');
  say('COMMITTED.');
  return result;
}

async function main() {
  const env = process.env;
  if (!env.DATABASE_URL && !env.PGHOST) { console.error('DATABASE_URL or PGHOST is required'); process.exit(2); }
  const { Pool } = require('pg');
  const cfg = env.DATABASE_URL ? { connectionString: env.DATABASE_URL } : {};   // else pg reads PGHOST etc. (as server/index.js dbConfig)
  if (env.DB_SSL_CA) cfg.ssl = { ca: fs.readFileSync(env.DB_SSL_CA, 'utf8'), rejectUnauthorized: true };
  const pool = new Pool({ ...cfg, max: 2 });
  const input = JSON.parse(fs.readFileSync(DEFAULT_INPUT, 'utf8'));
  try {
    await runMerge(pool, input, { commit: process.argv.includes('--commit') });
  } catch (e) {
    console.error('\n' + (e.message || e));
    process.exitCode = e instanceof PreconditionError ? 2 : e instanceof MismatchError ? 3 : 1;
  } finally {
    await pool.end();
  }
}

if (require.main === module) main();

module.exports = { runMerge, PreconditionError, MismatchError, ACTOR, BY, FLAG_NOTE, DEFAULT_INPUT,
  // helpers shared with recon-merge-2026-12-23b.js
  up, clone, catalogCategory, mvText };
