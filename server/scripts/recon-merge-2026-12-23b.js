#!/usr/bin/env node
/**
 * recon-merge-2026-12-23b.js — follow-up to recon-merge-2026-12-23.js.
 *
 *   node server/scripts/recon-merge-2026-12-23b.js            # dry run: report, then ROLLBACK
 *   node server/scripts/recon-merge-2026-12-23b.js --commit   # same, then COMMIT (+ NOTIFY browsers)
 *
 * Connects like server/index.js (DATABASE_URL, or PGHOST/... with DB_SSL_CA).
 *
 * 1. Renames the customer "Little Arabia" to "Choco Crepe (2001)" — the same
 *    restaurant (AIO dashboard location 2001). The app has no rename-customer
 *    action, so this rewrites every place a customer name is stored (the list
 *    is CUSTOMER_PLACES below). Every string and object key in every field is
 *    scanned first: an exact "Little Arabia" anywhere else aborts, as does any
 *    "Choco Crepe" already on record. Near-variants are reported, not touched.
 *    The activity log is history and is left as written.
 * 2. Stocks in N451254710213 (Sunmi 80mm Kitchen Cloud Printer), back from
 *    Rookies Sports Lodge (churned) and never recorded: an IN shaped like
 *    Inventory.recallToServicing's (supplier 'Recalled from deployment',
 *    condition 'needs-testing', used: true) at San Jose Office. It may already
 *    appear in stock-audit records and serialPOs (history from before its
 *    movements were removed); anywhere else aborts. A serialPOs entry becomes
 *    the IN's poNumber, as stockIn does when the PO is known.
 *
 * Same guarantees as the first script: one transaction with every `fields` row
 * locked, preconditions before any write, after-state verified with
 * computeSerialRecords (only the customer of Little Arabia's units and the new
 * printer may change), MISMATCH rolls back, NOTIFY only on commit, and a second
 * run aborts on its preconditions.
 */
const fs = require('fs');
const { computeSerialRecords } = require('../../functions/inventoryStats');
const { PreconditionError, MismatchError, ACTOR, BY, up, clone, catalogCategory, mvText } = require('./recon-merge-2026-12-23');

const FROM = 'Little Arabia';
const TO = 'Choco Crepe (2001)';
const TO_RESTAURANT_ID = 2001;
const PRINTER = { serial: 'N451254710213', product: 'Sunmi 80mm Kitchen Cloud Printer', location: 'San Jose Office',
  note: 'Returned from Rookies Sports Lodge (churned); not previously recorded' };
const DRY_RUN = Symbol('dry run');

// Where the app stores customer names (see the report for file:line evidence):
//   movements[].customer         OUT movements (Inventory.stockOut, confirmDeployment, audit write-offs)
//   movements[].supplier         'Churned: <customer>' on churn IN legs (Inventory.churnCustomer)
//   pendingDeployments[].customer staged deployments (Inventory.stagePendingDeployment)
//   deviceLocationMap{customer}  AIO dashboard restaurant per customer (DB.setDeviceLocation)
//   hubspotCompanyMap{customer}  HubSpot company per customer (DB.setHubspotCompanyId)
//   hubspotIgnored[]             "Not a customer" names (DB.setHubspotIgnored)
const isFrom = v => typeof v === 'string' && v.trim() === FROM;
const CHURN_FROM = 'Churned: ' + FROM;
function knownPlace(p, kind) {
  const [f, i, k] = p;
  if (kind === 'key') return ['deviceLocationMap', 'hubspotCompanyMap'].includes(f) && p.length === 2;
  if (f === 'movements' && p.length === 3 && (k === 'customer' || k === 'supplier')) return true;
  if (f === 'pendingDeployments' && p.length === 3 && k === 'customer') return true;
  if (f === 'hubspotIgnored' && p.length === 2 && Number.isInteger(i)) return true;
  return false;
}

