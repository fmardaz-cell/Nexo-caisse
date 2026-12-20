// Première mise en ligne : seulement quand la base partagée est encore vide,
// et seulement par un administrateur des données envoyées.
import { readState, writeState, usersOf, findUser, checkPassword, makeToken, viewFor, SYNC_KEYS, body, send } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  const { name, password, keys } = body(req);
  try {
    const { state, etag } = await readState();
    if (state.rev) return send(res, 409, { error: 'Base déjà initialisée' });
    const clean = {};
    for (const k of SYNC_KEYS) if (keys && typeof keys[k] === 'string') clean[k] = keys[k];
    const next = { rev: 1, keys: clean };
    const u = findUser(usersOf(next), name);
    if (!u || u.role !== 'Admin' || u.enabled === false || !checkPassword(u, password)) return send(res, 401, { error: 'Identifiant ou mot de passe incorrect.' });
    await writeState(next, etag);
    return send(res, 200, { token: makeToken(u.name), user: u.name, ...viewFor(next, u) });
  } catch (e) {
    return send(res, 500, { error: 'Serveur indisponible' });
  }
}
