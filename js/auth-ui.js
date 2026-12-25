/**
 * auth-ui.js — Login screen, user header bar, admin users panel
 */

const AuthUI = (() => {

  // ── Login screen ──────────────────────────────────────────────────────
  // Microsoft Entra ID is the only advertised way in. The password form is the
  // break-glass admin login and only renders on the unlisted ?signin=fallback
  // URL — there is deliberately no link to it. See ENTRA-SETUP.md.
  const MS_MARK = `<svg width="18" height="18" viewBox="0 0 23 23" aria-hidden="true" style="flex:none;">
    <rect x="1"  y="1"  width="10" height="10" fill="#F25022"/>
    <rect x="12" y="1"  width="10" height="10" fill="#7FBA00"/>
    <rect x="1"  y="12" width="10" height="10" fill="#00A4EF"/>
    <rect x="12" y="12" width="10" height="10" fill="#FFB900"/></svg>`;

  // The stage site (server AUTH_MODE=password) has this form instead of Microsoft
  const PASSWORD_FORM = `
          <form id="login-form">
            <div class="form-group" style="margin-bottom:12px;">
              <label class="form-label" for="login-username">Username</label>
              <input class="fi" id="login-username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus />
            </div>
            <div class="form-group" style="margin-bottom:18px;">
              <label class="form-label" for="login-password">Password</label>
              <input class="fi" id="login-password" name="password" type="password" autocomplete="current-password" required />
            </div>
            <button class="btn btn-primary login-btn" id="btn-password-login" type="submit">Sign in</button>
          </form>`;

  function showLoginScreen() {
    const passwordMode = Auth.getAuthMode() === 'password';
    const fallback = new URLSearchParams(location.search).get('signin') === 'fallback';

    document.body.innerHTML = `
      <div class="login-wrap">
        <div class="login-card">
          <div class="login-logo">
            <img src="assets/aio-mark.svg" alt="AIO" class="login-logo-img" />
            <div class="login-logo-label">Inventory System</div>
          </div>
          <div id="login-error" class="login-error" style="display:none;"></div>
          ${passwordMode ? PASSWORD_FORM : `
          <button class="btn btn-primary login-btn" id="btn-ms-login" style="display:flex;align-items:center;justify-content:center;gap:10px;">
            ${MS_MARK}<span>Sign in with Microsoft</span>
          </button>
          ${fallback ? `
            <div style="margin:22px 0 14px;border-top:1px solid var(--border);padding-top:18px;">
              <div style="font-size:11px;font-weight:700;color:var(--text-hint);text-transform:uppercase;letter-spacing:.06em;margin-bottom:12px;">Break-glass admin sign-in</div>
              <button class="btn btn-ghost login-btn" id="login-btn">Sign in with password</button>
            </div>` : ''}`}
          <div class="login-footer">AIO App Inventory · Authorised users only</div>
        </div>
      </div>`;

    function showError(msg) {
      const el = document.getElementById('login-error');
      if (el) { el.textContent = msg; el.style.display = 'block'; }
    }

    // Always name the underlying code — without it every failure outside the
    // handful we recognise looks identical and is impossible to diagnose.
    function describe(e) {
      const code = e && e.code ? e.code : 'unknown';
      const known = {
        'access_denied':
          'Sign-in was cancelled or refused. If you did not cancel it, ask an administrator to check your access.',
        'state-mismatch':
          'Sign-in did not match this browser tab. Please try again.',
        'invalid_grant':
          'Sign-in took too long or was already used. Please try again.',
        'cancelled':
          'Sign-in was cancelled.',
        'sign-in-off':
          'Sign-in is not switched on for this server yet.',
        'wrong-login':
          'Wrong username or password.',
        'too-many-attempts':
          'Too many failed attempts. Please wait 15 minutes and try again.',
        'server-unreachable':
          'Could not reach the server. Check your connection and try again.',
      };
      const msg = known[code] || 'Sign in failed. Please try again, or contact an administrator if this continues.';
      return `${msg} (${code})`;
    }

    // Surface a redirect that failed after we were bounced back to this page
    const redirectErr = Auth.getRedirectError && Auth.getRedirectError();
    if (redirectErr) showError(describe(redirectErr));

    if (passwordMode) {
      document.getElementById('login-form').addEventListener('submit', async ev => {
        ev.preventDefault();
        const btn = document.getElementById('btn-password-login');
        const password = document.getElementById('login-password');
        btn.textContent = 'Signing in...';
        btn.disabled = true;
        try {
          await Auth.signInWithPassword(document.getElementById('login-username').value, password.value);
          window.location.reload();
        } catch (e) {
          btn.textContent = 'Sign in';
          btn.disabled = false;
          showError(describe(e));
          password.select();
        }
      });
      return;
    }

    document.getElementById('btn-ms-login').addEventListener('click', async () => {
      const btn = document.getElementById('btn-ms-login');
      const label = btn.querySelector('span');
      label.textContent = 'Signing in...';
      btn.disabled = true;
      try {
        await Auth.signInWithMicrosoft();
        // Reload — this re-initialises everything with the authenticated user
        window.location.reload();
      } catch (e) {
        label.textContent = 'Sign in with Microsoft';
        btn.disabled = false;
        showError(describe(e));
      }
    });

    if (!fallback) return;

    // Cognito's own username/password page, for the one break-glass account
    document.getElementById('login-btn').addEventListener('click', async () => {
      const btn = document.getElementById('login-btn');
      btn.textContent = 'Signing in...';
      btn.disabled = true;
      try {
        await Auth.signInBreakGlass();
        window.location.reload();
      } catch (e) {
        btn.textContent = 'Sign in with password';
        btn.disabled = false;
        showError(describe(e));
      }
    });
  }

  // ── Inject user bar into the sidebar foot ─────────────────────────────
  function injectUserBar() {
    const foot = document.getElementById('sidebar-foot');
    if (!foot) return;

    const profile = Auth.getProfile();
    const name    = Auth.getName();
    const role    = profile?.role || 'view';
    const roleLabel = { superadmin: 'Super admin', admin: 'Admin', edit: 'Editor', view: 'View only' }[role] || role;
    const roleColour = { superadmin: 'var(--danger-text)', admin: 'var(--aio-purple)', edit: 'var(--success-text)', view: 'var(--text-hint)' }[role];

    const bar = document.createElement('div');
    bar.className = 'user-bar';
    bar.id = 'user-bar';
    const words = String(name || '').trim().split(/\s+/).filter(Boolean);
    const initials = ((words[0] || '?')[0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
    bar.innerHTML = `
      <div class="user-id">
        <span class="user-avatar" aria-hidden="true">${esc(initials)}</span>
        <span class="user-meta">
          <span class="user-name" title="${esc(name)}">${esc(name)}</span>
          <span class="user-role" style="color:${roleColour}">${roleLabel}</span>
        </span>
      </div>
      <div class="user-actions">
        ${Auth.isAdmin() ? '<button class="btn btn-ghost btn-xs" id="btn-manage-users">Manage users</button>' : ''}
        ${Auth.isAdmin() ? '<button class="btn btn-ghost btn-xs" id="btn-hubspot-map">HubSpot mapping</button>' : ''}
        <button class="btn btn-ghost btn-xs" id="btn-sign-out">Sign out</button>
      </div>`;
    foot.insertBefore(bar, foot.firstChild);

    document.getElementById('btn-sign-out')?.addEventListener('click', () => {
      if (confirm('Sign out?')) Auth.signOut();
    });
    document.getElementById('btn-manage-users')?.addEventListener('click', showUsersPanel);
    document.getElementById('btn-hubspot-map')?.addEventListener('click', showHubspotMapPanel);
  }

  // ── Apply role restrictions ───────────────────────────────────────────
  function applyRoleRestrictions() {
    if (Auth.canEdit()) return; // admin + edit = full access

    // View only — disable all action buttons and form inputs
    const selectors = [
      '#btn-submit-in', '#btn-submit-out', '#btn-submit-transit',
      '#btn-add-product', '#btn-add-transit-product', '#btn-clear-out',
      '.btn-orange', '.btn-danger', '.btn-success',
      '.btn-remove-row', '.used-toggle input'
    ];
    selectors.forEach(sel => {
      document.querySelectorAll(sel).forEach(el => {
        el.disabled = true;
        el.style.opacity = '0.4';
        el.style.pointerEvents = 'none';
        el.title = 'View only access';
      });
    });

    // Add view-only banner
    const banner = document.createElement('div');
    banner.style.cssText = 'background:var(--info-bg);color:var(--info-text);border:1px solid var(--info-border);border-radius:var(--r-md);padding:8px 16px;font-size:12px;font-weight:500;margin:0 1.5rem 1rem;';
    banner.textContent = '👁 View only access — contact an administrator to make changes';
    document.querySelector('.view')?.parentElement?.insertBefore(banner, document.querySelector('.view'));
  }

  // ── Admin: Users panel ────────────────────────────────────────────────
  async function showUsersPanel() {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'users-panel-overlay';
    overlay.innerHTML = `
      <div class="modal-box" style="width:700px;max-height:80vh;overflow-y:auto;">
        <div class="modal-title" style="display:flex;align-items:center;justify-content:space-between;">
          <span>Manage users</span>
          <button class="btn-remove-row" id="close-users-panel">×</button>
        </div>
        <div id="users-list"><div style="color:var(--text-hint);font-size:13px;">Loading...</div></div>
        <hr style="margin:1.25rem 0;border-color:var(--border);" />
        <div style="font-size:11px;font-weight:700;color:var(--aio-purple);text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px;">Pre-assign a role</div>
        <div style="font-size:12px;color:var(--text-hint);margin-bottom:12px;">
          Anyone with an AIO Microsoft account can sign in and lands as View only. Use this to have someone
          arrive as an Editor or Admin instead — enter the email they sign in with and it applies on their first sign-in.
        </div>
        <div id="add-user-error" class="login-error" style="display:none;margin-bottom:10px;"></div>
        <div class="form-grid g2" style="margin-bottom:10px;">
          <div class="form-group">
            <label class="form-label">Full name *</label>
            <input class="fi" id="new-user-name" placeholder="e.g. John Smith" />
          </div>
          <div class="form-group">
            <label class="form-label">Work email *</label>
            <input class="fi" id="new-user-email" type="email" placeholder="john@aioapp.com" />
          </div>
        </div>
        <div class="form-grid g2" style="margin-bottom:16px;">
          <div class="form-group">
            <label class="form-label">Role *</label>
            <select class="fi" id="new-user-role">
              <option value="view">View only</option>
              <option value="edit">Editor</option>
              <option value="admin">Admin</option>
            </select>
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;">
          <button class="btn btn-primary" id="btn-add-user-confirm">Pre-assign role</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);
    overlay.querySelector('#close-users-panel').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

    await refreshUsersList();

    overlay.querySelector('#btn-add-user-confirm').addEventListener('click', async () => {
      const name  = document.getElementById('new-user-name').value.trim();
      const email = document.getElementById('new-user-email').value.trim();
      const role  = document.getElementById('new-user-role').value;
      const errEl = document.getElementById('add-user-error');
      const btn   = document.getElementById('btn-add-user-confirm');

      errEl.style.display = 'none';
      if (!name || !email) { errEl.textContent = 'Name and email are both required.'; errEl.style.display = 'block'; return; }

      btn.textContent = 'Saving...'; btn.disabled = true;

      try {
        // Someone who has already signed in has a profile — change their role there instead
        const existing = (await UserManager.listUsers())
          .find(u => String(u.email || '').toLowerCase() === email.toLowerCase() && !u.deleted);
        if (existing) {
          errEl.textContent = `${existing.name || email} has already signed in — use the role dropdown above instead.`;
          errEl.style.display = 'block';
          btn.textContent = 'Pre-assign role'; btn.disabled = false;
          return;
        }

        UserManager.addPendingUser(email, name, role);
        ['new-user-name','new-user-email'].forEach(id => document.getElementById(id).value = '');
        await refreshUsersList();
        btn.textContent = '\u2713 Role pre-assigned';
        setTimeout(() => { btn.textContent = 'Pre-assign role'; btn.disabled = false; }, 2000);
      } catch(e) {
        errEl.textContent = 'Error: ' + (e.message || 'Could not save');
        errEl.style.display = 'block';
        btn.textContent = 'Pre-assign role'; btn.disabled = false;
      }
    });
  }

  const permCount = u => Object.keys(Auth.PERMS).filter(k => u.perms?.[k] === true).length;

  async function refreshUsersList() {
    const container = document.getElementById('users-list');
    if (!container) return;
    try {
      const allUsers   = await UserManager.listUsers();
      const active     = allUsers.filter(u => !u.deleted);
      const removed    = allUsers.filter(u =>  u.deleted);
      const currentUid = Auth.getUser()?.uid;
      const roleLabel  = { superadmin: 'Super admin', admin: 'Admin', edit: 'Editor', view: 'View only' };
      const roleColour = { superadmin: 'var(--danger-text)', admin: 'var(--aio-purple)', edit: 'var(--success-text)', view: 'var(--text-hint)' };
      // Only a super admin can grant, change or revoke super admin (firestore.rules enforces it too)
      const isSuper    = Auth.isSuperAdmin();
      const roles      = isSuper ? ['view','edit','admin','superadmin'] : ['view','edit','admin'];

      const th = (t) => `<th style="text-align:left;padding:6px 8px;font-size:10px;font-weight:700;color:var(--text-hint);text-transform:uppercase;border-bottom:1px solid var(--border);">${t}</th>`;
      const cols = `<colgroup><col style="width:130px;"><col style="width:220px;"><col style="width:110px;"><col></colgroup>`;

      const activeRows = active.map(u => `<tr>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);font-weight:500;">${esc(u.name || '—')}</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);color:var(--text-muted);font-size:12px;overflow-wrap:anywhere;">${esc(u.email)}</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);">
          ${u.id === currentUid || (u.role === 'superadmin' && !isSuper)
            ? `<span style="font-size:11px;color:${roleColour[u.role]};font-weight:600;">${roleLabel[u.role] || u.role}${u.id === currentUid ? ' (you)' : ''}</span>`
            : `<select class="fi" data-uid="${esc(u.id)}" style="width:100%;padding:4px 6px;font-size:12px;box-sizing:border-box;">
                ${roles.map(r => `<option value="${r}"${u.role===r?' selected':''}>${roleLabel[r]}</option>`).join('')}
              </select>`}
        </td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);text-align:right;">
          <div style="display:flex;gap:6px;justify-content:flex-end;white-space:nowrap;">
            ${isSuper && u.role !== 'superadmin'
              ? `<button class="btn btn-ghost btn-xs" data-perms-toggle="${esc(u.id)}" title="Super admin features this user can use">Permissions${permCount(u) ? ` (${permCount(u)})` : ''}</button>`
              : ''}
            ${u.id !== currentUid && (u.role !== 'superadmin' || isSuper)
              ? `<button class="btn btn-ghost btn-xs" data-delete="${esc(u.id)}" data-name="${esc(u.name||u.email)}" style="color:var(--danger-text);border-color:var(--danger-border);">Remove</button>`
              : ''}
          </div>
        </td>
      </tr>${isSuper && u.role !== 'superadmin' ? `<tr data-perms-row="${esc(u.id)}" style="display:none;">
        <td colspan="4" style="padding:4px 8px 12px;border-bottom:1px solid var(--border);background:var(--bg-2);">
          <div style="font-size:11px;color:var(--text-hint);margin:6px 0 8px;">Tick the super admin features ${esc(u.name || u.email)} can use. Saved as you tick; applies on their next page load.</div>
          ${Object.entries(Auth.PERMS).map(([k, p]) => `<label style="display:flex;gap:8px;align-items:flex-start;font-size:13px;margin-bottom:6px;cursor:pointer;">
            <input type="checkbox" data-perm-uid="${esc(u.id)}" data-perm="${k}" ${u.perms?.[k] === true ? 'checked' : ''} style="margin-top:3px;">
            <span><b style="font-weight:600;">${esc(p.label)}</b><br><span style="font-size:11px;color:var(--text-hint);">${esc(p.hint)}</span></span></label>`).join('')}
        </td></tr>` : ''}`).join('');

      const removedRows = removed.length ? removed.map(u => `<tr style="opacity:.65;">
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);font-weight:500;">${esc(u.name || '—')}</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);color:var(--text-muted);font-size:12px;overflow-wrap:anywhere;">${esc(u.email)}</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);font-size:11px;color:var(--text-hint);">Removed</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);text-align:right;display:flex;gap:6px;justify-content:flex-end;white-space:nowrap;">
          <button class="btn btn-ghost btn-xs" data-reactivate="${esc(u.id)}" data-email="${esc(u.email)}" data-name="${esc(u.name||u.email)}">Reactivate</button>
        </td>
      </tr>`).join('') : '';

      // Pending users — Firebase Auth exists, awaiting first login to create Firestore profile
      const pendingUsersMap = (typeof DB !== 'undefined') ? (DB.getData().pendingUsers || {}) : {};
      const pendingList = Object.entries(pendingUsersMap).map(([email, p]) => ({ email, ...p }));
      const pendingRows = pendingList.map(p => `<tr>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);font-weight:500;">${esc(p.name || '—')}</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);color:var(--text-muted);font-size:12px;overflow-wrap:anywhere;">${esc(p.email)}</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);font-size:11px;color:var(--text-muted);">${roleLabel[p.role] || p.role || 'edit'} · awaiting sign-in</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--border);text-align:right;display:flex;gap:6px;justify-content:flex-end;white-space:nowrap;">
          <button class="btn btn-ghost btn-xs" data-remove-pending="${esc(p.email)}" style="color:var(--danger-text);border-color:var(--danger-border);font-size:11px;">Remove</button>
        </td>
      </tr>`).join('');

      container.innerHTML = `
        <table style="width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed;">
          ${cols}
          <thead><tr>${th('Name')}${th('Email')}${th('Role')}<th style="border-bottom:1px solid var(--border);"></th></tr></thead>
          <tbody>${activeRows}</tbody>
        </table>
        ${pendingList.length ? `
          <div style="margin-top:14px;margin-bottom:6px;font-size:10px;font-weight:700;color:var(--aio-orange-dark, #AC1B02);text-transform:uppercase;letter-spacing:.06em;">Pending — awaiting first sign-in</div>
          <table style="width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed;">
            ${cols}
            <tbody>${pendingRows}</tbody>
          </table>` : ''}
        ${removed.length ? `
          <div style="margin-top:14px;margin-bottom:6px;font-size:10px;font-weight:700;color:var(--text-hint);text-transform:uppercase;letter-spacing:.06em;">Removed users</div>
          <table style="width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed;">
            ${cols}
            <tbody>${removedRows}</tbody>
          </table>` : ''}`;

      // Wire role change dropdowns
      container.querySelectorAll('select[data-uid]').forEach(sel => {
        sel.addEventListener('change', async () => {
          await UserManager.updateUserRole(sel.dataset.uid, sel.value);
        });
      });

      // Wire permission ticks (super admin only; firestore.rules enforces it too)
      container.querySelectorAll('button[data-perms-toggle]').forEach(btn => {
        btn.addEventListener('click', () => {
          const row = container.querySelector(`tr[data-perms-row="${CSS.escape(btn.dataset.permsToggle)}"]`);
          row.style.display = row.style.display === 'none' ? '' : 'none';
        });
      });
      container.querySelectorAll('input[data-perm-uid]').forEach(box => {
        box.addEventListener('change', async () => {
          const uid = box.dataset.permUid;
          const perms = {};
          container.querySelectorAll(`input[data-perm-uid="${CSS.escape(uid)}"]`).forEach(b => { if (b.checked) perms[b.dataset.perm] = true; });
          try {
            await UserManager.updateUserPerms(uid, perms);
            const btn = container.querySelector(`button[data-perms-toggle="${CSS.escape(uid)}"]`);
            const n = Object.keys(perms).length;
            btn.textContent = 'Permissions' + (n ? ` (${n})` : '');
          } catch(e) {
            box.checked = !box.checked;
            alert('Could not save permissions: ' + (e.message || 'Unknown'));
          }
        });
      });

      // Wire remove buttons
      container.querySelectorAll('button[data-delete]').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!confirm(`Remove ${btn.dataset.name}?\n\nThey lose access the next time they sign in. You can reactivate them later from the Removed users section.`)) return;
          btn.textContent = 'Removing...'; btn.disabled = true;
          await UserManager.deleteUser(btn.dataset.delete);
          await refreshUsersList();
        });
      });

      // Wire reactivate buttons
      container.querySelectorAll('button[data-reactivate]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const allowed = Auth.isSuperAdmin() ? ['superadmin','admin','edit','view'] : ['admin','edit','view'];
          const role = prompt(`Reactivate ${btn.dataset.name} (${btn.dataset.email})\nEnter their role: ${allowed.join(' / ')}`, 'edit');
          if (!role || !allowed.includes(role)) return;
          if (!confirm(`Reactivate ${btn.dataset.name} as ${role}?\n\nThey get access back the next time they sign in with Microsoft.`)) return;
          btn.textContent = 'Reactivating...'; btn.disabled = true;
          try {
            await UserManager.reactivateUser(btn.dataset.reactivate, btn.dataset.name, role);
            await refreshUsersList();
          } catch(e) {
            alert('Error reactivating: ' + (e.message || 'Unknown'));
            btn.textContent = 'Reactivate'; btn.disabled = false;
          }
        });
      });

      // Wire remove-pending buttons
      container.querySelectorAll('button[data-remove-pending]').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!confirm(`Remove pending profile for ${btn.dataset.removePending}?`)) return;
          if (typeof DB !== 'undefined') DB.removePendingUser(btn.dataset.removePending);
          await refreshUsersList();
        });
      });

    } catch(e) {
      container.innerHTML = `<div style="color:var(--danger-text);font-size:13px;">Error loading users: ${e.message}</div>`;
    }
  }

  // ── Admin: HubSpot Company mapping panel ───────────────────────────────
  function showHubspotMapPanel() {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'hubspot-map-overlay';

    const customers = Inventory.getCustomers();
    const unitsByCustomer = Object.fromEntries(Inventory.getDeployedByCustomer().map(b => [b.customer, b.units]));
    const map = DB.getHubspotCompanyMap();

    // Recomputed after the picker closes, so marking "Not a customer" shows up
    // on the row instead of looking like the button did nothing.
    const metaText = c => `(${unitsByCustomer[c] || 0} deployed)${DB.isHubspotIgnored(c) ? ' · not a customer' : ''}`;

    const rows = customers.map(c => `
      <div class="form-grid g2" style="margin-bottom:8px;align-items:center;">
        <div style="font-size:13px;">${esc(c)} <span class="hubspot-meta" data-customer="${esc(c)}" style="color:var(--text-hint);font-size:11px;">${metaText(c)}</span></div>
        <div style="display:flex;gap:6px;align-items:center;">
          <input class="fi hubspot-id-input" data-customer="${esc(c)}" placeholder="HubSpot Company ID" value="${esc(map[c] || '')}" />
          <button class="btn btn-ghost btn-xs hubspot-find-btn" data-customer="${esc(c)}" title="Search HubSpot">Find</button>
        </div>
      </div>`).join('');

    overlay.innerHTML = `
      <div class="modal-box" style="width:700px;max-height:80vh;overflow-y:auto;">
        <div class="modal-title" style="display:flex;align-items:center;justify-content:space-between;">
          <span>HubSpot Company mapping</span>
          <button class="btn-remove-row" id="close-hubspot-map">×</button>
        </div>
        <div style="font-size:12px;color:var(--text-hint);margin-bottom:14px;">
          Link each customer name to its HubSpot Company ID (find this in the company's HubSpot URL). Only mapped customers are included in the nightly sync.
        </div>
        ${customers.length ? `<div id="hubspot-map-rows">${rows}</div>` : `<div style="color:var(--text-hint);font-size:13px;">No customers found yet.</div>`}
        <div style="display:flex;justify-content:flex-end;margin-top:12px;">
          <button class="btn btn-primary" id="btn-save-hubspot-map">Save mapping</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);
    overlay.querySelector('#close-hubspot-map').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

    overlay.querySelectorAll('.hubspot-find-btn').forEach(btn => btn.addEventListener('click', () => {
      const c = btn.dataset.customer;
      HubspotPicker.open({ customer: c, onDone: () => {
        const sel = `[data-customer="${CSS.escape(c)}"]`;
        const inp = overlay.querySelector(`.hubspot-id-input${sel}`);
        if (inp) inp.value = DB.getHubspotCompanyId(c) || '';
        const meta = overlay.querySelector(`.hubspot-meta${sel}`);
        if (meta) meta.textContent = metaText(c);
      }});
    }));

    overlay.querySelector('#btn-save-hubspot-map')?.addEventListener('click', () => {
      overlay.querySelectorAll('.hubspot-id-input').forEach(inp => {
        DB.setHubspotCompanyId(inp.dataset.customer, inp.value);
      });
      overlay.remove();
    });
  }

  function esc(s) { return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

  return { showLoginScreen, injectUserBar, applyRoleRestrictions };
})();
