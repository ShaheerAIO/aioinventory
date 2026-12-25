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
 * AUTH_MODE=password is the stage site: one super admin, STAGE_LOGIN_USERNAME and
 * STAGE_LOGIN_PASSWORD (16+ characters), no Cognito. login() issues a 12-hour HS256
 * JWT signed with a key derived from the password, so sessions survive a restart and
 * changing the password ends them all. It refuses to start when APP_ENV=production
 * (not NODE_ENV, which is 'production' in every container).
 */
const crypto = require('crypto');

const SESSION_SECONDS = 12 * 60 * 60;

function createPasswordLogin(env) {
  const { STAGE_LOGIN_USERNAME: username, STAGE_LOGIN_PASSWORD: password } = env;
  if (env.APP_ENV === 'production') throw new Error('AUTH_MODE=password is not allowed with APP_ENV=production');
  if (!username) throw new Error('STAGE_LOGIN_USERNAME is not set');
  if (!password) throw new Error('STAGE_LOGIN_PASSWORD is not set');
  if (password.length < 16) throw new Error('STAGE_LOGIN_PASSWORD must be at least 16 characters');

  const ident = { uid: 'stage-superadmin', email: `${username}@stage.invalid`, name: 'Stage admin' };
  const key = crypto.scryptSync(password, 'aio-inventory stage session v1', 32);
  const sha256 = s => crypto.createHash('sha256').update(s).digest();
  const wantUser = sha256(username), wantPass = sha256(password);
  const encode = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const decode = s => JSON.parse(Buffer.from(s, 'base64url').toString());
  const sign = s => crypto.createHmac('sha256', key).update(s).digest('base64url');

  // { token, exp } (exp in seconds, as in the token) or null
  function login(user, pass) {
    if (typeof user !== 'string' || typeof pass !== 'string') return null;
    // Compare both every time, so timing doesn't say which one was wrong
    const userOk = crypto.timingSafeEqual(sha256(user), wantUser);
    const passOk = crypto.timingSafeEqual(sha256(pass), wantPass);
    if (!userOk || !passOk) return null;
    const iat = Math.floor(Date.now() / 1000), exp = iat + SESSION_SECONDS;
    const body = encode({ alg: 'HS256', typ: 'JWT' }) + '.' +
                 encode({ sub: ident.uid, email: ident.email, name: ident.name, iat, exp });
    return { token: body + '.' + sign(body), exp };
  }

  function verify(token) {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const got = Buffer.from(parts[2]), want = Buffer.from(sign(parts[0] + '.' + parts[1]));
      if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
      if (decode(parts[0]).alg !== 'HS256') return null;
      const { sub, exp } = decode(parts[1]);
      if (sub !== ident.uid || typeof exp !== 'number' || exp * 1000 <= Date.now()) return null;
      return { ...ident };
    } catch { return null; }
  }

  return { ident, login, verify };
}

function createAuth(env = process.env) {
  const mode = ['dev', 'off', 'password'].includes(env.AUTH_MODE) ? env.AUTH_MODE : 'cognito';
  const dev = mode === 'dev';
  if (dev && env.NODE_ENV === 'production') throw new Error('AUTH_MODE=dev is not allowed with NODE_ENV=production');

  const passwordLogin = mode === 'password' ? createPasswordLogin(env) : null;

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
    if (passwordLogin) return passwordLogin.verify(token);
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

  return {
    mode, dev, verify, fromRequest,
    ...(passwordLogin && { login: passwordLogin.login, stageAdmin: passwordLogin.ident }),
  };
}

module.exports = { createAuth };
