// server.js -- the hosted Warehouse Simulator: serves the web app and, for
// signed-in users, keeps their models in the cloud. Zero dependencies.
//
//   node server.js                 -> http://localhost:8000
//
// Settings (environment variables, all optional):
//   PORT=8000                      port to listen on
//   HOST=0.0.0.0                   interface to listen on (default: all)
//   DATA_DIR=./data                where accounts and saved models are kept
//   ALLOW_REGISTRATION=1           0 = only existing accounts can sign in
//   COOKIE_SECURE=1                mark the sign-in cookie Secure (set this when served over HTTPS)
//
// Storage is plain JSON files under DATA_DIR (one file for accounts, one for
// sessions, one per user for models). Back up that folder to back up all
// cloud data. Passwords are stored only as salted scrypt hashes.

import { createServer } from 'http';
import { readFile } from 'fs/promises';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8000;
const HOST = process.env.HOST || undefined;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const ALLOW_REGISTRATION = process.env.ALLOW_REGISTRATION !== '0';
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';

const SESSION_DAYS = 30;
const MAX_BODY_BYTES = 5 * 1024 * 1024;   // one request (a model) at most 5 MB
const MAX_MODELS_PER_USER = 500;
const COOKIE = 'wsim_session';

// ---------------------------------------------------------------------------
// Static files: only the app's own files, never data, tests or tools.
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.md': 'text/plain; charset=utf-8',
};
const BLOCKED_TOP = new Set(['data', 'tests', 'tools', 'node_modules']);
const BLOCKED_FILES = new Set(['server.js', 'package.json', 'package-lock.json']);

function staticPath(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p === '/') p = '/index.html';
  if (p.includes('\0')) return null;
  const parts = p.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((s) => s.startsWith('.'))) return null;
  if (BLOCKED_TOP.has(parts[0]) || (parts.length === 1 && BLOCKED_FILES.has(parts[0]))) return null;
  const full = path.resolve(__dirname, ...parts);
  if (!full.startsWith(__dirname + path.sep)) return null;
  if (full.startsWith(DATA_DIR + path.sep) || full === DATA_DIR) return null;
  if (!MIME[path.extname(full).toLowerCase()]) return null;
  return full;
}

// ---------------------------------------------------------------------------
// Tiny JSON-file store with atomic writes
// ---------------------------------------------------------------------------
fs.mkdirSync(path.join(DATA_DIR, 'models'), { recursive: true });
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}

let users = readJson(USERS_FILE, { users: [] });
let sessions = readJson(SESSIONS_FILE, { sessions: {} });
const saveUsers = () => writeJson(USERS_FILE, users);
const saveSessions = () => writeJson(SESSIONS_FILE, sessions);

const userModelsFile = (userId) => path.join(DATA_DIR, 'models', `${userId}.json`);
const loadUserModels = (userId) => readJson(userModelsFile(userId), { items: [] });
const saveUserModels = (userId, data) => writeJson(userModelsFile(userId), data);

