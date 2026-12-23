/**
 * inventoryStats.js — server-side reimplementation of the aggregation rules in
 * js/inventory.js (getInventoryMap / getAvailableSerials / getDeployedSerialRows /
 * getDeployedByCustomer). Those live as browser-global IIFE functions and aren't
 * importable into a Cloud Function.
 *
 * This is the single server-side copy: both hubspotSync.js and the metrics
 * endpoint use it, so the rules only ever need updating in one place.
 * Keep in sync with js/inventory.js if the aggregation rules change.
 */

// Serials currently in stock anywhere (mirrors Inventory.getAvailableSerials())
function computeAvailableSerials(movements) {
  const inStock = {}; // product||location -> Set<serial>
  for (const mv of movements) {
    const key = mv.product + '||' + (mv.location || '');
    if (!inStock[key]) inStock[key] = new Set();
    if (mv.type === 'IN') {
      for (const s of mv.serials) inStock[key].add(s);
    } else {
      for (const s of mv.serials) inStock[key].delete(s);
    }
  }
  const all = new Set();
  for (const set of Object.values(inStock)) for (const s of set) all.add(s);
  return all;
}

const UNCATEGORIZED = '(uncategorized)';

// mv.category is captured on the movement but can be blank; fall back to the
// product record's category, and bucket the rest explicitly rather than
// dropping the units.
function categoryOf(mv, productCategories) {
  return mv.category || productCategories[mv.product] || UNCATEGORIZED;
}

// Mirrors Inventory.getDeployedSerialRows() + getDeployedByCustomer().
// `productCategories` (product name -> category) is optional and only feeds the
// per-category breakdown; the deployment rules themselves are unchanged.
function computeDeployedByCustomer(movements, serialCosts, productCategories = {}) {
  const lastOut = {};
  for (const mv of movements) {
    // isTransfer = a warehouse-to-warehouse move, not a dispatch
    if (mv.type === 'OUT' && !mv.isRmaTl && !mv.isTransfer) {
      for (const s of mv.serials) lastOut[s] = mv;
    }
  }
  const availableSerials = computeAvailableSerials(movements);

  const byCustomer = {};
  for (const [serial, mv] of Object.entries(lastOut)) {
    if (availableSerials.has(serial)) continue; // re-received into stock
    const key = mv.customer || '(no customer)';
    if (!byCustomer[key]) byCustomer[key] = { units: 0, value: 0, costedUnits: 0, categories: {} };
    const cat = categoryOf(mv, productCategories);
    if (!byCustomer[key].categories[cat]) byCustomer[key].categories[cat] = { units: 0, value: 0, costedUnits: 0 };
    const agg = byCustomer[key];
    const catAgg = agg.categories[cat];
    agg.units++;
    catAgg.units++;
    const cost = serialCosts[serial.toUpperCase()];
    // "costed" here matches costedCount()/costCoverage: a present (non-null)
    // serialCosts entry. An uncosted serial contributes 0 to value.
    if (cost != null) {
      agg.value += cost;
      agg.costedUnits++;
      catAgg.value += cost;
      catAgg.costedUnits++;
    }
  }
  return byCustomer;
}

/**
 * Per-customer deployed hardware, joined to HubSpot Company IDs.
 *
 * Categories are returned raw — what counts as an "ordering point" is a pricing
 * rule and lives in the consumer, not here. Unmapped customers are included and
 * flagged: silently dropping them makes a billing gap look like zero hardware.
 */
