// Runs apps-script/Code.gs in Node with small in-memory stand-ins for the
// Google services it uses (Drive, properties, cache, lock, token check), so it
// can be tested without a Google account. Used by tests/apps-script-test.mjs
// and handy for trying the hosted page locally (see makeStorageServer).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(here, '..', 'apps-script', 'Code.gs'), 'utf8');

function iter(arr) { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; }

export function createSandbox({ clientId = 'test-client.apps.googleusercontent.com', allowed = '', maxModels = '' } = {}) {
  const props = new Map([['CLIENT_ID', clientId]]);
  if (allowed) props.set('ALLOWED_USERS', allowed);
  if (maxModels) props.set('MAX_MODELS', String(maxModels));
  const cache = new Map();
  const tokens = new Map(); // token -> tokeninfo answer
  const stats = { tokenInfoCalls: 0 };
  let nextId = 1;
  const byId = new Map();

  function makeFile(name, content, parent) {
    const f = { kind: 'file', id: 'f' + nextId++, name, content, trashed: false, parent,
      getId: () => f.id, getName: () => f.name,
      getBlob: () => ({ getDataAsString: () => f.content }),
      setContent: (c) => { f.content = c; return f; },
      setTrashed: (t) => { f.trashed = t; return f; } };
    byId.set(f.id, f);
    return f;
  }
  function makeFolder(name, parent) {
    const d = { kind: 'folder', id: 'd' + nextId++, name, parent, trashed: false, description: '', children: [],
      getId: () => d.id, getName: () => d.name,
      setDescription: (x) => { d.description = x; return d; },
      getFoldersByName: (n) => iter(d.children.filter((c) => c.kind === 'folder' && !c.trashed && c.name === n)),
      getFilesByName: (n) => iter(d.children.filter((c) => c.kind === 'file' && !c.trashed && c.name === n)),
      createFolder: (n) => { const c = makeFolder(n, d); d.children.push(c); return c; },
      createFile: (n, content) => { const c = makeFile(n, content, d); d.children.push(c); return c; } };
    byId.set(d.id, d);
    return d;
  }
  const driveRoot = makeFolder('My Drive', null);

  const g = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (props.has(k) ? props.get(k) : null), setProperty: (k, v) => props.set(k, String(v)) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (alg, s) => [...crypto.createHash(alg).update(s).digest()],
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64url'),
      getUuid: () => crypto.randomUUID(),
    },
    UrlFetchApp: {
      fetch: (url) => {
        stats.tokenInfoCalls++;
        const tok = decodeURIComponent(new URL(url).searchParams.get('id_token') || '');
        const info = tokens.get(tok);
        return { getResponseCode: () => (info ? 200 : 400), getContentText: () => JSON.stringify(info || { error: 'invalid_token' }) };
      },
    },
    DriveApp: {
      createFolder: (n) => { const d = makeFolder(n, driveRoot); driveRoot.children.push(d); return d; },
      getFolderById: (id) => { const d = byId.get(id); if (!d || d.kind !== 'folder' || d.trashed) throw new Error('No item with the given ID could be found.'); return d; },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
  };
  const ctx = vm.createContext(g);
  vm.runInContext(CODE, ctx, { filename: 'Code.gs' });

  return {
    props, cache, stats, driveRoot,
    /** Register a token the fake Google token check will accept. */
    issueToken({ sub = '1001', email = 'tester@example.com', aud = clientId, iss = 'https://accounts.google.com', expIn = 3600, verified = true } = {}) {
      const exp = Math.floor(Date.now() / 1000) + expIn;
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ sub, email, exp, aud, iss })).toString('base64url');
      const token = `${header}.${payload}.sig-${crypto.randomUUID()}`;
      tokens.set(token, { aud, iss, exp: String(exp), email, email_verified: String(verified), sub });
      return token;
    },
    /** Call the web app like the page does; returns the parsed JSON answer. */
    post(body) {
      const raw = typeof body === 'string' ? body : JSON.stringify(body);
      return JSON.parse(ctx.doPost({ postData: { contents: raw } }).text);
    },
    get() { return JSON.parse(ctx.doGet({}).text); },
  };
}

/** A local HTTP stand-in for the deployed web app (CORS like Apps Script's). */
export function makeStorageServer(sandbox) {
  return http.createServer((req, res) => {
    const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
    if (req.method === 'GET') { res.writeHead(200, headers); res.end(JSON.stringify(sandbox.get())); return; }
    if (req.method !== 'POST') { res.writeHead(405, headers); res.end('{}'); return; }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { res.writeHead(200, headers); res.end(JSON.stringify(sandbox.post(Buffer.concat(chunks).toString('utf8')))); });
  });
}
