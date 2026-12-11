/**
 * rules.js — what firestore.rules enforced, now checked by the server. Pure
 * functions, tested by test/aws-server.test.js.
 */
const ROLES = ['superadmin', 'admin', 'edit', 'view'];
const isSuper = p => p?.role === 'superadmin';
const isAdmin = p => p?.role === 'admin' || isSuper(p);
const canEdit = p => isAdmin(p) || p?.role === 'edit';

// pendingUsers decides what someone becomes on first sign-in, so changing it is
// admin-only — except that a new user's own entry is cleared as they use it
// (which the server now does itself, in resolveProfile).
function pendingUsersChangeOk(caller, before = {}, after = {}) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...keys].filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  return changed.length === 0 || isAdmin(caller);
}

// A super admin may change anything. An admin may change roles, remove and
// reactivate — but never touch a super admin, grant super admin, or set perms.
const USER_FIELDS = ['role', 'perms', 'name', 'deleted', 'deletedAt', 'reactivatedAt'];
function userUpdateError(caller, target, changes) {
  if (!target) return { status: 404, error: 'No such user' };
  const keys = Object.keys(changes);
  if (!keys.length || keys.some(k => !USER_FIELDS.includes(k))) return { status: 400, error: 'Only ' + USER_FIELDS.join(', ') + ' can be changed' };
  if ('role' in changes && !ROLES.includes(changes.role)) return { status: 400, error: 'Unknown role' };
  if (isSuper(caller)) return null;
  if (!isAdmin(caller)) return { status: 403, error: 'Admins only' };
  if (target.role === 'superadmin' || changes.role === 'superadmin') return { status: 403, error: 'Only a super admin can change a super admin' };
  if ('perms' in changes) return { status: 403, error: 'Only a super admin can set permissions' };
  return null;
}

// The profile a signed-in person gets — same order as js/auth.js had:
// 1. their own profile  2. an older profile with the same email (joined; that is
// how everyone moves over from their Firebase uid)  3. a role an admin
// pre-assigned by email  4. a new view-only profile.
// Runs in a transaction (`c`) so two tabs signing in at once can't both create one.
async function resolveProfile(store, c, ident, now = new Date().toISOString()) {
  const own = await store.getUser(ident.uid, c);
  if (own) return own.deleted ? { revoked: true } : { profile: own };

  const email = ident.email.toLowerCase();
  const { rows } = await c.query(
    `SELECT uid, data FROM users WHERE lower(data->>'email') = $1 AND uid <> $2 AND NOT (data ? 'migratedTo')
     ORDER BY uid FOR UPDATE`, [email, ident.uid]);
  const legacy = rows[0];
  if (legacy) {
    if (legacy.data.deleted) return { revoked: true };
    const profile = {
      name: legacy.data.name || ident.name, email: ident.email, role: legacy.data.role || 'view',
      createdAt: legacy.data.createdAt || now, joinedFrom: legacy.uid, joinedAt: now,
      ...(legacy.data.perms ? { perms: legacy.data.perms } : {}),
    };
    await store.putUser(ident.uid, profile, c);
    await store.putUser(legacy.uid, { ...legacy.data, migratedTo: ident.uid, migratedAt: now }, c);
    return { profile };
  }

  const { rows: pu } = await c.query(`SELECT value FROM fields WHERE name = 'pendingUsers' FOR UPDATE`);
  const pending = pu.length ? pu[0].value || {} : {};
  const entry = pending[email];
  // superadmin can never come from a pre-assignment — an admin can write pendingUsers
  const role = entry && ROLES.includes(entry.role) && entry.role !== 'superadmin' ? entry.role : 'view';
  const profile = { name: (entry && entry.name) || ident.name, email: ident.email, role, createdAt: now };
  await store.putUser(ident.uid, profile, c);
  if (entry) {
    const next = { ...pending };
    delete next[email];
    await c.query(`UPDATE fields SET value = $1, version = nextval('change_seq'), updated_at = now() WHERE name = 'pendingUsers'`, [JSON.stringify(next)]);
  }
  return { profile, pendingUsed: !!entry };
}

module.exports = { ROLES, isSuper, isAdmin, canEdit, pendingUsersChangeOk, userUpdateError, resolveProfile };