function computeDeployedByCompany({ data, movements, serialCosts }) {
  const hubspotCompanyMap = data.hubspotCompanyMap || {};
  const productCategories = {};
  for (const r of data.productRecords || []) {
    if (r && r.name && r.category) productCategories[r.name] = r.category;
  }

  // Fallback layer for legacy movements whose category is blank on a product
  // that was never added as an admin productRecord — most notably the ~26
  // core products hardcoded in js/inventory.js's HARDCODED_PRODUCTS (POS
  // Terminal, Kiosk, MPOS, Tableside AI Device, ...). That list is
  // deliberately NOT mirrored into functions/ (see the file-level note at the
  // top of this file) — copying it here would just create a second
  // hand-maintained list that drifts out of sync with the SPA.
  // Instead, infer the category from *other* movements of the same product
  // that do carry one: scan every movement once and record product -> category,
  // preferring a stock-IN movement's category on conflict (the stock-in form
  // auto-fills from the product list, so it's the most trustworthy source),
  // otherwise first-seen wins. Only fills gaps productRecords doesn't already
  // cover — an explicit productRecords category always takes priority.
  // Full resolution order (see categoryOf): mv.category -> productRecords ->
  // derived-from-movements -> "(uncategorized)". A unit that still lands in
  // "(uncategorized)" after all three is a genuine unknown, not a bug —
  // EasyOB should surface it as needs-review, not silently count or drop it.
  const derivedCategories = {};
  const derivedFromIn = {};
  for (const mv of movements) {
    if (!mv.category || !mv.product) continue;
    if (derivedCategories[mv.product] === undefined) {
      derivedCategories[mv.product] = mv.category;
      derivedFromIn[mv.product] = mv.type === 'IN';
    } else if (mv.type === 'IN' && !derivedFromIn[mv.product]) {
      derivedCategories[mv.product] = mv.category;
      derivedFromIn[mv.product] = true;
    }
  }
  for (const [product, cat] of Object.entries(derivedCategories)) {
    if (!(product in productCategories)) productCategories[product] = cat;
  }

  const byCustomer = computeDeployedByCustomer(movements, serialCosts, productCategories);

  const round = (agg) => ({ ...agg, value: Math.round(agg.value) });
  const customers = Object.entries(byCustomer)
    .map(([customer, agg]) => {
      const categories = {};
      for (const [cat, catAgg] of Object.entries(agg.categories)) categories[cat] = round(catAgg);
      return {
        customer,
        hubspotCompanyId: hubspotCompanyMap[customer] || null,
        unmapped: !hubspotCompanyMap[customer],
        units: agg.units,
        costedUnits: agg.costedUnits,
        costCoverage: agg.units ? +(agg.costedUnits / agg.units).toFixed(3) : null,
        value: Math.round(agg.value),
        categories,
      };
    })
    .sort((a, b) => b.units - a.units || a.customer.localeCompare(b.customer));

  return {
    customers,
    summary: {
      customers: customers.length,
      unmappedCustomers: customers.filter((c) => c.unmapped).length,
      units: sum(customers.map((c) => c.units)),
      value: sum(customers.map((c) => c.value)),
    },
  };
}

/**
 * Read the inventory documents. After the v106 storage split the movements
 * ledger lives in its own doc, flagged by `movementsSplit` on the main doc.
 */
async function loadInventory(db) {
  const snap = await db.collection('inventory').doc('main').get();
  const data = snap.data() || {};
  let movements = data.movements || [];
  if (data.movementsSplit) {
    const mvSnap = await db.collection('inventory').doc('movements').get();
    movements = (mvSnap.data() || {}).movements || [];
  }
  return { data, movements, serialCosts: data.serialCosts || {} };
}

const sum = (arr) => arr.reduce((a, b) => a + b, 0);

function valueOf(serials, serialCosts) {
  return Math.round(sum([...serials].map((s) => serialCosts[String(s).toUpperCase()] || 0)));
}
function costedCount(serials, serialCosts) {
  return [...serials].filter((s) => serialCosts[String(s).toUpperCase()] != null).length;
}

/**
 * Aggregate figures for the executive dashboard.
 *
 * Stock/deployed/transit are point-in-time snapshots and ignore the date range —
 * "cash tied up in hardware" is a balance, not a flow. Only `received` and
 * `deployedInPeriod` respect from/to.
 */
