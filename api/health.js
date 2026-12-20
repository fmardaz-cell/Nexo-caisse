// Vérification : le serveur et le stockage répondent (aucune donnée renvoyée)
import { readState, send } from './_lib.js';
export default async function handler(req, res) {
  try {
    const { state } = await readState();
    return send(res, 200, { ok: true, initialized: !!state.rev, secret: !!process.env.NEXO_SECRET });
  } catch (e) {
    return send(res, 500, { ok: false, error: String(e && e.message || e).slice(0, 200) });
  }
}
