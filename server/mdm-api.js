/*
 * mdm-api.js — read-only HTTP API for the MDM (device management) team, mounted
 * at /mdm/v1. Serial-level records and incoming stock, computed by
 * computeSerialRecords / computeIncoming in functions/inventoryStats.js.
 * Nothing here writes. Authenticated with a shared key (env MDM_API_KEY) sent as
 * `Authorization: Bearer <key>`; with no key configured every request is refused.
 */
const crypto = require('crypto');
const express = require('express');
const { computeSerialRecords, computeIncoming } = require('../functions/inventoryStats');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

function createMdmApi({ store, env = process.env }) {
  const router = express.Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const key = env.MDM_API_KEY;
    const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
    if (!key || !m || !crypto.timingSafeEqual(sha(m[1]), sha(key))) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Read only' });
    next();
  });

  async function load() {
    const { fields } = await store.getFields();
    return { data: fields, movements: fields.movements || [], serialCosts: fields.serialCosts || {} };
  }

  router.get('/serials', async (req, res, next) => {
    try {
      const { status, product, customer, restaurantId } = req.query;
      let serials = computeSerialRecords(await load());
      if (status) serials = serials.filter((r) => r.status === status);
      if (product) serials = serials.filter((r) => r.product === product);
      if (customer) serials = serials.filter((r) => r.customer === customer);
      if (restaurantId) serials = serials.filter((r) => r.restaurantId === Number(restaurantId));
      res.json({ generatedAt: new Date().toISOString(), count: serials.length, serials });
    } catch (e) { next(e); }
  });

  router.get('/serials/:serial', async (req, res, next) => {
    try {
      const want = String(req.params.serial).trim().toUpperCase();
      const rec = computeSerialRecords(await load()).find((r) => String(r.serial).trim().toUpperCase() === want);
      if (!rec) return res.status(404).json({ error: 'Not found' });
      res.json(rec);
    } catch (e) { next(e); }
  });

  router.get('/incoming', async (req, res, next) => {
    try {
      res.json({ generatedAt: new Date().toISOString(), ...computeIncoming({ data: (await load()).data }) });
    } catch (e) { next(e); }
  });

  return router;
}

module.exports = { createMdmApi };