function computeMetrics({ data, movements, serialCosts }, fromMs, toMs) {
  const available = computeAvailableSerials(movements);
  const byCustomer = computeDeployedByCustomer(movements, serialCosts);

  const inTransitSerials = new Set();
  for (const sh of data.shipments || []) {
    if (sh.status !== 'in-transit') continue;
    for (const p of sh.products || []) for (const s of p.serials || []) inTransitSerials.add(s);
  }
  // Units on a truck between two warehouses: dispatched out of the source, not
  // yet received at the destination. Mirrors Inventory.getTransferInFlightSerials()
  // — without this they would count in neither stock nor transit and just vanish.
  for (const t of data.transfers || []) {
    if (t.status !== 'in-transit') continue;
    const received = new Set((t.receivedSerials || []).map((s) => String(s).toUpperCase()));
    for (const p of t.products || []) {
      for (const s of p.serials || []) if (!received.has(String(s).toUpperCase())) inTransitSerials.add(s);
    }
  }

  const inWindow = (mv) => {
    const t = +new Date(mv.date);
    return !isNaN(t) && t >= fromMs && t < toMs;
  };
  // Both legs of a location transfer are excluded — nothing was received from a
  // supplier or sent to a customer, the units just changed warehouse.
  const received = movements.filter((mv) => mv.type === 'IN' && !mv.isTransfer && inWindow(mv));
  const sentOut = movements.filter((mv) => mv.type === 'OUT' && !mv.isRmaTl && !mv.isTransfer && inWindow(mv));
  const rmaTl = movements.filter((mv) => mv.type === 'OUT' && mv.isRmaTl && inWindow(mv));

  const deployedUnits = sum(Object.values(byCustomer).map((v) => v.units));
  const deployedValue = Math.round(sum(Object.values(byCustomer).map((v) => v.value)));

  // How much of the stock actually carries a cost. The value figures are only
  // as trustworthy as this — an uncosted serial contributes 0, silently
  // understating the total.
  const costed = costedCount(available, serialCosts);

  return {
    stock: {
      units: available.size,
      value: valueOf(available, serialCosts),
      costedUnits: costed,
      costCoverage: available.size ? +(costed / available.size).toFixed(3) : null,
    },
    deployed: { units: deployedUnits, value: deployedValue, customers: Object.keys(byCustomer).length },
    inTransit: { units: inTransitSerials.size, value: valueOf(inTransitSerials, serialCosts) },
    flow: {
      receivedUnits: sum(received.map((mv) => mv.serials.length)),
      deployedUnits: sum(sentOut.map((mv) => mv.serials.length)),
      rmaTotalLossUnits: sum(rmaTl.map((mv) => mv.serials.length)),
    },
    productLines: new Set(movements.map((mv) => mv.product).filter(Boolean)).size,
  };
}

// ── MDM API: per-serial records and incoming stock ──────────────────────────

// IN movements written by churn / recall carry a label, not a supplier.
const NOT_A_SUPPLIER = (s) => !s || s.startsWith('Churned: ') || s === 'Recalled from deployment';

/**
 * One record per serial known to inventory, for the MDM team.
 *
 * Mirrors js/inventory.js: getAllSerialRows (in stock, in-flight transfers,
 * in-transit shipments), getTotalLossRows (in stock with condition fail-tl),
 * getDeployedSerialRows and getRmaTlDispatchedRows (last dispatch OUT, not back
 * in stock; rmaTlType is 'rma' or 'fail-tl', missing = 'rma').
 *
 * A serial can sit in more than one of those lists (they are built
 * independently). Serial Lookup (getSerialInfo) resolves it from the serial's
 * last movement, lets an in-flight transfer override that, and only looks at
 * shipments when there are no movements at all. Here, first match wins:
 *   1. in-flight transfer  — as getSerialInfo: the dispatch leg is an OUT, and
 *                            getDeployedSerialRows can still list a recalled unit
 *                            under its old customer while it is on the truck.
 *   2. in stock            — the latest IN decides product/location when a serial
 *                            sits in two buckets (getSerialInfo also uses it).
 *   3. in-transit shipment — differs from getSerialInfo, which would say
 *                            "dispatched": createShipment refuses stock and
 *                            deployed serials, so a shipment holding an RMA'd
 *                            serial was registered after the dispatch (the unit
 *                            coming back) and is the newer fact.
 *   4. dispatched          — the LATEST non-transfer OUT decides deployed vs
 *                            rma / total-loss. getSerialInfo checks the deployed
 *                            list before the RMA list, so a unit deployed, recalled
 *                            and then sent out as RMA would read as deployed to
 *                            its old customer there; the latest OUT is what
 *                            actually happened.
 */
