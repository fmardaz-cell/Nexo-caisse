import { readState, updateState, usersOf, findUser, readToken, viewFor, merge3, SYNC_KEYS, USERS_KEY, body, send } from './_lib.js';

export default async function handler(req, res) {
  const tok = readToken(req);
  if (!tok) return send(res, 401, { error: 'session' });
  try {
    if (req.method === 'GET') {
      const { state } = await readState();
      const u = findUser(usersOf(state), tok.n);
      if (!u || u.enabled === false) return send(res, 401, { error: 'session' });
      if (String(req.query.rev || '') === String(state.rev || 0)) return send(res, 200, { rev: state.rev || 0, same: true });
      return send(res, 200, viewFor(state, u));
    }
    if (req.method === 'POST') {
      const { key, base, value } = body(req);
      if (!SYNC_KEYS.includes(key) || typeof value !== 'string') return send(res, 400, { error: 'clé' });
      let user, forbidden = false;
      const state = await updateState(s => {
        user = findUser(usersOf(s), tok.n);
        if (!user || user.enabled === false) { forbidden = 'session'; return false; }
        if (key === USERS_KEY && user.role !== 'Admin') { forbidden = 'droits'; return false; }
        s.keys[key] = merge3(base, value, s.keys[key]);
      });
      if (forbidden) return send(res, forbidden === 'session' ? 401 : 403, { error: forbidden });
      const view = viewFor(state, user);
      return send(res, 200, { rev: view.rev, value: view.keys[key] });
    }
    return send(res, 405, { error: 'method' });
  } catch (e) {
    return send(res, 500, { error: 'Serveur indisponible' });
  }
}
