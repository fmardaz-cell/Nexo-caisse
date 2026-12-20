// Nexo Cash — synchronisation : les données sont partagées entre tous les appareils.
(function () {
  const KEYS = ['rah-demo-v05', 'rah-weekly-v09', 'rah-agents-v12', 'nexo-cash-users-v15',
    'nexo-cash-audit-v14', 'nexo-cash-trash-v14', 'nexo-cash-audit-deletions-v14'];
  const T = 'nexo-sync-token', U = 'nexo-sync-user', R = 'nexo-sync-rev', B = 'nexo-sync-base', P = 'nexo-sync-pending';
  const proto = Storage.prototype, rawSet = proto.setItem, rawGet = proto.getItem, rawDel = proto.removeItem;
  const ls = window.localStorage;
  const sget = k => rawGet.call(ls, k), sset = (k, v) => rawSet.call(ls, k, v), sdel = k => rawDel.call(ls, k);
  const json = (k, d) => { try { return JSON.parse(sget(k)) ?? d; } catch { return d; } };
  let base = json(B, {}), pending = json(P, {}), timer = null, busy = false, needReload = false;

  // ---- petit indicateur d'état ----
  const pill = document.createElement('div'); pill.id = 'nexo-sync-status';
  pill.style.cssText = 'position:fixed;left:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;font:12px system-ui;padding:6px 10px;border-radius:20px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.2);color:#333;display:none';
  function status(txt, color) { pill.innerHTML = '<span style="color:' + color + '">●</span> ' + txt; pill.style.display = sget(T) ? 'block' : 'none'; }
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(pill));

  function api(path, opts = {}) {
    const h = { 'Content-Type': 'application/json' };
    const t = sget(T); if (t) h.Authorization = 'Bearer ' + t;
    return fetch(path, { ...opts, headers: h, cache: 'no-store' });
  }
  function applyView(v) {
    for (const k of KEYS) {
      if (typeof v.keys[k] === 'string') { sset(k, v.keys[k]); base[k] = v.keys[k]; }
      else { sdel(k); delete base[k]; }
    }
    sset(B, JSON.stringify(base)); sset(R, String(v.rev || 0));
  }
  function endSession() { sdel(T); sdel(U); sdel(P); sdel(B); sdel(R); pending = {}; base = {}; }

  // ---- chaque enregistrement de l'application part aussi vers le serveur ----
  proto.setItem = function (k, v) {
    rawSet.call(this, k, v);
    if (this === ls && KEYS.includes(k) && sget(T)) {
      if (!pending[k]) pending[k] = { base: base[k] };
      pending[k].value = String(v);
      sset(P, JSON.stringify(pending));
      clearTimeout(timer); timer = setTimeout(flush, 400);
      status('Enregistrement…', '#c90');
    }
  };

  async function flush() {
    if (busy) return; busy = true;
    try {
      for (const k of Object.keys(pending)) {
        const p = pending[k];
        const r = await api('/api/state', { method: 'POST', body: JSON.stringify({ key: k, base: p.base, value: p.value }) });
        if (r.status === 401) { endSession(); location.reload(); return; }
        if (r.status === 403 || r.status === 400) { delete pending[k]; sset(P, JSON.stringify(pending)); needReload = true; continue; }
        if (!r.ok) throw new Error(r.status);
        const out = await r.json();
        if (pending[k] === p) delete pending[k];
        // la mémoire de la page correspond à ce qu'on a envoyé ; la version fusionnée arrive au prochain rechargement
        base[k] = p.value;
        if (out.value !== p.value && !pending[k]) { sset(k, out.value); needReload = true; }
        sset(B, JSON.stringify(base)); sset(P, JSON.stringify(pending));
      }
      status('Enregistré', '#2a2');
    } catch (e) {
      status('Hors ligne — sera envoyé plus tard', '#c50');
      clearTimeout(timer); timer = setTimeout(flush, 15000);
    } finally { busy = false; }
    if (Object.keys(pending).length) { clearTimeout(timer); timer = setTimeout(flush, 400); }
    else if (needReload) softReload();
  }

  // ---- recharger quand quelqu'un d'autre a modifié quelque chose ----
  function idle() { const a = document.activeElement; return !a || !/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName); }
  function softReload() {
    if (!idle() || Object.keys(pending).length) { needReload = true; return; }
    try { sessionStorage.setItem('nexo-sync-tab', String(typeof tab !== 'undefined' ? tab : 0)); } catch {}
    location.reload();
  }
  async function poll() {
    if (!sget(T) || document.hidden || Object.keys(pending).length || busy) return;
    try {
      const r = await api('/api/state?rev=' + encodeURIComponent(sget(R) || '0'));
      if (r.status === 401) { endSession(); location.reload(); return; }
      if (!r.ok) throw 0;
      const v = await r.json();
      status('En ligne', '#2a2');
      if (!v.same && !Object.keys(pending).length) { applyView(v); softReload(); }
      else if (needReload) softReload();
    } catch { status('Hors ligne', '#c50'); }
  }
  setInterval(poll, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { poll(); if (Object.keys(pending).length) flush(); } });
  addEventListener('online', () => { flush(); poll(); });
  document.addEventListener('focusout', () => setTimeout(() => { if (needReload) softReload(); }, 300));

  // ---- connexion : toujours vérifiée par le serveur ----
  document.addEventListener('submit', async e => {
    if (!e.target || e.target.id !== 'auth') return;
    e.preventDefault(); e.stopImmediatePropagation();
    const name = document.getElementById('username').value.trim(), password = document.getElementById('password').value;
    const err = document.getElementById('error'), btn = e.target.querySelector('button');
    const say = t => { if (err) err.textContent = t; };
    say('Connexion…'); if (btn) btn.disabled = true;
    try {
      let r = await api('/api/login', { method: 'POST', body: JSON.stringify({ name, password }) });
      if (r.status === 409) {
        // Base partagée encore vide : le premier administrateur y envoie les données de cet appareil
        const keys = {}; for (const k of KEYS) { const v = sget(k); if (v !== null) keys[k] = v; }
        r = await api('/api/seed', { method: 'POST', body: JSON.stringify({ name, password, keys }) });
        if (r.status === 401) { say('Identifiant ou mot de passe incorrect.'); return; }
      }
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { say(out.error || 'Identifiant ou mot de passe incorrect.'); return; }
      endSession(); sset(T, out.token); sset(U, out.user); applyView(out);
      try { sessionStorage.setItem('nexo-sync-login', '1'); } catch {}
      location.reload();
    } catch { say('Connexion internet nécessaire pour se connecter.'); }
    finally { if (btn) btn.disabled = false; }
  }, true);

  document.addEventListener('click', e => {
    if (e.target && e.target.closest && e.target.closest('#logout')) setTimeout(async () => { clearTimeout(timer); try { await flush(); } catch {} endSession(); for (const k of KEYS) sdel(k); pill.style.display = 'none'; }, 0);
  }, true);

  // ---- démarrage : charger les données à jour, puis lancer l'application ----
  function runApp() {
    const src = document.getElementById('nexo-app');
    const s = document.createElement('script'); s.textContent = src.textContent; document.body.appendChild(s);
    const who = sget(U);
    if (sget(T) && who) {
      try {
        const u = users.find(x => String(x.name).toLowerCase() === who.toLowerCase());
        if (u && u.enabled !== false) {
          current = u;
          let first = false; try { first = sessionStorage.getItem('nexo-sync-login') === '1'; sessionStorage.removeItem('nexo-sync-login'); } catch {}
          if (first) audit('Connexion');
          let t = 0; try { t = Number(sessionStorage.getItem('nexo-sync-tab') || 0); sessionStorage.removeItem('nexo-sync-tab'); } catch {}
          tab = allowed(t) ? t : 0; render();
          document.getElementById('login').hidden = true; document.getElementById('app').hidden = false;
          status(Object.keys(pending).length ? 'Envoi en attente' : 'En ligne', Object.keys(pending).length ? '#c90' : '#2a2');
          if (Object.keys(pending).length) flush();
        } else { endSession(); }
      } catch (e) { console.error(e); }
    }
  }
  async function start() {
    if (sget(T) && !Object.keys(pending).length) {
      try {
        const r = await Promise.race([api('/api/state'), new Promise((_, no) => setTimeout(no, 8000))]);
        if (r.status === 401) endSession();
        else if (r.ok) applyView(await r.json());
      } catch {}
    }
    runApp();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