function computeSerialRecords({ data, movements, serialCosts = data.serialCosts || {} }) {
  const up = (s) => String(s).toUpperCase();
  const hubspotCompanyMap = data.hubspotCompanyMap || {};
  const deviceLocationMap = data.deviceLocationMap || {};
  const serialPOs = data.serialPOs || {};
  const serialConditions = data.serialConditions || {};
  const serialFlags = data.serialFlags || {};
  const purchaseOrders = data.purchaseOrders || {};
  const orders = data.orders || [];

  // Inventory map, as getInventoryMap(): product||location -> bucket
  const buckets = {};
  const latestIn = {};  // SERIAL -> latest IN movement
  const ins = {};       // SERIAL -> every IN movement, oldest first
  for (const mv of movements) {
    const key = mv.product + '||' + (mv.location || '');
    if (!buckets[key]) buckets[key] = { product: mv.product, category: mv.category || '', location: mv.location || '', inStock: new Set() };
    for (const s of mv.serials || []) {
      if (mv.type === 'IN') {
        buckets[key].inStock.add(s);
        latestIn[up(s)] = mv;
        (ins[up(s)] = ins[up(s)] || []).push(mv);
      } else {
        buckets[key].inStock.delete(s);
      }
    }
  }
  const available = new Set();
  for (const b of Object.values(buckets)) for (const s of b.inStock) available.add(s);

  // Supplier: the PO's supplier when the serial has one, otherwise the latest IN
  // that names a real supplier (transfer legs copy it forward; churn / recall
  // legs carry a label instead), otherwise ''.
  const supplierFor = (S, poNumber, fallback = '') => {
    if (poNumber) {
      const po = purchaseOrders[poNumber];
      if (po && po.supplier) return po.supplier;
      const order = orders.find((o) => o.poNumber === poNumber);
      if (order && order.supplier) return order.supplier;
    }
    if (fallback) return fallback;
    const real = (ins[S] || []).filter((mv) => !NOT_A_SUPPLIER(mv.supplier)).pop();
    return real ? real.supplier : '';
  };

  // Fields read off the latest IN, as getAllSerialRows computes them. Filled for
  // every serial that has ever been received, whatever its status now.
  const provenance = (serial) => {
    const S = up(serial);
    const inMv = latestIn[S];
    const sc = S in serialConditions ? serialConditions[S] : null;
    const poNumber = (inMv && inMv.poNumber) || serialPOs[S] || '';
    return {
      poNumber,
      supplier: supplierFor(S, poNumber),
      receivedDate: inMv ? (inMv.receivedDate || inMv.date || null) : null,
      condition: sc !== null ? (sc.condition || '') : (inMv && inMv.condition !== 'used' ? (inMv.condition || '') : ''),
      used: !!inMv && (inMv.used === true || inMv.condition === 'used'),
    };
  };

  const customerFields = (customer) => {
    const loc = deviceLocationMap[customer.trim()];
    return {
      customer,
      hubspotCompanyId: (customer && hubspotCompanyMap[customer.trim()]) || null,
      restaurantId: loc && loc.restaurantId != null ? Number(loc.restaurantId) : null,
      businessId: loc && loc.businessId != null ? Number(loc.businessId) : null,
    };
  };
  const noCustomer = { customer: '', hubspotCompanyId: null, restaurantId: null, businessId: null };

  const records = new Map(); // SERIAL -> record; first status in priority order wins
  const add = (serial, rec) => {
    const S = up(serial);
    if (records.has(S) || !rec.product) return;
    records.set(S, {
      serial,
      product: rec.product,
      category: rec.category || '',
      status: rec.status,
      location: rec.location || '',
      ...rec.customerFields,
      deployedAt: rec.deployedAt || null,
      deployRef: rec.deployRef || '',
      ...rec.prov,
      cost: serialCosts[S] ?? null,
      discrepant: !!(serialFlags[S] && serialFlags[S].discrepant === true),
    });
  };

  // 1. In flight between two warehouses (getInFlightTransfers / _inFlightSerials)
  for (const t of data.transfers || []) {
    if (t.status !== 'in-transit') continue;
    const received = new Set((t.receivedSerials || []).map(up));
    for (const p of t.products || []) {
      for (const serial of p.serials || []) {
        if (received.has(up(serial))) continue;
        add(serial, { product: p.product, category: p.category, status: 'in-transit', location: t.to || '',
          customerFields: noCustomer, prov: provenance(serial) });
      }
    }
  }

  // 2. In stock (getAllSerialRows), fail-tl reported as total-loss (getTotalLossRows).
  //    Visit each serial's latest-IN bucket first so it wins a double booking.
  const stockRows = [];
  for (const b of Object.values(buckets)) {
    for (const serial of b.inStock) {
      const inMv = latestIn[up(serial)];
      const home = inMv && inMv.product === b.product && (inMv.location || '') === b.location;
      stockRows.push({ serial, b, home });
    }
  }
  stockRows.sort((x, y) => y.home - x.home);
  for (const { serial, b } of stockRows) {
    const prov = provenance(serial);
    add(serial, { product: b.product, category: b.category, location: b.location,
      status: prov.condition === 'fail-tl' ? 'total-loss' : 'in-stock',
      customerFields: noCustomer, prov });
  }

  // 3. On a supplier shipment still in transit
  for (const sh of data.shipments || []) {
    if (sh.status !== 'in-transit') continue;
    for (const p of sh.products || []) {
      for (const serial of p.serials || []) {
        // Not received yet: no condition or received date (getAllSerialRows gives condition '')
        const poNumber = sh.poNumber || serialPOs[up(serial)] || '';
        const prov = { poNumber, supplier: supplierFor(up(serial), poNumber, sh.supplier || ''),
          receivedDate: null, condition: '', used: false };
        add(serial, { product: p.product, category: p.category, status: 'in-transit', location: sh.location || '',
          customerFields: noCustomer, prov });
      }
    }
  }

  // 4. Dispatched: last non-transfer OUT, not back in stock
  //    (getDeployedSerialRows / getRmaTlDispatchedRows)
  const lastOut = {};
  for (const mv of movements) {
    if (mv.type === 'OUT' && !mv.isTransfer) for (const s of mv.serials || []) lastOut[s] = mv;
  }
  for (const [serial, mv] of Object.entries(lastOut)) {
    if (available.has(serial)) continue;
    const status = !mv.isRmaTl ? 'deployed' : (mv.rmaTlType === 'fail-tl' ? 'total-loss' : 'rma');
    add(serial, { product: mv.product, category: mv.category, status,
      customerFields: customerFields(mv.customer || ''),
      deployedAt: mv.date, deployRef: mv.ref, prov: provenance(serial) });
  }

  return [...records.values()];
}

