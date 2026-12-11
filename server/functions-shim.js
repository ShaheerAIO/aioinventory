/**
 * functions-shim.js — runs functions/index.js (the Firebase Cloud Functions) inside
 * this server without changing it, so Firebase and AWS share one copy of that code
 * while both are live.
 *
 * It answers require('firebase-functions/...') and require('firebase-admin') with
 * small stand-ins:
 *   onRequest(opts, handler)  → the handler itself (an Express-compatible (req, res))
 *   onSchedule(opts, handler) → { schedule, timeZone, run: handler }
 *   defineSecret(NAME)        → reads process.env.NAME
 *   admin.firestore()         → reads inventory/main, inventory/movements and
 *                               users/<uid> out of Postgres
 *   admin.auth().verifyIdToken → the Cognito check in auth.js; uid = the users row
 *
 * Once Firebase is gone, replace this with plain requires and delete the shim.
 */
const Module = require('module');
const path = require('path');

function loadFunctions(store, auth) {
  const snap = data => ({ exists: data != null, data: () => (data == null ? undefined : data) });

  async function readDoc(docPath) {
    const [coll, id] = docPath.split('/');
    if (coll === 'inventory' && id === 'main') {
      const { fields } = await store.getFields();
      delete fields.movements;            // movementsSplit: the ledger is read from inventory/movements
      return snap({ ...fields, movementsSplit: true });
    }
    if (coll === 'inventory' && id === 'movements') {
      return snap({ movements: await store.getField('movements', []) });
    }
    if (coll === 'users') return snap(await store.getUser(id));
    throw new Error(`functions-shim: no Postgres mapping for ${docPath}`);
  }
  const docRef = p => ({ get: () => readDoc(p) });
  const firestore = { doc: docRef, collection: c => ({ doc: id => docRef(`${c}/${id}`) }) };

  const fakeAdmin = {
    initializeApp() {},
    firestore: () => firestore,
    auth: () => ({
      async verifyIdToken(token) {
        const ident = await auth.verify(token);
        if (!ident) throw new Error('invalid token');
        return { uid: ident.uid, email: ident.email };
      },
    }),
  };
  const stand_ins = {
    'firebase-admin': fakeAdmin,
    'firebase-functions/v2/https': { onRequest: (opts, handler) => handler || opts },
    'firebase-functions/v2/scheduler': {
      onSchedule: (opts, handler) => ({ schedule: opts.schedule, timeZone: opts.timeZone, run: handler }),
    },
    'firebase-functions/params': { defineSecret: name => ({ name, value: () => process.env[name] || '' }) },
  };

  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stand_ins, request) && parent && parent.filename &&
        parent.filename.startsWith(FUNCTIONS_DIR)) {
      return stand_ins[request];
    }
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    return require(path.join(FUNCTIONS_DIR, 'index.js'));
  } finally {
    Module._load = origLoad;
  }
}

const FUNCTIONS_DIR = path.join(__dirname, '..', 'functions') + path.sep;

module.exports = { loadFunctions };