// Every string value and object key, with its path
function walk(v, p, visit) {
  if (typeof v === 'string') visit(v, p, 'value');
  else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...p, i], visit));
  else if (v && typeof v === 'object') Object.keys(v).forEach(k => { visit(k, [...p, k], 'key'); walk(v[k], [...p, k], visit); });
}
const pathStr = p => p.map((x, i) => (Number.isInteger(x) ? `[${x}]` : (i ? '.' : '') + x)).join('');
const chocoish = s => s.toLowerCase().replace(/\s+/g, '').includes('chococrepe');

async function runMergeB(pool, { commit = false, now = new Date(), log = console.log } = {}) {
  const { createStore } = require('../store');
  const store = createStore(pool);
  const report = [];
  const say = s => { report.push(s); log(s); };
  let result;

  try {
    await store.tx(async c => {
      const { rows } = await c.query('SELECT name, value FROM fields ORDER BY name FOR UPDATE');
      const orig = {};
      rows.forEach(r => { orig[r.name] = r.value; });
      const d = clone(orig);
      if (!Array.isArray(d.movements)) d.movements = [];

      const recordsOf = data => {
        const flags = data.serialFlags || {};
        const m = new Map();
        computeSerialRecords({ data, movements: data.movements || [], serialCosts: data.serialCosts || {} }).forEach(r => {
          const S = up(r.serial);
          m.set(S, { serial: r.serial, product: r.product, category: r.category, status: r.status, location: r.location,
            customer: r.customer, hubspotCompanyId: r.hubspotCompanyId, restaurantId: r.restaurantId, businessId: r.businessId,
            condition: r.condition, used: r.used, poNumber: r.poNumber, discrepant: !!(flags[S] && flags[S].discrepant === true) });
        });
        return m;
      };
      const before = recordsOf(d);

      // ── Scan ─────────────────────────────────────────────────────────
      const exact = [], unknown = [], near = [], choco = [], printerHits = [], printerHistory = [];
      for (const name of Object.keys(d)) {
        walk(d[name], [name], (s, p, kind) => {
          const where = `${pathStr(p)}${kind === 'key' ? ' (key)' : ''}`;
          if (isFrom(s) || (kind === 'value' && s.trim() === CHURN_FROM)) {
            exact.push({ p, kind, s });
            if (!knownPlace(p, kind) || (p[2] === 'supplier' && s.trim() !== CHURN_FROM)) unknown.push(`${where} = ${JSON.stringify(s)}`);
          } else if (s.toLowerCase().includes('little arabia')) near.push(`${where} = ${JSON.stringify(s)}`);
          // The dashboard restaurant's own name on Little Arabia's link is expected to say Choco Crepe
          const ownLinkName = p[0] === 'deviceLocationMap' && p.length === 3 && isFrom(p[1]) && p[2] === 'name';
          if (chocoish(s) && !ownLinkName) choco.push(`${where} = ${JSON.stringify(s)}`);
          // Stock-audit records and its PO link are history the unit left behind; anywhere else means it is still on record
          if (up(s) === PRINTER.serial) {
            const historical = p[0] === 'auditRecords' || (p[0] === 'serialPOs' && kind === 'key' && p.length === 2);
            (historical ? printerHistory : printerHits).push(where);
          }
          else if (s.toUpperCase().includes(PRINTER.serial)) near.push(`${where} mentions ${PRINTER.serial}: ${JSON.stringify(s)}`);
        });
      }

      // ── Preconditions ────────────────────────────────────────────────
      const problems = [];
      if (!exact.length) problems.push(`no "${FROM}" anywhere — nothing to rename (already done?)`);
      if (unknown.length) problems.push(`"${FROM}" is stored somewhere this script does not know how to rename:\n      ${unknown.join('\n      ')}`);
      if (choco.length) problems.push(`"Choco Crepe" is already on record:\n      ${choco.join('\n      ')}`);
      if (printerHits.length) problems.push(`${PRINTER.serial} already exists: ${printerHits.join(', ')}`);
      const deviceKeys = Object.keys(d.deviceLocationMap || {}).filter(isFrom);
      const deviceLoc = deviceKeys.length ? d.deviceLocationMap[deviceKeys[0]] : null;
      if (deviceKeys.length > 1) problems.push(`deviceLocationMap has ${deviceKeys.length} keys for "${FROM}": ${deviceKeys.map(k => JSON.stringify(k)).join(', ')}`);
      if (deviceLoc && Number(deviceLoc.restaurantId) !== TO_RESTAURANT_ID) problems.push(`deviceLocationMap["${FROM}"] points at restaurant ${deviceLoc.restaurantId} (${deviceLoc.name}), not ${TO_RESTAURANT_ID}`);
      const hubKeys = Object.keys(d.hubspotCompanyMap || {}).filter(isFrom);
      if (hubKeys.length > 1 && new Set(hubKeys.map(k => d.hubspotCompanyMap[k])).size > 1) problems.push(`hubspotCompanyMap has conflicting keys for "${FROM}": ${hubKeys.map(k => `${JSON.stringify(k)}=${d.hubspotCompanyMap[k]}`).join(', ')}`);
      const category = catalogCategory(PRINTER.product, d.productRecords || [], d.movements);
      if (!category) problems.push(`no category for "${PRINTER.product}"`);
      if (problems.length) throw new PreconditionError('Preconditions failed — nothing was changed:\n  - ' + problems.join('\n  - '));

      // ── 1. Rename the customer ───────────────────────────────────────
      const counts = {};
      const bump = k => { counts[k] = (counts[k] || 0) + 1; };
      d.movements = d.movements.map(mv => {
        const u = {};
        if (isFrom(mv.customer)) { u.customer = TO; bump('movements[].customer'); }
        if (typeof mv.supplier === 'string' && mv.supplier.trim() === CHURN_FROM) { u.supplier = 'Churned: ' + TO; bump('movements[].supplier (Churned: …)'); }
        return Object.keys(u).length ? { ...mv, ...u } : mv;
      });
      if (Array.isArray(d.pendingDeployments)) d.pendingDeployments = d.pendingDeployments.map(pd => (isFrom(pd.customer) ? (bump('pendingDeployments[].customer'), { ...pd, customer: TO }) : pd));
      // Re-key keeping each map's order (the column is json, so key order is stored)
      const rekey = (name) => {
        const m = d[name];
        if (!m || typeof m !== 'object' || !Object.keys(m).some(isFrom)) return;
        const out = {};
        Object.keys(m).forEach(k => { if (isFrom(k)) { if (!(TO in out)) out[TO] = m[k]; bump(`${name}{key}`); } else out[k] = m[k]; });
        d[name] = out;
      };
      rekey('deviceLocationMap');
      rekey('hubspotCompanyMap');
      if (Array.isArray(d.hubspotIgnored) && d.hubspotIgnored.some(isFrom)) {
        d.hubspotIgnored.filter(isFrom).forEach(() => bump('hubspotIgnored[]'));
        d.hubspotIgnored = [...new Set(d.hubspotIgnored.map(x => (isFrom(x) ? TO : x)))];
      }
      const movedSerials = [...before.values()].filter(r => isFrom(r.customer)).map(r => up(r.serial));

      // ── 2. Stock in the returned printer ─────────────────────────────
      const poKey = Object.keys(d.serialPOs || {}).find(k => up(k) === PRINTER.serial);
      const printerPO = poKey ? d.serialPOs[poKey] : '';
      const iso = now.toISOString();
      const usedIds = new Set(d.movements.map(m => m && m.id));
      let id = now.getTime(); while (usedIds.has(id)) id++;
      const mv = {
        id, type: 'IN',
        product: PRINTER.product, category,
        location: PRINTER.location,
        supplier: 'Recalled from deployment',
        receivedBy: BY,
        serials: [PRINTER.serial],
        condition: 'needs-testing',
        used: true,
        ...(printerPO ? { poNumber: printerPO } : {}),   // as stockIn does when the PO is known; serialPOs left as is
        date: iso,
      };
      d.movements.push(mv);

      const entries = [
        [{ action: 'renameCustomer', text: `Customer renamed: ${FROM} → ${TO} (same restaurant, AIO dashboard location ${TO_RESTAURANT_ID})`,
          detail: { from: FROM, to: TO, places: counts, deviceLocation: deviceLoc, deployedSerials: movedSerials, nearVariantsLeftAlone: near }, serials: movedSerials }],
        [{ action: 'addMovement', text: `${mvText(mv)} — ${PRINTER.note}`, detail: { ...mv, note: PRINTER.note }, serials: [PRINTER.serial] }],
      ];

      // ── Write ────────────────────────────────────────────────────────
      const changedFields = Object.keys(d).filter(k => JSON.stringify(d[k]) !== JSON.stringify(orig[k]));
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
        const aid = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
        activityIds.push(aid);
        await c.query('INSERT INTO activity_log (id, uid, email, data) VALUES ($1, $2, $3, $4)', [aid, ACTOR.uid, ACTOR.email, JSON.stringify({
          clientAt: iso, name: ACTOR.name, role: ACTOR.role,
          summary: ops.map(o => o.text).join(' · ').slice(0, 1000),
          actions: [...new Set(ops.map(o => o.action))],
          serials: serials.slice(0, 2000),
          detail,
        })]);
      }
      if (changedFields.length) await c.query('SELECT pg_notify($1, $2)', ['changes', JSON.stringify({ fields: changedFields, version, clientId: null })]);

      // ── Verify against what is now in the database ───────────────────
      const { rows: rows2 } = await c.query('SELECT name, value FROM fields');
      const written = {};
      rows2.forEach(r => { written[r.name] = r.value; });
      const after = recordsOf(written);
      const mismatches = [];
      const fmt = r => (r ? JSON.stringify({ product: r.product, status: r.status, location: r.location, customer: r.customer, restaurantId: r.restaurantId, hubspotCompanyId: r.hubspotCompanyId, discrepant: r.discrepant, condition: r.condition }) : '—');

      say(`Recon merge 2026-12-23 (b) — ${commit ? 'COMMIT' : 'DRY RUN'} at ${iso}`);
      say('');
      say(`Rename "${FROM}" → "${TO}":`);
      Object.entries(counts).forEach(([k, n]) => say(`  ${k.padEnd(36)} ${n}`));
      say(`  deviceLocationMap["${FROM}"]: ${deviceLoc ? JSON.stringify(deviceLoc) : '(none)'}`);
      say(`  near-variants left alone: ${near.length ? '\n    ' + near.join('\n    ') : '(none)'}`);
      say('');
      say(`${PRINTER.serial}: prior traces (allowed): ${printerHistory.length ? printerHistory.join(', ') : '(none)'}`);
      say(`  serialPOs → poNumber on the new IN: ${printerPO ? JSON.stringify(printerPO) : '(none)'}`);
      // Read-only: what the activity log says happened to it (rows this run added excluded)
      const { rows: hist } = await c.query(
        `SELECT id, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, email, data->>'summary' AS summary
         FROM activity_log WHERE data::text ILIKE $1 AND NOT (id = ANY($2)) ORDER BY at, id`, ['%' + PRINTER.serial + '%', activityIds]);
      say(`  activity_log rows mentioning it: ${hist.length ? '' : '(none)'}`);
      hist.forEach(h => say(`    ${h.at}  ${h.email}  ${h.id}  ${h.summary}`));
      say('');
      say('Per serial (before → after):');
      for (const S of movedSerials) {
        const b = before.get(S), a = after.get(S);
        const want = { ...b, customer: TO };
        const diff = a ? Object.keys(want).filter(k => k !== 'serial' && JSON.stringify(want[k] ?? null) !== JSON.stringify(a[k] ?? null)) : ['missing'];
        const bad = diff.length ? diff.map(k => (k === 'missing' ? 'missing after' : `${k}: want ${JSON.stringify(want[k])}, got ${JSON.stringify(a[k])}`)).join('; ') : '';
        if (bad) mismatches.push(`${S} [renameCustomer] ${bad}`);
        say(`  ${bad ? 'MISMATCH ' : ''}${S.padEnd(28)} renameCustomer   ${fmt(b)} → ${fmt(a)}${bad ? '   ← ' + bad : ''}`);
      }
      {
        const a = after.get(PRINTER.serial);
        const want = { product: PRINTER.product, category, status: 'in-stock', location: PRINTER.location, customer: '', condition: 'needs-testing', used: true, discrepant: false, poNumber: printerPO || '' };
        const diff = a ? Object.keys(want).filter(k => want[k] !== a[k]) : ['missing'];
        const bad = diff.length ? diff.map(k => (k === 'missing' ? 'missing after' : `${k}: want ${JSON.stringify(want[k])}, got ${JSON.stringify(a[k])}`)).join('; ') : '';
        if (bad) mismatches.push(`${PRINTER.serial} [stockInReturned] ${bad}`);
        say(`  ${bad ? 'MISMATCH ' : ''}${PRINTER.serial.padEnd(28)} stockInReturned  — → ${fmt(a)}${bad ? '   ← ' + bad : ''}`);
      }
      const targets = new Set([...movedSerials, PRINTER.serial]);
      for (const S of new Set([...before.keys(), ...after.keys()])) {
        if (targets.has(S)) continue;
        if (fmt(before.get(S)) !== fmt(after.get(S))) mismatches.push(`${S} [not a target] changed: ${fmt(before.get(S))} → ${fmt(after.get(S))}`);
      }
      const left = [];
      for (const name of Object.keys(written)) walk(written[name], [name], (s, p, kind) => { if (isFrom(s) || (kind === 'value' && s.trim() === CHURN_FROM)) left.push(pathStr(p)); });
      if (left.length) mismatches.push(`"${FROM}" still stored at: ${left.join(', ')}`);
      if ([...after.values()].some(r => isFrom(r.customer))) mismatches.push(`a serial is still deployed to "${FROM}"`);

      const totals = m => { const t = {}; for (const r of m.values()) t[r.status] = (t[r.status] || 0) + 1; return t; };
      const tb = totals(before), ta = totals(after);
      say('');
      say('Totals by status (before → after):');
      [...new Set([...Object.keys(tb), ...Object.keys(ta)])].sort().forEach(s => say(`  ${s.padEnd(12)} ${tb[s] || 0} → ${ta[s] || 0}`));
      say(`  deployed to "${FROM}": ${movedSerials.length} → ${[...after.values()].filter(r => isFrom(r.customer)).length};  to "${TO}": ${[...before.values()].filter(r => r.customer === TO).length} → ${[...after.values()].filter(r => r.customer === TO).length}`);
      say('');
      say(`Fields changed: ${changedFields.join(', ') || '(none)'}`);
      say(`Activity rows: ${activityIds.length} (uid ${ACTOR.uid})`);

      if (mismatches.length) {
        say('');
        mismatches.forEach(m => say('MISMATCH ' + m));
        throw new MismatchError(`${mismatches.length} mismatch(es) — rolled back, nothing was changed`);
      }
      result = { committed: commit, report, changedFields, activityIds, counts, deviceLocation: deviceLoc, near, movedSerials, printerPO, printerHistory, printerActivity: hist };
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
  try {
    await runMergeB(pool, { commit: process.argv.includes('--commit') });
  } catch (e) {
    console.error('\n' + (e.message || e));
    process.exitCode = e instanceof PreconditionError ? 2 : e instanceof MismatchError ? 3 : 1;
  } finally {
    await pool.end();
  }
}

if (require.main === module) main();

module.exports = { runMergeB, FROM, TO, PRINTER };