/**
 * Stock on its way in. Mirrors the In Transit view (shipments with status
 * 'in-transit', as getAllSerialRows / getStats read them) and the open count on
 * the Purchase Orders view (orders 'pending' or 'partial', as dashboard.js
 * openPOs). An 'in-transit' order is fully shipped, so its units are already in
 * `shipments`; a 'partial' order's quantities are as ordered and can overlap
 * with a shipment already arranged against it.
 */
function computeIncoming({ data }) {
  const shipments = (data.shipments || [])
    .filter((sh) => sh.status === 'in-transit')
    .map((sh) => ({
      id: sh.id,
      poNumber: sh.poNumber || '',
      supplier: sh.supplier || '',
      location: sh.location || '',
      expectedDate: sh.expectedBy || null,
      products: (sh.products || []).map((p) => ({
        product: p.product,
        category: p.category || '',
        quantity: (p.serials || []).length,
        serials: (p.serials || []).filter((s) => !String(s).toUpperCase().startsWith('NS-')),
        unitCost: p.unitCost ?? null,
      })),
    }));

  const orders = (data.orders || [])
    .filter((o) => o.status === 'pending' || o.status === 'partial')
    .map((o) => ({
      id: o.id,
      poNumber: o.poNumber || '',
      supplier: o.supplier || '',
      status: o.status,
      expectedDate: o.expectedBy || null,
      products: (o.products || []).map((p) => ({ product: p.product, quantity: p.qty, unitCost: p.unitCost ?? null })),
    }));

  return { shipments, orders };
}

module.exports = {
  computeAvailableSerials,
  computeDeployedByCustomer,
  computeDeployedByCompany,
  loadInventory,
  computeMetrics,
  computeSerialRecords,
  computeIncoming,
};