// ---------------------------------------------------------------------------
// Passwords and sessions
// ---------------------------------------------------------------------------
const scrypt = (password, salt) => new Promise((resolve, reject) =>
  crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))));

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return { salt: salt.toString('base64'), hash: key.toString('base64') };
}
async function verifyPassword(password, rec) {
  const key = await scrypt(password, Buffer.from(rec.salt, 'base64'));
  const want = Buffer.from(rec.hash, 'base64');
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}
const tokenHash = (t) => crypto.createHash('sha256').update(t).digest('hex');

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  sessions.sessions[tokenHash(token)] = { userId, expires: Date.now() + SESSION_DAYS * 864e5 };
  // drop expired sessions while we're here
  for (const [k, s] of Object.entries(sessions.sessions)) if (s.expires < Date.now()) delete sessions.sessions[k];
  saveSessions();
  return token;
}
function sessionCookie(token, maxAgeSec) {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${COOKIE_SECURE ? '; Secure' : ''}`;
}
function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
function currentUser(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const s = sessions.sessions[tokenHash(token)];
  if (!s || s.expires < Date.now()) return null;
  return users.users.find((u) => u.id === s.userId) || null;
}

// Slow down password guessing: after 10 failures for a username or address,
// refuse sign-in attempts for 15 minutes.
const failures = new Map();
const LOCK_AFTER = 10, LOCK_MS = 15 * 60 * 1000;
function isLocked(key) {
  const f = failures.get(key);
  return f && f.count >= LOCK_AFTER && Date.now() - f.last < LOCK_MS;
}
function noteFailure(key) {
  const f = failures.get(key);
  if (!f || Date.now() - f.last > LOCK_MS) failures.set(key, { count: 1, last: Date.now() });
  else { f.count++; f.last = Date.now(); }
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' };

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, { ...SECURITY_HEADERS, ...(isJson ? { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } : {}), ...headers });
  res.end(isJson ? JSON.stringify(body) : body);
}
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { reject(new HttpError(413, 'That is too large to save (limit 5 MB).')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (size === 0) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Request body is not valid JSON.')); }
    });
    req.on('error', reject);
  });
}

// Changes must come from this app's own pages: a JSON body plus a custom
// header, which a page on another site cannot send without CORS permission.
function requireSameOriginWrite(req) {
  const ct = (req.headers['content-type'] || '').split(';')[0].trim();
  if (ct !== 'application/json' || req.headers['x-requested-with'] !== 'warehouse-sim') {
    throw new HttpError(403, 'Requests that change data must come from the simulator page.');
  }
}

const USERNAME_RE = /^[A-Za-z0-9._@-]{3,64}$/;
const cleanName = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : fallback);
const cleanNotes = (v) => (typeof v === 'string' ? v.slice(0, 2000) : '');
function checkModel(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || !Array.isArray(m.elements)) throw new HttpError(400, 'That does not look like a simulator model (no "elements" list).');
}
const listEntry = (it) => ({ id: it.id, name: it.name, notes: it.notes, elementCount: it.model.elements.length, hasSummary: !!it.summary, createdAt: it.createdAt, updatedAt: it.updatedAt });

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
async function handleApi(req, res, url) {
  const method = req.method;
  const route = url.pathname.replace(/\/+$/, '');
  if (method !== 'GET' && method !== 'HEAD') requireSameOriginWrite(req);

  if (route === '/api/health' && method === 'GET') return send(res, 200, { ok: true, cloud: true, registration: ALLOW_REGISTRATION });

  if (route === '/api/auth/register' && method === 'POST') {
    if (!ALLOW_REGISTRATION) throw new HttpError(403, 'New accounts are switched off on this server. Ask your administrator for an account.');
    const { username, password } = await readBody(req);
    if (typeof username !== 'string' || !USERNAME_RE.test(username)) throw new HttpError(400, 'Username: 3-64 characters, letters, digits and . _ @ - only.');
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new HttpError(400, 'Password: at least 8 characters.');
    if (users.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) throw new HttpError(409, 'That username is already taken.');
    const user = { id: crypto.randomUUID(), username, ...(await hashPassword(password)), createdAt: new Date().toISOString() };
    users.users.push(user); saveUsers();
    const token = createSession(user.id);
    return send(res, 201, { username: user.username }, { 'Set-Cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }

  if (route === '/api/auth/login' && method === 'POST') {
    const { username, password } = await readBody(req);
    const ip = req.socket.remoteAddress || '';
    const keyU = `u:${String(username).toLowerCase()}`, keyIp = `ip:${ip}`;
    if (isLocked(keyU) || isLocked(keyIp)) throw new HttpError(429, 'Too many failed sign-in attempts. Try again in 15 minutes.');
    const user = typeof username === 'string' ? users.users.find((u) => u.username.toLowerCase() === username.toLowerCase()) : null;
    const ok = user && typeof password === 'string' && (await verifyPassword(password, user));
    if (!ok) { noteFailure(keyU); noteFailure(keyIp); throw new HttpError(401, 'Wrong username or password.'); }
    failures.delete(keyU);
    const token = createSession(user.id);
    return send(res, 200, { username: user.username }, { 'Set-Cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }

  if (route === '/api/auth/logout' && method === 'POST') {
    const token = readCookie(req, COOKIE);
    if (token && sessions.sessions[tokenHash(token)]) { delete sessions.sessions[tokenHash(token)]; saveSessions(); }
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
  }

  const user = currentUser(req);
  if (route === '/api/auth/me' && method === 'GET') return send(res, 200, user ? { username: user.username } : { username: null });
  if (!route.startsWith('/api/models')) throw new HttpError(404, 'Unknown API address.');
  if (!user) throw new HttpError(401, 'Please sign in first.');

  const store = loadUserModels(user.id);
  const idMatch = route.match(/^\/api\/models\/([A-Za-z0-9-]{1,64})$/);

  if (route === '/api/models' && method === 'GET') {
    const items = [...store.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(listEntry);
    return send(res, 200, { items });
  }
  if (route === '/api/models' && method === 'POST') {
    if (store.items.length >= MAX_MODELS_PER_USER) throw new HttpError(409, `You have ${MAX_MODELS_PER_USER} saved models, the most allowed. Delete some first.`);
    const body = await readBody(req);
    checkModel(body.model);
    const now = new Date().toISOString();
    const item = { id: crypto.randomUUID(), name: cleanName(body.name, 'Untitled model'), notes: cleanNotes(body.notes), model: body.model, summary: body.summary || null, createdAt: now, updatedAt: now };
    store.items.push(item); saveUserModels(user.id, store);
    return send(res, 201, item);
  }
  if (idMatch) {
    const item = store.items.find((it) => it.id === idMatch[1]);
    if (!item) throw new HttpError(404, 'That saved model was not found (it may have been deleted).');
    if (method === 'GET') return send(res, 200, item);
    if (method === 'PUT') {
      const body = await readBody(req);
      if (body.model !== undefined) { checkModel(body.model); item.model = body.model; }
      if (body.name !== undefined) item.name = cleanName(body.name, item.name);
      if (body.notes !== undefined) item.notes = cleanNotes(body.notes);
      if (body.summary !== undefined) item.summary = body.summary || null;
      item.updatedAt = new Date().toISOString();
      saveUserModels(user.id, store);
      return send(res, 200, item);
    }
    if (method === 'DELETE') {
      store.items = store.items.filter((it) => it !== item); saveUserModels(user.id, store);
      return send(res, 200, { ok: true });
    }
  }
  throw new HttpError(405, 'That action is not supported here.');
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const server = createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, 'Bad request'); }
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { 'Content-Type': 'text/plain' });
    const file = staticPath(url.pathname);
    if (!file) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    const data = await readFile(file);
    return send(res, 200, data, { 'Content-Type': MIME[path.extname(file).toLowerCase()], 'Cache-Control': 'no-cache' });
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    if (err && err.code === 'ENOENT') return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    if (err && err.code === 'EISDIR') return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    console.error(err);
    return send(res, 500, url.pathname.startsWith('/api/') ? { error: 'Something went wrong on the server.' } : 'Server error', url.pathname.startsWith('/api/') ? {} : { 'Content-Type': 'text/plain' });
  }
});

// Rebuild the standalone single-file simulator so the download always
// matches the hosted version. A failure here never stops the server.
const build = spawnSync(process.execPath, [path.join(__dirname, 'tools', 'build-standalone.mjs')], { encoding: 'utf8' });
if (build.status !== 0) console.warn('Standalone file was not rebuilt:', (build.stderr || build.error || '').toString().trim().split('\n')[0]);

server.listen(PORT, HOST, () => {
  console.log(`Warehouse Simulator running at http://localhost:${PORT}`);
  console.log(`Cloud data folder: ${DATA_DIR}${ALLOW_REGISTRATION ? '' : ' (new accounts switched off)'}`);
});
