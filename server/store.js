/**
 * store.js — every read and write the server makes to Postgres.
 *
 * Takes a pg Pool (or anything with the same query/connect API), so tests can hand
 * it a throwaway database. Changes to `fields` are announced with NOTIFY on the
 * `changes` channel; index.js relays them to browsers.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Arrays the browser appends to without rewriting them (was Firestore arrayUnion),
// and arrays whose records it saves or deletes one at a time by id.
const APPEND_FIELDS = ['movements', 'pendingDeployments', 'rfqs'];
const RECORD_FIELDS = ['auditRecords', 'pendingDeployments'];

// Same identity as js/db.js _mvKey: a record's id, or its whole JSON if it has none
const recKey = r => (r && r.id != null ? 'i' + r.id : 'j' + JSON.stringify(r));

function createStore(pool) {
  async function tx(fn) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  async function init() {
    await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  }

  const notify = (c, names, version, clientId) =>
    c.query('SELECT pg_notify($1, $2)', ['changes', JSON.stringify({ fields: names, version: Number(version), clientId: clientId || null })]);

  // ── Inventory data ────────────────────────────────────────────────────
  // { version, fields: { name: value }, versions: { name: n } } — all fields, the
  // named ones, or those changed after `since`
  async function getFields({ names, since } = {}) {
    let q = 'SELECT name, value, version FROM fields', args = [];
    if (names) { q += ' WHERE name = ANY($1)'; args = [names]; }
    else if (since != null) { q += ' WHERE version > $1'; args = [since]; }
    const { rows } = await pool.query(q, args);
    const { rows: [{ v }] } = await pool.query("SELECT COALESCE((SELECT max(version) FROM fields), 0) AS v");
    const fields = {}, versions = {};
    rows.forEach(r => { fields[r.name] = r.value; versions[r.name] = Number(r.version); });
    return { version: Number(v), fields, versions };
  }

  async function _write(c, name, value) {
    const { rows } = await c.query(
      `INSERT INTO fields (name, value) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, version = nextval('change_seq'), updated_at = now()
       RETURNING version`, [name, JSON.stringify(value)]);
    return Number(rows[0].version);
  }

  // Whole-field writes; the last write to a field wins (as with Firestore updateDoc)
  async function setFields(obj, clientId) {
    const names = Object.keys(obj);
    if (!names.length) return { version: 0 };
    return tx(async c => {
      let version = 0;
      for (const n of names) version = Math.max(version, await _write(c, n, obj[n]));
      await notify(c, names, version, clientId);
      return { version };
    });
  }

  async function _lockArray(c, name) {
    await c.query(`INSERT INTO fields (name, value) VALUES ($1, '[]') ON CONFLICT (name) DO NOTHING`, [name]);
    const { rows } = await c.query('SELECT value FROM fields WHERE name = $1 FOR UPDATE', [name]);
    return Array.isArray(rows[0].value) ? rows[0].value : [];
  }

  // append: add records not already there (by id) — safe to repeat
  // upsert: replace the record with the same id, or add it
  // remove: drop the record with this id
  async function applyOp(op, name, payload, clientId) {
    return tx(async c => {
      const arr = await _lockArray(c, name);
      let next;
      if (op === 'append') {
        const have = new Set(arr.map(recKey));
        next = arr.slice();
        for (const r of payload) { const k = recKey(r); if (!have.has(k)) { have.add(k); next.push(r); } }
        if (next.length === arr.length) return { version: null, added: 0 };
      } else if (op === 'upsert') {
        const i = arr.findIndex(r => r && String(r.id) === String(payload.id));
        next = arr.slice();
        if (i > -1) next[i] = payload; else next.push(payload);
      } else if (op === 'remove') {
        next = arr.filter(r => !(r && String(r.id) === String(payload)));
        if (next.length === arr.length) return { version: null };
      } else {
        throw new Error('Unknown op ' + op);
      }
      const version = await _write(c, name, next);
      await notify(c, [name], version, clientId);
      return { version, added: next.length - arr.length };
    });
  }

  // Whole-dataset restore (DB.importJSON): fields missing from the backup go away
  async function replaceAll(obj, clientId) {
    return tx(async c => {
      const { rows } = await c.query('SELECT name FROM fields');
      const gone = rows.map(r => r.name).filter(n => !(n in obj));
      if (gone.length) await c.query('DELETE FROM fields WHERE name = ANY($1)', [gone]);
      let version = 0;
      for (const n of Object.keys(obj)) version = Math.max(version, await _write(c, n, obj[n]));
      await notify(c, [...Object.keys(obj), ...gone], version, clientId);
      return { version };
    });
  }

  async function getField(name, fallback) {
    const { rows } = await pool.query('SELECT value FROM fields WHERE name = $1', [name]);
    return rows.length ? rows[0].value : fallback;
  }

  // ── Users ─────────────────────────────────────────────────────────────
  async function getUser(uid, c = pool) {
    const { rows } = await c.query('SELECT data FROM users WHERE uid = $1', [uid]);
    return rows.length ? rows[0].data : null;
  }
  async function listUsers() {
    const { rows } = await pool.query('SELECT uid, data FROM users ORDER BY uid');
    return rows.map(r => ({ id: r.uid, ...r.data }));
  }
  async function putUser(uid, data, c = pool) {
    await c.query(`INSERT INTO users (uid, data) VALUES ($1, $2)
                   ON CONFLICT (uid) DO UPDATE SET data = EXCLUDED.data`, [uid, JSON.stringify(data)]);
  }

  // ── Activity log ──────────────────────────────────────────────────────
  async function addActivity(entry) {
    const { id, uid, email, ...data } = entry;
    await pool.query(`INSERT INTO activity_log (id, uid, email, data) VALUES ($1, $2, $3, $4)
                      ON CONFLICT (id) DO NOTHING`, [id, uid, email, JSON.stringify(data)]);
  }
  // Newest first; `before` = { at, id } of the last row already shown
  async function listActivity({ from, to, before, limit = 200 }) {
    const where = [], args = [];
    if (from)   { args.push(from); where.push(`at >= $${args.length}`); }
    if (to)     { args.push(to);   where.push(`at <= $${args.length}`); }
    if (before) { args.push(before.at, before.id); where.push(`(at, id) < ($${args.length - 1}, $${args.length})`); }
    args.push(Math.min(Number(limit) || 200, 500));
    const { rows } = await pool.query(
      `SELECT id, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at, uid, email, data
       FROM activity_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY activity_log.at DESC, id DESC LIMIT $${args.length}`, args);
    // `at` to the microsecond, so it works as the paging cursor (`before`)
    return rows.map(r => ({ ...r.data, id: r.id, at: r.at, uid: r.uid, email: r.email }));
  }

  // ── Documents ─────────────────────────────────────────────────────────
  async function addDocument({ folder, name, contentType, bytes, uploadedBy }) {
    const token = crypto.randomBytes(24).toString('hex');
    const safe = String(name).replace(/[^a-zA-Z0-9._-]/g, '_') || 'file';
    const docPath = `documents/${folder}/${Date.now()}_${safe}`;
    await pool.query(`INSERT INTO documents (token, path, name, content_type, size, bytes, uploaded_by)
                      VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                     [token, docPath, name, contentType, bytes.length, bytes, uploadedBy]);
    return { token, path: docPath, safe };
  }
  async function getDocument(token) {
    const { rows } = await pool.query('SELECT name, content_type, bytes FROM documents WHERE token = $1', [token]);
    return rows[0] || null;
  }

  async function getMeta(key) {
    const { rows } = await pool.query('SELECT value FROM meta WHERE key = $1', [key]);
    return rows.length ? rows[0].value : null;
  }
  async function setMeta(key, value) {
    await pool.query(`INSERT INTO meta (key, value) VALUES ($1, $2)
                      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, JSON.stringify(value)]);
  }

  return {
    init, tx, getFields, getField, setFields, applyOp, replaceAll,
    getUser, listUsers, putUser, addActivity, listActivity, addDocument, getDocument, getMeta, setMeta,
  };
}

module.exports = { createStore, APPEND_FIELDS, RECORD_FIELDS, recKey };
