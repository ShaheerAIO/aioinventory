/**
 * db.js — AIO Inventory · storage layer (AWS: Postgres behind the app's own server)
 *
 * All data lives in memory as `_data`, loaded once from GET /api/data and kept in
 * step with everyone else through live updates (GET /api/events). Each top-level
 * field (movements, shipments, orders, ...) is stored separately on the server:
 *   - most writes send whole fields (PATCH /api/data) — last write to a field wins
 *   - movements, staged deployments and RFQs are appended record by record and
 *     audit records are saved/deleted one at a time (POST /api/data/op), so two
 *     people adding at once can never overwrite each other
 */
const DB = (() => {
  let _data  = { movements: [], thresholds: {}, shipments: [], transfers: [], serialCosts: {}, serialConditions: {}, serialFlags: {}, customSuppliers: [], customLocations: [], orders: [], suppliers: [], productRecords: [], auditRecords: [], pendingUsers: {}, pendingDeployments: [], rfqs: [], pausedAudits: {}, hubspotCompanyMap: {}, hubspotIgnored: [], deviceLocationMap: {}, forecastSettings: {} };

  // Default for every field the app knows about; anything else the server sends is kept as is
  const DEFAULTS = { movements: [], thresholds: {}, shipments: [], transfers: [], serialCosts: {}, serialConditions: {}, serialFlags: {}, purchaseOrders: {}, serialPOs: {}, serialEvents: {}, customSuppliers: [], customLocations: [], orders: [], suppliers: [], productRecords: [], auditRecords: [], pendingUsers: {}, pendingDeployments: [], rfqs: [], pausedAudits: {}, hubspotCompanyMap: {}, hubspotIgnored: [], deviceLocationMap: {}, forecastSettings: {} };
  const _clone = v => JSON.parse(JSON.stringify(v));

  // Set the fields the server sent; with `all`, reset every known field first
  function _assignData(fields, all) {
    if (all) {
      _data = {};
      Object.keys(DEFAULTS).forEach(k => { _data[k] = _clone(DEFAULTS[k]); });
    }
    Object.keys(fields).forEach(k => { _data[k] = fields[k] == null ? _clone(DEFAULTS[k] ?? null) : fields[k]; });
  }

  let _ready = false;
  let _onReadyCallbacks = [];
  let _connected = false;
  let _lastVersion = 0;          // highest change number seen from the server
  const _clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);

  async function init() {
    const signedIn = await new Promise(resolve => Auth.onReady(resolve));
    if (!signedIn) return;        // the login screen shows; nothing to load
    try {
      const d = await Auth.apiJSON('/api/data');
      _assignData(d.fields, true);
      _lastVersion = d.version;
      _connected = true;
      _listen();
    } catch(err) {
      console.error('DB init error:', err);
      _loadLS();
    }
    _ready = true;
    _onReadyCallbacks.forEach(fn => fn());
    _walReplay(); // re-attempt any appends that never got server-confirmed last session
  }

  function _loadLS() {
    try { const r = localStorage.getItem('aio_inventory_v2'); if (r) { const d=JSON.parse(r); _data={movements:[],thresholds:{},shipments:[],serialCosts:{},...d}; } } catch(e) {}
  }

  // ── Live updates ──────────────────────────────────────────────────────
  // The server sends { fields, version, clientId } whenever data changes. Our own
  // writes are skipped. Someone else's are fetched — but not while one of our
  // writes is in flight, or the fetch could hand back a field our write is about
  // to change; those wait until our writes settle.
  let _inFlight = 0;
  const _dirty = new Set();
  let _resyncNeeded = false;

  async function _listen() {
    for (;;) {
      try {
        const res = await Auth.api('/api/events');
        if (!res.ok || !res.body) throw new Error('events ' + res.status);
        if (_resyncNeeded) _catchUp();
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          let i;
          while ((i = buf.indexOf('\n\n')) > -1) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            const line = block.split('\n').find(l => l.startsWith('data: '));
            if (line) { try { _onEvent(JSON.parse(line.slice(6))); } catch(_) {} }
          }
        }
      } catch(e) {
        console.warn('[DB] live updates disconnected — reconnecting', e && e.message);
      }
      _resyncNeeded = true;
      await new Promise(r => setTimeout(r, 3000));
    }
  }

  function _onEvent(ev) {
    if (ev.resync) { _catchUp(); return; }
    if (ev.clientId === _clientId) { _lastVersion = Math.max(_lastVersion, ev.version || 0); return; }
    (ev.fields || []).forEach(f => _dirty.add(f));
    _fetchDirty();
  }

  async function _fetchDirty() {
    if (_inFlight > 0 || !_dirty.size) return;
    const names = [..._dirty]; _dirty.clear();
    try {
      const d = await Auth.apiJSON('/api/data?fields=' + encodeURIComponent(names.join(',')));
      if (_inFlight > 0) { names.forEach(n => _dirty.add(n)); return; }   // a write started meanwhile — fetch again after it
      const fields = {};
      names.forEach(n => { fields[n] = n in d.fields ? d.fields[n] : null; });
      _assignData(fields);
      _lastVersion = Math.max(_lastVersion, d.version);
      _changed();
    } catch(e) {
      names.forEach(n => _dirty.add(n));
      console.warn('[DB] could not fetch changed data', e);
    }
  }

  // After a disconnect: everything changed since the last change we saw
  async function _catchUp() {
    _resyncNeeded = false;
    try {
      const d = await Auth.apiJSON('/api/data?since=' + _lastVersion);
      Object.keys(d.fields).forEach(n => _dirty.add(n));
      _fetchDirty();
    } catch(e) { _resyncNeeded = true; }
  }

  function _changed() { if (typeof _currentView !== 'undefined') _refreshView(); }

  // Fields written by the generic _save(). `movements`, `pendingDeployments`,
  // `rfqs` and `auditRecords` are deliberately EXCLUDED: they have their own
  // record-level write paths so that concurrent users can never overwrite each
  // other's additions. Ops that legitimately rewrite those arrays (delete/rename
  // serial) pass them explicitly via _persist(); confirm/unstage pending use
  // _pendingOp().
  const SAVE_FIELDS = ['thresholds','shipments','transfers','serialCosts','serialConditions','serialFlags','purchaseOrders','serialPOs','serialEvents','customSuppliers','customLocations','orders','suppliers','productRecords','pendingUsers','pausedAudits','hubspotCompanyMap','hubspotIgnored','deviceLocationMap','forecastSettings'];

  // A write that HANGS (no network) would otherwise be invisible: no error, no
  // banner, and the change dies with the tab. Race it against a timer.
  function _withTimeout(p, ms = 10000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        const err = new Error('save timed out — no connection to the server');
        err._timeout = true;
        reject(err);
      }, ms);
      p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
    });
  }

  function _writeOk() {
    _clearSaveBanner();
    try { localStorage.removeItem('aio_inventory_v2'); } catch(_) {}
  }
  function _writeFail(e, retriable) {
    try { localStorage.setItem('aio_inventory_v2', JSON.stringify(_data)); } catch(_) {}
    console.error('DB save FAILED or timed out — change not confirmed on server:', e);
    if (retriable) {
      _saveBanner('⚠️ <b>YOUR LAST CHANGE HAS NOT SAVED YET</b> — no connection to the server. It is stored safely on this device and will keep retrying, even after a refresh, until it saves. Check your internet; if this banner does not clear in a few minutes, tell the admin. <span style="opacity:.75">(' + _esc(e && (e.message || e.code) || 'unknown error') + ')</span>');
    } else {
      _saveBanner('⚠️ <b>YOUR LAST CHANGE HAS NOT SAVED.</b> It is stored only on this device. Do NOT close or refresh this tab — check your internet connection, and if this banner does not clear in a minute, take a screenshot and tell the admin. <span style="opacity:.75">(' + _esc(e && (e.message || e.code) || 'unknown error') + ')</span>');
    }
  }
  function _noDbFail() {
    try { localStorage.setItem('aio_inventory_v2', JSON.stringify(_data)); } catch(_) {}
    _saveBanner('⚠️ <b>NOT CONNECTED TO THE SERVER.</b> Your changes are saved only on this device and are NOT syncing to the team. Refresh the page; if this keeps happening, tell the admin.');
  }

  // Send one write to the server with a timeout + loud failure. If a timed-out
  // write eventually lands, clear the banner so the user knows they are safe
  // again. onOk runs exactly once when the server confirms it (clears WAL entries).
  async function _guardedWrite(path, method, body, onOk, retriable) {
    const ok = () => { _writeOk(); if (onOk) { onOk(); onOk = null; } };
    _inFlight++;
    const w = Auth.apiJSON(path, { method, body: { ...body, clientId: _clientId } });
    const settled = w.catch(() => {}).finally(() => { _inFlight--; _fetchDirty(); });
    try {
      await _withTimeout(w);
      ok();
    } catch(e) {
      _writeFail(e, retriable);
      if (e && e._timeout) w.then(ok, (e2) => _writeFail(e2, retriable));
    }
    return settled;
  }

  // ── Write-ahead log for appends ──────────────────────────────────────
  // New movements / pending deployments / RFQs are journalled to localStorage
  // BEFORE the server write is attempted and cleared only on server ack. If a
  // write hangs (dead connection) and the user refreshes or closes the tab, the
  // records are REPLAYED on next load instead of dying with the tab.
  // Replay is safe: the server never appends a record whose id it already has.
  const WAL_KEY = 'aio_wal_v1';
  function _walRead() {
    try { return JSON.parse(localStorage.getItem(WAL_KEY)) || []; } catch(_) { return []; }
  }
  function _walWrite(q) {
    try { localStorage.setItem(WAL_KEY, JSON.stringify(q.slice(-300))); } catch(_) {}
  }
  function _walAdd(field, items) {
    const id = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const q = _walRead();
    q.push({ id, field, items, ts: Date.now() });
    _walWrite(q);
    return id;
  }
  function _walRemove(id) { _walWrite(_walRead().filter(e => e.id !== id)); }
  function _walReplay() {
    const q = _walRead();
    if (!q.length) return;
    console.warn('[DB] replaying', q.length, 'unsaved change(s) from a previous session');
    q.forEach(entry => {
      if (!entry || !entry.field || !Array.isArray(entry.items) || !entry.items.length) { _walRemove(entry && entry.id); return; }
      // Drop stale junk (>14 days) rather than resurrecting ancient state
      if (Date.now() - (entry.ts || 0) > 14 * 24 * 3600 * 1000) { _walRemove(entry.id); return; }
      const arr = _data[entry.field];
      if (!Array.isArray(arr)) { _walRemove(entry.id); return; }
      // Add locally only if not already present (by record id)
      const have = new Set(arr.map(x => x && x.id));
      const missing = entry.items.filter(x => x && !have.has(x.id));
      arr.push(...missing);
      // Re-attempt the server append (it skips records it already has);
      // WAL entry is cleared only when the server confirms.
      _appendArray(entry.field, entry.items, entry.id);
    });
    if (typeof _currentView !== 'undefined') { try { _refreshView(); } catch(_) {} }
  }

  // Field-scoped save: only the named fields are sent, so it can never wipe out
  // another user's concurrent movement/pending appends.
  async function _persist(fieldNames) {
    if (!_connected) { _noDbFail(); return; }
    const fields = {};
    for (const k of fieldNames) if (_data[k] !== undefined) fields[k] = _data[k];
    return _guardedWrite('/api/data', 'PATCH', { fields });
  }

  // Append-only write for the high-value arrays: adds the new records without
  // rewriting the array, so concurrent saves cannot clobber each other.
  // Journalled in the WAL until the server confirms (walId reused on replay).
  async function _appendArray(field, items, walId) {
    if (walId === undefined) walId = _walAdd(field, items);
    if (!_connected) { _noDbFail(); return; }
    return _guardedWrite('/api/data/op', 'POST', { op: 'append', field, items }, () => _walRemove(walId), true);
  }

  // One audit record saved or deleted on its own
  function _saveAuditDoc(record) {
    if (!_connected) { _noDbFail(); return; }
    return _guardedWrite('/api/data/op', 'POST', { op: 'upsert', field: 'auditRecords', record });
  }
  function _deleteAuditDoc(id) {
    if (!_connected) { _noDbFail(); return; }
    return _guardedWrite('/api/data/op', 'POST', { op: 'remove', field: 'auditRecords', id });
  }

  function _save() { return _persist(SAVE_FIELDS); }

  // ── Save-status banner (self-contained; no dependency on ui.js) ──────────
  function _esc(s) { return String(s).replace(/[&<>]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;' }[c])); }
  function _saveBanner(html) {
    if (typeof document === 'undefined') return;
    let el = document.getElementById('db-save-error');
    if (!el) {
      el = document.createElement('div');
      el.id = 'db-save-error';
      el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:100000;background:#D5381D;color:#fff;padding:12px 18px;font:14px/1.45 system-ui,-apple-system,sans-serif;box-shadow:0 -2px 12px rgba(0,0,0,.35);';
      document.body.appendChild(el);
    }
    el.innerHTML = html;
  }
  function _clearSaveBanner() {
    const el = document.getElementById('db-save-error');
    if (el) el.remove();
  }

  function onReady(fn)          { if (_ready) fn(); else _onReadyCallbacks.push(fn); }
  function getData()             { return _data; }
  function addMovement(mv)       { _data.movements.push(mv); _appendArray('movements', [mv]); }
  function addMovements(mvs)     { if (!mvs || !mvs.length) return; _data.movements.push(...mvs); _appendArray('movements', mvs); }
  function setThreshold(k, v)    { _data.thresholds[k] = v; _save(); }
  function getThreshold(k) {
    if (_data.thresholds[k] !== undefined) return _data.thresholds[k];
    const product = k.split('||')[0];
    const rec = (_data.productRecords || []).find(p => p.name === product);
    if (rec && rec.defaultThreshold != null) return rec.defaultThreshold;
    return 3;
  }
  function addShipment(s)        { _data.shipments.push(s); _save(); }
  function updateShipment(id,u)  { const i=_data.shipments.findIndex(s=>s.id===id); if(i>-1){_data.shipments[i]={..._data.shipments[i],...u};_save();} }
  function removeShipment(id)    { _data.shipments=_data.shipments.filter(s=>s.id!==id); _save(); }

  // Warehouse-to-warehouse transfers: stock that has left one location and not
  // yet been received at the next. Same shape of accessor as shipments.
  function addTransfer(t)        { if(!_data.transfers) _data.transfers=[]; _data.transfers.push(t); _save(); }
  function updateTransfer(id,u)  { if(!_data.transfers) return; const i=_data.transfers.findIndex(t=>t.id===id); if(i>-1){_data.transfers[i]={..._data.transfers[i],...u};_save();} }
  function getTransfers()        { return _data.transfers||[]; }
  function setSerialCost(s,c)    { _data.serialCosts[s.toUpperCase()]=c; _save(); }
  function getSerialCost(s)      { return _data.serialCosts[s.toUpperCase()]??null; }

  // HubSpot Company mapping — customer name (exact string) -> HubSpot Company ID
  function setHubspotCompanyId(customer, companyId) {
    if (!_data.hubspotCompanyMap) _data.hubspotCompanyMap = {};
    const key = (customer || '').trim();
    if (!key) return;
    const id = (companyId == null ? '' : String(companyId).trim());
    if (!id) delete _data.hubspotCompanyMap[key];
    else _data.hubspotCompanyMap[key] = id;
    _save();
  }
  function getHubspotCompanyId(customer) { return (_data.hubspotCompanyMap || {})[(customer || '').trim()] || null; }
  function getHubspotCompanyMap()        { return _data.hubspotCompanyMap || {}; }

  // Customer names that are deliberately not HubSpot companies — warehouses,
  // staff vehicles, write-off buckets, test rows. Kept out of hubspotCompanyMap
  // so the nightly sync never sees a sentinel ID, and remembered so the picker
  // stops prompting for them.
  function setHubspotIgnored(customer, ignored) {
    const key = (customer || '').trim();
    if (!key) return;
    if (!Array.isArray(_data.hubspotIgnored)) _data.hubspotIgnored = [];
    const at = _data.hubspotIgnored.indexOf(key);
    if (ignored && at === -1) _data.hubspotIgnored.push(key);
    if (!ignored && at !== -1) _data.hubspotIgnored.splice(at, 1);
    _save();
  }
  // AIO dashboard restaurant for a customer name — where Map Devices registers
  // its hardware. The tenant (businessId) is the source of truth; restaurantId
  // picks the location inside it. loc = { businessId, restaurantId, name } or null.
  function setDeviceLocation(customer, loc) {
    const key = (customer || '').trim();
    if (!key) return;
    if (!_data.deviceLocationMap) _data.deviceLocationMap = {};
    if (!loc) delete _data.deviceLocationMap[key];
    else _data.deviceLocationMap[key] = { businessId: Number(loc.businessId), restaurantId: Number(loc.restaurantId), name: String(loc.name || '') };
    _save();
  }
  function getDeviceLocation(customer) { return (_data.deviceLocationMap || {})[(customer || '').trim()] || null; }
  function getDeviceLocationMap()      { return _data.deviceLocationMap || {}; }
  // Quarterly hardware forecast inputs (super admin): { bundleMap, perDeal, conversionPct, z }
  function setForecastSetting(key, value) {
    if (!['bundleMap', 'perDeal', 'conversionPct', 'z', 'leadWeeks'].includes(key)) throw new Error('Unknown forecast setting: ' + key);
    _data.forecastSettings = { ...(_data.forecastSettings || {}), [key]: value };
    _save();
  }
  function getForecastSettings() { return _data.forecastSettings || {}; }
  function isHubspotIgnored(customer) { return (_data.hubspotIgnored || []).includes((customer || '').trim()); }
  function getHubspotIgnored()        { return _data.hubspotIgnored || []; }
  function setProductCost(name,cost,map) {
    // Update in-stock serials via inventory map
    Object.values(map).forEach(v => { if(v.product===name) v.inStock.forEach(s=>{_data.serialCosts[s.toUpperCase()]=cost;}); });
    // Also update deployed serials so cost stays consistent across all views
    _data.movements.forEach(mv => {
      if (mv.type === 'OUT' && mv.product === name) {
        mv.serials.forEach(s => { _data.serialCosts[s.toUpperCase()] = cost; });
      }
    });
    _save();
  }

  // Delete a serial from all movements (removes it from stock entirely)
  function deleteSerial(serial) {
    return deleteSerials([serial]);
  }

  // Batch delete — same semantics as deleteSerial but one rewrite of the
  // movements doc for the whole list (deleting N serials one by one would
  // re-persist the entire ledger N times).
  function deleteSerials(serials) {
    if (!serials || !serials.length) return;
    const kill = new Set(serials.map(s => s.toUpperCase()));
    _data.movements = _data.movements.map(mv => ({
      ...mv,
      serials: mv.serials.filter(x => !kill.has(x.toUpperCase()))
    })).filter(mv => mv.serials.length > 0);
    kill.forEach(s => { delete _data.serialCosts[s]; if (_data.serialFlags) delete _data.serialFlags[s]; });
    return _persist([...SAVE_FIELDS, 'movements']);
  }

  // Rename a serial across all movements and cost records
  function renameSerial(oldSerial, newSerial) {
    const o = oldSerial.toUpperCase();
    const n = newSerial.toUpperCase();
    _data.movements = _data.movements.map(mv => ({
      ...mv,
      serials: mv.serials.map(s => s.toUpperCase() === o ? n : s)
    }));
    if (_data.serialCosts[o] !== undefined) {
      _data.serialCosts[n] = _data.serialCosts[o];
      delete _data.serialCosts[o];
    }
    if (_data.serialFlags && _data.serialFlags[o] !== undefined) {
      _data.serialFlags[n] = _data.serialFlags[o];
      delete _data.serialFlags[o];
    }
    _persist([...SAVE_FIELDS, 'movements']);
  }

  // Super-admin edit of one unit. `ch` holds only the fields being changed (see
  // Inventory.superEditSerial, which validates them); `reason` is only for the
  // activity log. A unit's properties live on the movements it shares with the
  // rest of its batch, so the unit is split out of each movement it needs to
  // change — in place, never appended, because the ledger order decides what is
  // in stock (an IN moved after its OUT would put a deployed unit back in stock).
  function editSerialProperties(serial, ch, reason) {
    const s   = serial.toUpperCase();
    const has = k => Object.prototype.hasOwnProperty.call(ch, k);
    const mvs = _data.movements;
    const idx = [];
    mvs.forEach((mv, i) => { if (mv.serials.some(x => x.toUpperCase() === s)) idx.push(i); });
    const lastIn  = [...idx].reverse().find(i => mvs[i].type === 'IN');
    const lastOut = [...idx].reverse().find(i => mvs[i].type === 'OUT');
    const deployed = lastOut != null && (lastIn == null || lastOut > lastIn);

    // Location edits rewrite the movements in place, so note the change separately for the unit's history
    if (has('location') && lastIn != null && mvs[lastIn].location !== ch.location) {
      if (!_data.serialEvents) _data.serialEvents = {};
      const by = (typeof Auth !== 'undefined' && Auth.getName && Auth.getName()) || '';
      (_data.serialEvents[s] = _data.serialEvents[s] || []).push({
        type: 'location', from: mvs[lastIn].location || '', to: ch.location || '',
        date: new Date().toISOString(), by,
      });
    }

    const patches = {};
    const add = (i, p) => { if (i != null && Object.keys(p).length) patches[i] = { ...(patches[i] || {}), ...p }; };

    // Product: every movement, or the IN/OUT pairs stop netting off (stock is bucketed by product||location)
    if (has('product')) idx.forEach(i => add(i, { product: ch.product, category: ch.category }));
    // Location: the latest IN and any OUT after it, for the same reason
    if (has('location')) idx.filter(i => i >= lastIn).forEach(i => add(i, { location: ch.location }));

    const inP = {};
    if (has('receivedDate')) inP.receivedDate = ch.receivedDate;
    if (has('supplier'))     inP.supplier = ch.supplier;
    if (has('poNumber'))     inP.poNumber = ch.poNumber;
    if (has('used')) {
      inP.used = ch.used;
      if (!ch.used && mvs[lastIn]?.condition === 'used') inP.condition = '';  // legacy way of flagging used
    }
    add(lastIn, inP);

    if (deployed) {
      const outP = {};
      if (has('customer'))     outP.customer = ch.customer;
      if (has('deployedDate')) outP.date = ch.deployedDate;
      if (has('ref'))          outP.ref = ch.ref;
      if (has('by'))           outP.by = ch.by;
      add(lastOut, outP);
    }

    // Highest index first so earlier indexes stay valid as the ledger grows
    Object.keys(patches).map(Number).sort((a, b) => b - a).forEach(i => {
      const mv   = mvs[i];
      const mine = mv.serials.filter(x => x.toUpperCase() === s);
      if (mine.length === mv.serials.length) { mvs[i] = { ...mv, ...patches[i] }; return; }
      mvs.splice(i, 1,
        { ...mv, serials: mv.serials.filter(x => x.toUpperCase() !== s) },
        { ...mv, ...patches[i], id: Date.now() + Math.random(), splitFrom: mv.id, serials: mine });
    });

    if (has('cost')) { if (ch.cost == null) delete _data.serialCosts[s]; else _data.serialCosts[s] = ch.cost; }
    if (has('poNumber')) {
      if (!_data.serialPOs) _data.serialPOs = {};
      if (ch.poNumber) _data.serialPOs[s] = ch.poNumber; else delete _data.serialPOs[s];
    }
    const COND = ['condition', 'testedBy', 'testedAt', 'testNotes'];
    if (COND.some(has)) {
      if (!_data.serialConditions) _data.serialConditions = {};
      const inMv = mvs.filter(mv => mv.type === 'IN' && mv.serials.some(x => x.toUpperCase() === s)).pop() || {};
      const cur  = _data.serialConditions[s] || {
        condition: inMv.condition === 'used' ? '' : (inMv.condition || ''),
        testedBy: inMv.testedBy || '', testedAt: inMv.testedAt || '', testNotes: inMv.testNotes || '',
      };
      const next = { ...cur };
      COND.forEach(k => { if (has(k)) next[k] = ch[k]; });
      _data.serialConditions[s] = next;
    }

    // Serial number last — everything above is keyed by the old one
    if (has('serial')) {
      const n = ch.serial.toUpperCase();
      _data.movements = _data.movements.map(mv =>
        mv.serials.some(x => x.toUpperCase() === s)
          ? { ...mv, serials: mv.serials.map(x => x.toUpperCase() === s ? n : x) } : mv);
      ['serialCosts', 'serialPOs', 'serialConditions', 'serialEvents', 'serialFlags'].forEach(f => {
        const m = _data[f];
        if (m && m[s] !== undefined) { m[n] = m[s]; delete m[s]; }
      });
    }
    return _persist([...SAVE_FIELDS, 'movements']);
  }

  // Rename a location across movements, shipments, transfers, thresholds and
  // the custom-location list. Renaming onto an existing location's name merges
  // the two — any threshold already set on the target wins over the source's.
  function renameLocation(oldLoc, newLoc) {
    if (!oldLoc || !newLoc || oldLoc === newLoc) return;
    _data.movements = _data.movements.map(mv => {
      const upd = {};
      if (mv.location === oldLoc)     upd.location = newLoc;
      if (mv.transferFrom === oldLoc) upd.transferFrom = newLoc;
      if (mv.transferTo === oldLoc)   upd.transferTo = newLoc;
      return Object.keys(upd).length ? { ...mv, ...upd } : mv;
    });
    _data.shipments = (_data.shipments || []).map(s => {
      const upd = {};
      if (s.location === oldLoc)       upd.location = newLoc;
      if (s.actualLocation === oldLoc) upd.actualLocation = newLoc;
      return Object.keys(upd).length ? { ...s, ...upd } : s;
    });
    _data.transfers = (_data.transfers || []).map(t => {
      const upd = {};
      if (t.from === oldLoc) upd.from = newLoc;
      if (t.to === oldLoc)   upd.to = newLoc;
      if (t.receiptLog && t.receiptLog.some(r => r.location === oldLoc))
        upd.receiptLog = t.receiptLog.map(r => r.location === oldLoc ? { ...r, location: newLoc } : r);
      return Object.keys(upd).length ? { ...t, ...upd } : t;
    });
    // Thresholds are keyed "product||location"
    const suffix = '||' + oldLoc;
    Object.keys(_data.thresholds || {}).forEach(k => {
      if (k.endsWith(suffix)) {
        const newKey = k.slice(0, -suffix.length) + '||' + newLoc;
        if (_data.thresholds[newKey] === undefined) _data.thresholds[newKey] = _data.thresholds[k];
        delete _data.thresholds[k];
      }
    });
    _data.customLocations = [...new Set((_data.customLocations || []).map(l => l === oldLoc ? newLoc : l))];
    _persist([...SAVE_FIELDS, 'movements']);
  }
  // Update condition flag on the IN movement for a serial (also records tester)
  // NOTE: the 'used' field is NEVER modified here — it is permanent from receipt
  function updateSerialCondition(serial, condition, testedBy, testedDate, notes) {
    const s = serial.toUpperCase();
    // Per-serial storage — prevents one serial's condition from bleeding across
    // all serials that share the same batch IN movement
    if (!_data.serialConditions) _data.serialConditions = {};
    _data.serialConditions[s] = {
      condition:  condition,
      testedBy:   testedBy  || '',
      testedAt:   testedDate ? (testedDate + 'T00:00:00.000Z') : (condition === '' ? '' : new Date().toISOString()),
      testNotes:  notes !== undefined ? notes : '',
    };
    // Also scrub any movement-level condition for this serial so the fallback
    // in getAllSerialRows can never bleed the old movement condition onto other
    // serials in the same batch
    _data.movements = _data.movements.map(mv => {
      if (mv.type === 'IN' && (mv.condition || '') !== '' && mv.serials.some(x => x.toUpperCase() === s)) {
        return { ...mv, condition: '' };
      }
      return mv;
    });
    _persist([...SAVE_FIELDS, 'movements']);
  }
  // Bulk version of updateSerialCondition — one write for the whole batch.
  // Each serial keeps its existing test notes unless notes is given.
  function updateSerialConditions(serials, condition, testedBy, testedDate, notes) {
    if (!_data.serialConditions) _data.serialConditions = {};
    const set = new Set(serials.map(x => x.toUpperCase()));
    set.forEach(s => {
      const prev = _data.serialConditions[s] || {};
      _data.serialConditions[s] = {
        condition:  condition,
        testedBy:   testedBy  || '',
        testedAt:   testedDate ? (testedDate + 'T00:00:00.000Z') : new Date().toISOString(),
        testNotes:  notes !== undefined ? notes : (prev.testNotes || ''),
      };
    });
    _data.movements = _data.movements.map(mv => {
      if (mv.type === 'IN' && (mv.condition || '') !== '' && mv.serials.some(x => set.has(x.toUpperCase()))) {
        return { ...mv, condition: '' };
      }
      return mv;
    });
    _persist([...SAVE_FIELDS, 'movements']);
  }
  function getSerialFlag(serial) {
    const f = (_data.serialFlags || {})[String(serial).toUpperCase()];
    return f || null;
  }
  function isSerialDiscrepant(serial) {
    return !!(getSerialFlag(serial) && getSerialFlag(serial).discrepant === true);
  }
  function clearSerialDiscrepant(serial) {
    if (_data.serialFlags) delete _data.serialFlags[String(serial).toUpperCase()];
    return _persist(['serialFlags']);
  }
  function getSerialCondition(serial) {
    const s = serial.toUpperCase();
    const sc = _data.serialConditions || {};
    return s in sc ? sc[s] : null; // null = no per-serial override; caller falls back to movement
  }
  function addOrder(order)       { if(!_data.orders) _data.orders=[]; _data.orders.push(order); _save(); }
  function updateOrder(id,u)     { if(!_data.orders) return; const i=_data.orders.findIndex(o=>o.id===id); if(i>-1){_data.orders[i]={..._data.orders[i],...u};_save();} }
  function removeOrder(id)       { if(!_data.orders) return; _data.orders=_data.orders.filter(o=>o.id!==id); _save(); }
  function getOrders()           { return _data.orders||[]; }

  function addSupplier(s)        { if(!_data.suppliers) _data.suppliers=[]; _data.suppliers.push(s); _save(); }
  function updateSupplier(id,u)  { if(!_data.suppliers) return; const i=_data.suppliers.findIndex(s=>s.id===id); if(i>-1){_data.suppliers[i]={..._data.suppliers[i],...u};_save();} }
  function removeSupplier(id)    { if(!_data.suppliers) return; _data.suppliers=_data.suppliers.filter(s=>s.id!==id); _save(); }
  function getSupplierRecords()  { return _data.suppliers||[]; }

  function addProductRecord(r)      { if(!_data.productRecords) _data.productRecords=[]; _data.productRecords.push(r); _save(); }
  function updateProductRecord(id,u){ if(!_data.productRecords) return; const i=_data.productRecords.findIndex(r=>r.id===id); if(i>-1){_data.productRecords[i]={..._data.productRecords[i],...u};_save();} }
  function removeProductRecord(id)  { if(!_data.productRecords) return; _data.productRecords=_data.productRecords.filter(r=>r.id!==id); _save(); }
  function getProductRecords()      { return _data.productRecords||[]; }

  function exportJSON()          { return JSON.stringify(_data, null, 2); }
  function importJSON(str) {
    const p=JSON.parse(str); if(!Array.isArray(p.movements)) throw new Error('Invalid format');
    _data={shipments:[],serialCosts:{},purchaseOrders:{},hubspotCompanyMap:{},...p};
    delete _data.auditsSplit; delete _data.movementsSplit; // Firestore storage-layout flags, not data
    if (!_connected) { _noDbFail(); return; }
    return _guardedWrite('/api/data', 'PUT', { data: _data });
  }

  // ── Purchase Orders ────────────────────────────────────────────────────
  // poNumber -> { poNumber, supplier, date, lines: [{product, unitCost}] }
  function savePO(poNumber, poData) {
    if (!_data.purchaseOrders) _data.purchaseOrders = {};
    _data.purchaseOrders[poNumber] = { ...poData, poNumber };
    _save();
  }
  function getPO(poNumber)   { return (_data.purchaseOrders || {})[poNumber] || null; }
  function getAllPOs()        { return Object.values(_data.purchaseOrders || {}); }
  function getPONumbers()    { return Object.keys(_data.purchaseOrders || {}).sort(); }
  // Get locked unit cost for a product from a specific PO
  function getPOUnitCost(poNumber, product) {
    const po = getPO(poNumber);
    if (!po) return null;
    const line = (po.lines || []).find(l => l.product === product);
    return line ? line.unitCost : null;
  }
  // Store which PO a serial is linked to
  function setSerialPO(serial, poNumber) {
    if (!_data.serialPOs) _data.serialPOs = {};
    _data.serialPOs[serial.toUpperCase()] = poNumber;
    _save();
  }
  function getSerialEvents(serial) { return (_data.serialEvents || {})[serial.toUpperCase()] || []; }
  function getSerialPO(serial) { return (_data.serialPOs || {})[serial.toUpperCase()] || null; }

  function addCustomSupplier(name) {
    if (!_data.customSuppliers) _data.customSuppliers = [];
    if (!_data.customSuppliers.includes(name)) { _data.customSuppliers.push(name); _save(); }
  }
  function addCustomLocation(name) {
    if (!_data.customLocations) _data.customLocations = [];
    if (!_data.customLocations.includes(name)) { _data.customLocations.push(name); _save(); }
  }
  function getCustomSuppliers() { return _data.customSuppliers || []; }
  function getCustomLocations() { return _data.customLocations || []; }

  function addAuditRecord(record)  { if(!_data.auditRecords) _data.auditRecords=[]; _data.auditRecords.push(record); _saveAuditDoc(record); }
  function saveAuditRecord(record) { if (!record || record.id == null) return; _saveAuditDoc(record); }
  function deleteAuditRecord(id)   { _data.auditRecords = (_data.auditRecords||[]).filter(r => String(r.id) !== String(id)); _deleteAuditDoc(id); }
  function getAuditRecords()       { return _data.auditRecords || []; }

  // Paused audits — map keyed by user email, supports multiple concurrent users
  function savePausedAudit(email, state) {
    if (!_data.pausedAudits) _data.pausedAudits = {};
    _data.pausedAudits[email.toLowerCase()] = state;
    _save();
  }
  function getPausedAudit(email) {
    return (_data.pausedAudits || {})[email.toLowerCase()] || null;
  }
  function getAllPausedAudits() { return _data.pausedAudits || {}; }
  function clearPausedAudit(email) {
    if (_data.pausedAudits) { delete _data.pausedAudits[email.toLowerCase()]; _save(); }
  }

  // Pending users — ghost Firebase Auth accounts awaiting profile creation on next login
  function setPendingUser(email, name, role) {
    if (!_data.pendingUsers) _data.pendingUsers = {};
    _data.pendingUsers[email.toLowerCase()] = { name, role, createdAt: new Date().toISOString() };
    _save();
  }
  function getPendingUser(email) {
    return (_data.pendingUsers || {})[email.toLowerCase()] || null;
  }
  function removePendingUser(email) {
    if (_data.pendingUsers) { delete _data.pendingUsers[email.toLowerCase()]; _save(); }
  }

  // ── Pending Deployments ──────────────────────────────────────────────
  function addPendingDeployment(pd)   { if(!_data.pendingDeployments) _data.pendingDeployments=[]; _data.pendingDeployments.push(pd); _appendArray('pendingDeployments', [pd]); }
  function getPendingDeployments()    { return _data.pendingDeployments || []; }
  function removePendingDeployment(id){
    _data.pendingDeployments = (_data.pendingDeployments||[]).filter(p => p.id !== id);
    _pendingOp({ op: 'remove', field: 'pendingDeployments', id });
  }
  // Confirm / cancel / partial confirm change only the record they touch (server
  // upsert/remove by id). Rewriting the whole array from _data put confirmed
  // records back whenever another change landed between the local edit and the
  // write, and people then confirmed them a second time.
  function _pendingOp(body) {
    if (!_connected) { _noDbFail(); return; }
    return _guardedWrite('/api/data/op', 'POST', body);
  }
  // RFQ requests (js/rfq.js). Like pendingDeployments, kept out of SAVE_FIELDS: new
  // requests are appended with arrayUnion so two people submitting at once both land.
  function addRfq(r)            { if(!_data.rfqs) _data.rfqs=[]; _data.rfqs.push(r); _appendArray('rfqs', [r]); }
  function getRfqs()            { return _data.rfqs || []; }
  function updateRfq(id, changes) {
    const idx = (_data.rfqs||[]).findIndex(r => r.id === id);
    if (idx > -1) { _data.rfqs[idx] = { ..._data.rfqs[idx], ...changes }; _persist(['rfqs']); }
  }
  function updatePendingDeployment(id, changes) {
    const idx = (_data.pendingDeployments||[]).findIndex(p => p.id === id);
    if (idx > -1) {
      _data.pendingDeployments[idx] = { ..._data.pendingDeployments[idx], ...changes };
      _pendingOp({ op: 'upsert', field: 'pendingDeployments', record: _data.pendingDeployments[idx] });
    }
  }


  // ── Document uploads (stored in Postgres, served at /files/<token>/<name>) ──
  async function uploadDocument(entityType, entityId, file) {
    const q = new URLSearchParams({ folder: `${entityType}-${entityId}`.replace(/[^\w-]/g, '_'), name: file.name });
    const res = await Auth.api('/api/documents?' + q, {
      method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' },
    });
    const meta = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(meta.error || ('Upload failed (' + res.status + ')'));
    return meta;
  }

  function addDocumentToShipment(id, docMeta) {
    const i = _data.shipments.findIndex(s => s.id === id);
    if (i > -1) {
      if (!_data.shipments[i].documents) _data.shipments[i].documents = [];
      _data.shipments[i].documents.push(docMeta);
      _save();
    }
  }

  function removeDocumentFromShipment(shipmentId, docPath) {
    const i = _data.shipments.findIndex(s => s.id === shipmentId);
    if (i > -1) {
      _data.shipments[i].documents = (_data.shipments[i].documents || []).filter(d => d.path !== docPath);
      _save();
    }
  }

  function addDocumentToOrder(id, docMeta) {
    if (!_data.orders) return;
    const i = _data.orders.findIndex(o => o.id === id);
    if (i > -1) {
      if (!_data.orders[i].documents) _data.orders[i].documents = [];
      _data.orders[i].documents.push(docMeta);
      _save();
    }
  }

  init();
  return { onReady, getData, save:_save, addMovement, addMovements, setThreshold, getThreshold, addShipment, updateShipment, removeShipment, addTransfer, updateTransfer, getTransfers, setSerialCost, getSerialCost, setProductCost, setHubspotCompanyId, getHubspotCompanyId, getHubspotCompanyMap, setHubspotIgnored, isHubspotIgnored, getHubspotIgnored, setDeviceLocation, getDeviceLocation, getDeviceLocationMap, setForecastSetting, getForecastSettings, deleteSerial, deleteSerials, renameSerial, editSerialProperties, renameLocation, updateSerialCondition, updateSerialConditions, getSerialCondition, getSerialFlag, isSerialDiscrepant, clearSerialDiscrepant, savePO, getPO, getAllPOs, getPONumbers, getPOUnitCost, setSerialPO, getSerialPO, getSerialEvents, addCustomSupplier, addCustomLocation, getCustomSuppliers, getCustomLocations, addOrder, updateOrder, removeOrder, getOrders, addSupplier, updateSupplier, removeSupplier, getSupplierRecords, addProductRecord, updateProductRecord, removeProductRecord, getProductRecords, addAuditRecord, saveAuditRecord, deleteAuditRecord, getAuditRecords, setPendingUser, getPendingUser, removePendingUser, addPendingDeployment, getPendingDeployments, removePendingDeployment, updatePendingDeployment, addRfq, getRfqs, updateRfq, savePausedAudit, getPausedAudit, getAllPausedAudits, clearPausedAudit, exportJSON, importJSON, uploadDocument, addDocumentToShipment, removeDocumentFromShipment, addDocumentToOrder };
})();

let _currentView = 'dashboard';
function _refreshView() {
  try { RFQ.updateBadge(); } catch(e) {}
  try {
    if      (_currentView==='dashboard')  UI.renderDashboard();
    else if (_currentView==='stock-list') { UI.populateStockListFilters(); UI.renderStockList(); }
    else if (_currentView==='deployed')   { UI.populateDeployedFilters(); UI.renderDeployed(); }
    else if (_currentView==='history')    UI.renderHistory();
    else if (_currentView==='transit')    UI.renderTransitList();
    else if (_currentView==='transfers')  UI.renderTransferList();
    else if (_currentView==='orders')     UI.renderOrderList();
    else if (_currentView==='shipment-history') UI.renderShipmentHistory();
    else if (_currentView==='rfqs')       RFQ.render();
  } catch(e) {}
}
