/**
 * env.js — where the backend is. Loads first.
 *
 * On AWS the same server serves this page, the data API (/api) and what used to be
 * the Firebase Cloud Functions (/fn), so everything is same-origin. Which
 * environment this is (production, preview, local) comes from the server's
 * /api/config, read by Auth.init(); anything but production shows a banner.
 */
const ENV = (() => {
  const functionsBase = location.origin + '/fn';

  let _config = null;
  async function config() {
    if (!_config) {
      const res = await fetch('/api/config');
      if (!res.ok) throw new Error('Could not reach the server (' + res.status + ')');
      _config = await res.json();
      if (_config.appEnv !== 'production') _banner(_config.appEnv);
    }
    return _config;
  }

  function _banner(appEnv) {
    const text = appEnv === 'local'
      ? 'LOCAL — development database on this computer'
      : appEnv === 'stage'
      ? 'STAGE — a copy of the data; changes here do not affect the real inventory'
      : 'AWS PREVIEW — a copy of the data; changes here do not affect the real inventory';
    const show = () => {
      const b = document.createElement('div');
      b.id = 'env-banner';
      b.textContent = text;
      b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#f59e0b;color:#111;' +
        'font:600 12px/22px system-ui,sans-serif;text-align:center;pointer-events:none;';
      document.body.appendChild(b);
      document.body.style.paddingTop = '22px';
      if (!document.title.startsWith('[')) document.title = '[' + appEnv.toUpperCase() + '] ' + document.title;
    };
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
  }

  return { functionsBase, config };
})();
