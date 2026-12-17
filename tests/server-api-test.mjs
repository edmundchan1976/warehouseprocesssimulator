// Starts server.js on a spare port with a throwaway data folder and checks
// accounts, per-user cloud storage, and that private files are never served.
import { spawn } from 'child_process';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import path from 'path';
import crypto from 'crypto';

let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(path.join(tmpdir(), 'wsim-test-'));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;

const srv = spawn(process.execPath, [path.join(appDir, 'server.js')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('server did not start')), 10000);
  srv.stdout.on('data', (d) => { if (String(d).includes('running at')) { clearTimeout(t); resolve(); } });
  srv.on('exit', (code) => reject(new Error('server exited ' + code)));
});

// A minimal client that keeps one cookie, like a browser would.
function client() {
  let cookie = '';
  return async (method, p, body, extraHeaders = {}) => {
    const headers = { ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders };
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['X-Requested-With'] = 'warehouse-sim'; }
    else if (method !== 'GET') { headers['Content-Type'] = 'application/json'; headers['X-Requested-With'] = 'warehouse-sim'; }
    const r = await fetch(base + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text, setCookie: sc };
  };
}

try {
  const model = JSON.parse(readFileSync(path.join(appDir, 'models/receiving-dock-with-worker.json'), 'utf8'));
  const pw = crypto.randomBytes(9).toString('base64url'); // throwaway test password, never stored outside the temp folder

  // static files
  const pub = client();
  check('index.html is served', (await pub('GET', '/')).status === 200);
  check('app.js is served', (await pub('GET', '/app.js')).status === 200);
  check('sample models are served', (await pub('GET', '/models/receiving-dock-with-worker.json')).status === 200);
  for (const p of ['/server.js', '/data/users.json', '/tests/server-api-test.mjs', '/tools/make-template.mjs', '/..%2fserver.js', '/%2e%2e/%2e%2e/windows/win.ini', '/.git/config']) {
    check(`private path ${p} is not served`, (await pub('GET', p)).status === 404);
  }
  check('health says cloud is available', (await pub('GET', '/api/health')).json.cloud === true);

  // accounts
  const a = client();
  check('models need sign-in', (await a('GET', '/api/models')).status === 401);
  check('short password rejected', (await a('POST', '/api/auth/register', { username: 'alice', password: 'short' })).status === 400);
  check('bad username rejected', (await a('POST', '/api/auth/register', { username: 'a b', password: pw })).status === 400);
  const reg = await a('POST', '/api/auth/register', { username: 'alice', password: pw });
  check('register works', reg.status === 201 && reg.json.username === 'alice');
  check('cookie is HttpOnly + SameSite=Strict', /HttpOnly/.test(reg.setCookie) && /SameSite=Strict/.test(reg.setCookie));
  check('duplicate username rejected (any case)', (await client()('POST', '/api/auth/register', { username: 'ALICE', password: pw })).status === 409);
  check('me returns the user', (await a('GET', '/api/auth/me')).json.username === 'alice');

  const users = JSON.parse(readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
  check('password is not stored in plain text', !JSON.stringify(users).includes(pw) && users.users[0].hash && users.users[0].salt);

  // writes need the app's header (cross-site protection)
  const forged = await fetch(base + '/api/models', { method: 'POST', headers: { 'Content-Type': 'text/plain', Cookie: '' }, body: '{}' });
  check('write without the app header is refused', forged.status === 403);

  // models CRUD
  const created = await a('POST', '/api/models', { name: 'Baseline - Dock A', model, notes: 'current layout' });
  check('save model', created.status === 201 && created.json.id);
  const id = created.json.id;
  check('reject non-model', (await a('POST', '/api/models', { name: 'x', model: { foo: 1 } })).status === 400);
  const list = await a('GET', '/api/models');
  check('list shows it without the model body', list.json.items.length === 1 && list.json.items[0].name === 'Baseline - Dock A' && !('model' in list.json.items[0]));
  const got = await a('GET', `/api/models/${id}`);
  check('open returns the same model', JSON.stringify(got.json.model) === JSON.stringify(model));
  const renamed = await a('PUT', `/api/models/${id}`, { name: 'Baseline - Dock A v2' });
  check('rename', renamed.status === 200 && renamed.json.name === 'Baseline - Dock A v2' && JSON.stringify(renamed.json.model) === JSON.stringify(model));

  // another user cannot see or touch it
  const b = client();
  await b('POST', '/api/auth/register', { username: 'bob', password: pw + 'b' });
  check('other user sees an empty list', (await b('GET', '/api/models')).json.items.length === 0);
  check('other user cannot open it', (await b('GET', `/api/models/${id}`)).status === 404);
  check('other user cannot delete it', (await b('DELETE', `/api/models/${id}`)).status === 404);

  // sign in / out
  const a2 = client();
  check('wrong password refused', (await a2('POST', '/api/auth/login', { username: 'alice', password: pw + 'x' })).status === 401);
  check('login works', (await a2('POST', '/api/auth/login', { username: 'Alice', password: pw })).status === 200);
  check('second session sees the model', (await a2('GET', '/api/models')).json.items.length === 1);
  await a2('POST', '/api/auth/logout');
  check('after logout, models need sign-in again', (await a2('GET', '/api/models')).status === 401);

  // delete
  check('delete', (await a('DELETE', `/api/models/${id}`)).status === 200);
  check('gone after delete', (await a('GET', '/api/models')).json.items.length === 0);

  // lockout after repeated failures
  const c = client();
  let last;
  for (let i = 0; i < 11; i++) last = await c('POST', '/api/auth/login', { username: 'bob', password: 'wrong-password' });
  check('repeated failures are locked out', last.status === 429);

  check('data stays in the data folder', existsSync(path.join(dataDir, 'models')));
} finally {
  srv.kill();
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
process.exit(fail ? 1 : 0);
