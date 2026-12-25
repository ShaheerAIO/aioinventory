/**
 * auth.js — AIO Inventory sign-in & roles (AWS)
 *
 * Sign-in is Microsoft Entra ID through Amazon Cognito: the browser is sent to
 * Cognito's sign-in page with Entra as the identity provider (authorization code
 * + PKCE, no client secret), and comes back here with a code that is swapped for
 * tokens. Every call to the server carries the Cognito ID token; the server
 * checks it and decides what the caller may do (server/rules.js).
 *
 * Roles live in Postgres (users table): { name, email, role, perms? }. The server
 * creates or joins your profile on first sign-in (GET /api/me).
 *
 * The one break-glass account is a plain Cognito user, signed in from the
 * unlisted ?signin=fallback URL — see AWS-SETUP.md.
 *
 * Local development (server AUTH_MODE=dev) skips Cognito: you type an email.
 * The stage site (server AUTH_MODE=password) has one username and password instead.
 */
const Auth = (() => {

  const TOKENS_KEY = 'aio_auth_v1';
  const PKCE_KEY   = 'aio_pkce_v1';

  let _cfg          = null;
  let _currentUser  = null;  // { uid, email, displayName }
  let _userProfile  = null;  // { name, email, role, perms? }
  let _onAuthReady  = [];
  let _authReady    = false;
  let _redirectError = null;

  // ── Tokens ──────────────────────────────────────────────────────────────
  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const randomStr = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
  function _claims(jwt) {
    try { return JSON.parse(decodeURIComponent(escape(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); }
    catch(_) { return {}; }
  }
  function _readTokens()   { try { return JSON.parse(localStorage.getItem(TOKENS_KEY)) || null; } catch(_) { return null; } }
  function _saveTokens(t)  { try { localStorage.setItem(TOKENS_KEY, JSON.stringify(t)); } catch(_) {} }
  function _clearTokens()  { try { localStorage.removeItem(TOKENS_KEY); } catch(_) {} }

  async function _tokenRequest(params) {
    const res = await fetch(`https://${_cfg.cognito.domain}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: _cfg.cognito.clientId, ...params }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(body.error_description || body.error || 'Sign-in failed'); e.code = body.error || 'token-' + res.status; throw e; }
    return body;
  }

  let _refreshing = null;
  // A current ID token, refreshed when it has under five minutes left; null when signed out
  async function getIdToken() {
    const t = _readTokens();
    if (!t) return null;
    if (_cfg.authMode === 'dev' || (t.exp - Date.now()) > 5 * 60 * 1000) return t.idToken;
    if (_cfg.authMode === 'password') return t.exp > Date.now() ? t.idToken : null;   // no refresh: sign in again
    if (!t.refreshToken) return null;
    if (!_refreshing) {
      _refreshing = _tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refreshToken })
        .then(r => { const n = { ...t, idToken: r.id_token, exp: _claims(r.id_token).exp * 1000 }; _saveTokens(n); return n.idToken; })
        .catch(e => { if (e.code === 'invalid_grant') _clearTokens(); return null; })
        .finally(() => { _refreshing = null; });
    }
    return _refreshing;
  }

  // fetch() against our own server with the ID token attached
  async function api(path, opts = {}) {
    const token = await getIdToken();
    const headers = { ...(opts.headers || {}), Authorization: 'Bearer ' + token };
    let body = opts.body;
    if (body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return fetch(path, { ...opts, headers, body });
  }
  async function apiJSON(path, opts) {
    const res = await api(path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || ('Server error ' + res.status)); e.status = res.status; throw e; }
    return data;
  }

  // ── Initialise ──────────────────────────────────────────────────────────
  async function init() {
    try {
      _cfg = await ENV.config();
      await _finishRedirect();
    } catch(e) {
      _redirectError = e;
    }

    let signedIn = false;
    if (_cfg && await getIdToken()) {
      try {
        const res = await api('/api/me');
        if (res.ok) {
          const me = await res.json();
          _currentUser = { uid: me.uid, email: me.email, displayName: me.profile.name };
          _userProfile = me.profile;
          signedIn = true;
        } else if (res.status === 403) {
          // Access removed by an admin — back to the login screen
          _clearTokens();
        } else if (res.status === 401) {
          _clearTokens();
        } else {
          throw new Error('Server error ' + res.status);
        }
      } catch(e) {
        // Never lock someone out on an unexpected error — degrade to view only
        const c = _claims(_readTokens()?.idToken || '');
        _currentUser = { uid: c.sub || '', email: c.email || '', displayName: c.name || c.email || '' };
        _userProfile = { name: c.name || c.email || '', email: c.email || '', role: 'view' };
        signedIn = !!c.email;
      }
    }
    _authReady = true;
    _onAuthReady.forEach(fn => fn(signedIn));
    _onAuthReady = [];
  }

  // Back from Cognito with ?code=…&state=… (or ?error=…): swap the code for tokens
  async function _finishRedirect() {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return;
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(PKCE_KEY)); } catch(_) {}
    sessionStorage.removeItem(PKCE_KEY);
    history.replaceState(null, '', location.pathname + ((saved && saved.hash) || ''));
    if (q.has('error')) {
      const e = new Error(q.get('error_description') || q.get('error'));
      e.code = q.get('error');
      throw e;
    }
    if (!saved || saved.state !== q.get('state')) {
      const e = new Error('Sign-in did not match this browser tab — please try again.');
      e.code = 'state-mismatch';
      throw e;
    }
    const r = await _tokenRequest({
      grant_type: 'authorization_code', code: q.get('code'),
      redirect_uri: location.origin + '/', code_verifier: saved.verifier,
    });
    _saveTokens({ idToken: r.id_token, refreshToken: r.refresh_token, exp: _claims(r.id_token).exp * 1000 });
  }

  // Send the browser to Cognito. With an identity provider name it goes straight
  // on to Microsoft; without one Cognito shows its own (break-glass) login.
  async function _redirectToCognito(idp) {
    const verifier = randomStr(), state = randomStr();
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, hash: location.hash }));
    const p = new URLSearchParams({
      response_type: 'code', client_id: _cfg.cognito.clientId, redirect_uri: location.origin + '/',
      scope: 'openid email profile', state, code_challenge: challenge, code_challenge_method: 'S256',
    });
    if (idp) p.set('identity_provider', idp);
    location.assign(`https://${_cfg.cognito.domain}/oauth2/authorize?${p}`);
    await new Promise(() => {});   // the page is leaving
  }

  function _devSignIn() {
    const email = prompt('LOCAL sign-in — any email (no password; only works on a dev server):', localStorage.getItem('aio_dev_email') || '');
    if (!email) { const e = new Error('Cancelled'); e.code = 'cancelled'; throw e; }
    localStorage.setItem('aio_dev_email', email);
    const token = 'dev:' + b64url(new TextEncoder().encode(JSON.stringify({ email, name: email.split('@')[0] })));
    _saveTokens({ idToken: token, exp: Date.now() + 365 * 86400000 });
  }

  function onReady(fn) {
    if (_authReady) fn(!!_currentUser); else _onAuthReady.push(fn);
  }

  function getRedirectError() { return _redirectError; }
  function getAuthMode() { return _cfg?.authMode; }
  function getUser()    { return _currentUser; }
  function getProfile() { return _userProfile; }
  // superadmin = admin + may rewrite any property of any unit (see UI super-edit)
  function isSuperAdmin() { return _userProfile?.role === 'superadmin'; }
  function isAdmin()    { return _userProfile?.role === 'admin' || isSuperAdmin(); }
  function canEdit()    { return isAdmin() || _userProfile?.role === 'edit'; }
  function getName()    { return _userProfile?.name || _currentUser?.email || ''; }

  // Super admin features a super admin can tick on for anyone (users.perms).
  // A super admin has them all. The server checks them too.
  const PERMS = {
    forecast:       { label: 'Forecast page',                 hint: 'Integrations → Forecast. Saving its settings needs Editor or higher.' },
    buddyAccess:    { label: 'Buddy Access page',             hint: 'Integrations → Buddy Access: add restaurants to a buddy, remove MFA.' },
    superEdit:      { label: 'Edit all properties of a unit', hint: 'Serial Lookup → Edit all properties. Needs Editor or higher.' },
    dashboardWrite: { label: 'Change the AIO dashboard',      hint: 'Map Devices: map, fix, move and "not a customer". Needs Admin.' },
  };
  function can(perm) { return isSuperAdmin() || _userProfile?.perms?.[perm] === true; }

  // ── Sign in / out ───────────────────────────────────────────────────────
  function _offCheck() {
    if (_cfg.authMode === 'off') { const e = new Error('Sign-in is not set up on this server yet.'); e.code = 'sign-in-off'; throw e; }
  }

  async function signInWithMicrosoft() {
    if (!_cfg) _cfg = await ENV.config();
    _offCheck();
    if (_cfg.authMode === 'dev') return _devSignIn();
    return _redirectToCognito(_cfg.cognito.idpName);
  }

  // Break-glass only — Cognito's own username/password page (see AWS-SETUP.md)
  async function signInBreakGlass() {
    if (!_cfg) _cfg = await ENV.config();
    _offCheck();
    if (_cfg.authMode === 'dev') return _devSignIn();
    return _redirectToCognito(null);
  }

  // The stage site's one login (server AUTH_MODE=password)
  async function signInWithPassword(username, password) {
    const fail = code => { const e = new Error('Sign-in failed'); e.code = code; throw e; };
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }).catch(() => fail('server-unreachable'));
    if (res.status === 401) fail('wrong-login');
    if (res.status === 429) fail('too-many-attempts');
    if (!res.ok) fail('login-' + res.status);
    const { token, exp } = await res.json();
    _saveTokens({ idToken: token, exp: exp * 1000 });
  }

  async function signOut() {
    _clearTokens();
    if (_cfg && _cfg.authMode === 'cognito') {
      const p = new URLSearchParams({ client_id: _cfg.cognito.clientId, logout_uri: location.origin + '/' });
      location.assign(`https://${_cfg.cognito.domain}/logout?${p}`);
      return;
    }
    window.location.reload();
  }

  return { init, onReady, getUser, getProfile, getIdToken, api, apiJSON, isSuperAdmin, isAdmin, canEdit, can, PERMS, getName, getRedirectError, getAuthMode, signInWithMicrosoft, signInBreakGlass, signInWithPassword, signOut };
})();

// ── User Management (admin only — the server enforces who may change what) ──
const UserManager = (() => {

  async function listUsers() {
    return (await Auth.apiJSON('/api/users')).users;   // migrated (superseded) profiles already left out
  }

  async function getUser(uid) {
    try { return await Auth.apiJSON('/api/users/' + encodeURIComponent(uid)); } catch(_) { return {}; }
  }

  const _patch = (uid, changes) => Auth.apiJSON('/api/users/' + encodeURIComponent(uid), { method: 'PATCH', body: changes });

  async function updateUserRole(uid, role) { await _patch(uid, { role }); }

  async function deleteUser(uid) {
    // Soft-delete: the profile stays so the same person signing in again is
    // refused rather than silently handed a fresh view-only account.
    await _patch(uid, { deleted: true, deletedAt: new Date().toISOString() });
  }

  async function reactivateUser(uid, name, role) {
    await _patch(uid, { name, role, deleted: false, deletedAt: null, reactivatedAt: new Date().toISOString() });
  }

  // perms: { forecast: true, ... } — super admin only (server/rules.js)
  async function updateUserPerms(uid, perms) { await _patch(uid, { perms }); }

  function addPendingUser(email, name, role) {
    // Stored in the inventory data. On their first sign-in this is what gives
    // them a role other than view-only.
    DB.setPendingUser(email, name, role);
  }

  return { listUsers, getUser, addPendingUser, updateUserRole, updateUserPerms, deleteUser, reactivateUser };
})();

// Start auth immediately
Auth.init();
