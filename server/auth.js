/**
 * auth.js — who is calling. Verifies the Cognito ID token the browser sends as
 * `Authorization: Bearer <token>` and returns { uid, email, name }.
 *
 * Only two kinds of Cognito account count as signed in (as firestore.rules did):
 * one that came through the Microsoft Entra identity provider, and the single
 * break-glass account named by BREAKGLASS_USERNAME.
 *
 * AUTH_MODE=dev accepts unsigned "dev:" tokens for local development. It refuses
 * to start when NODE_ENV=production.
 * AUTH_MODE=off refuses everyone — for a deployment whose Cognito pool isn't ready.
 */
function createAuth(env = process.env) {
  const mode = ['dev', 'off'].includes(env.AUTH_MODE) ? env.AUTH_MODE : 'cognito';
  const dev = mode === 'dev';
  if (dev && env.NODE_ENV === 'production') throw new Error('AUTH_MODE=dev is not allowed with NODE_ENV=production');

  let verifier = null;
  if (mode === 'cognito') {
    for (const k of ['COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID', 'COGNITO_IDP_NAME']) {
      if (!env[k]) throw new Error(`${k} is not set`);
    }
    const { CognitoJwtVerifier } = require('aws-jwt-verify');
    verifier = CognitoJwtVerifier.create({ userPoolId: env.COGNITO_USER_POOL_ID, tokenUse: 'id', clientId: env.COGNITO_CLIENT_ID });
  }

  // { uid, email, name } or null
  async function verify(token) {
    if (!token || mode === 'off') return null;
    if (dev) {
      if (!token.startsWith('dev:')) return null;
      try {
        const { email, name } = JSON.parse(Buffer.from(token.slice(4), 'base64url').toString());
        if (!email) return null;
        return { uid: 'dev-' + String(email).toLowerCase(), email: String(email), name: String(name || email) };
      } catch { return null; }
    }
    let claims;
    try { claims = await verifier.verify(token); } catch { return null; }
    let ids = claims.identities || [];
    if (typeof ids === 'string') { try { ids = JSON.parse(ids); } catch { ids = []; } }
    const viaEntra = Array.isArray(ids) && ids.some(i => i && i.providerName === env.COGNITO_IDP_NAME);
    const breakGlass = !!env.BREAKGLASS_USERNAME && claims['cognito:username'] === env.BREAKGLASS_USERNAME;
    if (!viaEntra && !breakGlass) return null;
    if (!claims.email) return null;
    return { uid: claims.sub, email: String(claims.email), name: String(claims.name || claims.email) };
  }

  async function fromRequest(req) {
    const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
    return m ? verify(m[1]) : null;
  }

  return { mode, dev, verify, fromRequest };
}

module.exports = { createAuth };
