import { readState, usersOf, findUser, checkPassword, makeToken, viewFor, body, send } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  const { name, password } = body(req);
  try {
    const { state } = await readState();
    if (!state.rev) return send(res, 409, { empty: true });
    const u = findUser(usersOf(state), name);
    if (!u || !checkPassword(u, password)) return send(res, 401, { error: 'Identifiant ou mot de passe incorrect.' });
    if (u.enabled === false) return send(res, 403, { error: 'Compte désactivé.' });
    return send(res, 200, { token: makeToken(u.name), user: u.name, ...viewFor(state, u) });
  } catch (e) {
    return send(res, 500, { error: 'Serveur indisponible' });
  }
}
