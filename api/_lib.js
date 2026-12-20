// Nexo Cash — stockage partagé (Vercel Blob privé) + authentification
import { get, put } from '@vercel/blob';
import crypto from 'node:crypto';

export const SYNC_KEYS = [
  'rah-demo-v05', 'rah-weekly-v09', 'rah-agents-v12', 'nexo-cash-users-v15',
  'nexo-cash-audit-v14', 'nexo-cash-trash-v14', 'nexo-cash-audit-deletions-v14'
];
export const USERS_KEY = 'nexo-cash-users-v15';
const PATH = 'nexo/state.json';
const SECRET = process.env.NEXO_SECRET || '';

export async function readState() {
  const r = await get(PATH, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return { state: { rev: 0, keys: {} }, etag: null };
  const text = await new Response(r.stream).text();
  let state; try { state = JSON.parse(text); } catch { state = { rev: 0, keys: {} }; }
  if (!state.keys) state.keys = {};
  return { state, etag: r.blob.etag };
}

export async function writeState(state, etag) {
  const opts = { access: 'private', allowOverwrite: true, contentType: 'application/json', addRandomSuffix: false, cacheControlMaxAge: 60 };
  if (etag) opts.ifMatch = etag;
  await put(PATH, JSON.stringify(state), opts);
}

// Lecture-modification-écriture avec reprise si quelqu'un a écrit en même temps
export async function updateState(fn) {
  for (let i = 0; i < 6; i++) {
    const { state, etag } = await readState();
    const out = fn(state);
    if (out === false) return state;
    state.rev = (state.rev || 0) + 1;
    try { await writeState(state, etag); return state; }
    catch (e) {
      if (!/precondition|412|etag/i.test(String(e && (e.name + e.message)))) throw e;
      await new Promise(r => setTimeout(r, 80 + Math.random() * 200));
    }
  }
  throw new Error('conflict');
}

export function usersOf(state) {
  let users = [];
  try { users = JSON.parse(state.keys[USERS_KEY] || '[]') || []; } catch { users = []; }
  if (!users.some(u => u.role === 'Admin')) users.unshift({ name: 'RAH', password: '1234567890', role: 'Admin', enabled: true, tabs: [], rights: [] });
  return users;
}

export function findUser(users, name) {
  const n = String(name || '').trim().toLowerCase();
  return users.find(u => String(u.name).toLowerCase() === n);
}

export function checkPassword(u, p) {
  if (u.hash) {
    const h = crypto.pbkdf2Sync(String(p), String(u.salt), 210000, 32, 'sha256').toString('hex');
    return safeEq(h, u.hash);
  }
  return typeof u.password === 'string' && safeEq(String(p), u.password);
}

function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function b64(s) { return Buffer.from(s).toString('base64url'); }
function sign(s) { return crypto.createHmac('sha256', SECRET).update(s).digest('base64url'); }

export function makeToken(name) {
  if (!SECRET) throw new Error('NEXO_SECRET manquant');
  const body = b64(JSON.stringify({ n: name, exp: Date.now() + 30 * 864e5 }));
  return body + '.' + sign(body);
}

export function readToken(req) {
  const h = req.headers['authorization'] || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  const [body, sig] = t.split('.');
  if (!SECRET || !body || !sig || !safeEq(sign(body), sig)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

// Ce que chaque utilisateur reçoit : les non-admins ne voient pas les mots de passe
export function viewFor(state, user) {
  const keys = { ...state.keys };
  if (user.role !== 'Admin' && keys[USERS_KEY]) {
    try {
      keys[USERS_KEY] = JSON.stringify(JSON.parse(keys[USERS_KEY]).map(({ password, hash, salt, ...rest }) => rest));
    } catch {}
  }
  return { rev: state.rev || 0, keys };
}

// Fusion à trois voies pour que deux personnes qui saisissent en même temps ne s'écrasent pas
function idOf(x) {
  if (x && typeof x === 'object') {
    if (x.id !== undefined && x.id !== null) return 'id:' + x.id;
    if (typeof x.name === 'string' && x.role !== undefined) return 'user:' + x.name.toLowerCase();
  }
  return 'json:' + JSON.stringify(x);
}

export function merge3(baseStr, mineStr, currentStr) {
  if (currentStr === undefined || currentStr === null || currentStr === baseStr) return mineStr;
  let base, mine, cur;
  try { base = JSON.parse(baseStr ?? 'null'); mine = JSON.parse(mineStr); cur = JSON.parse(currentStr); } catch { return mineStr; }
  if (!Array.isArray(mine) || !Array.isArray(cur)) return mineStr; // objets simples : la dernière modification gagne
  if (!Array.isArray(base)) base = [];
  const bMap = new Map(base.map(x => [idOf(x), JSON.stringify(x)]));
  const mMap = new Map(mine.map(x => [idOf(x), x]));
  const removed = new Set([...bMap.keys()].filter(k => !mMap.has(k)));
  const changed = new Map();
  const addedFront = [], addedBack = [];
  let seenBase = false;
  for (const x of mine) {
    const k = idOf(x);
    if (bMap.has(k)) { seenBase = true; if (bMap.get(k) !== JSON.stringify(x)) changed.set(k, x); }
    else (seenBase ? addedBack : addedFront).push(x);
  }
  const curIds = new Set(cur.map(idOf));
  const out = cur.filter(x => !removed.has(idOf(x))).map(x => changed.has(idOf(x)) ? changed.get(idOf(x)) : x);
  const notIn = a => a.filter(x => !curIds.has(idOf(x)));
  return JSON.stringify([...notIn(addedFront), ...out, ...notIn(addedBack)]);
}

export function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch { return {}; }
}

export function send(res, code, obj) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(code).json(obj);
}
