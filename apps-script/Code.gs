/**
 * Warehouse Simulator - cloud storage in your Google Drive.
 *
 * Deploy this as a Google Apps Script web app (see docs/GITHUB-GOOGLE-SETUP.md).
 * It runs as YOU, so every user's saved models are stored in a folder in your
 * Google Drive. Users prove who they are with "Sign in with Google": the page
 * sends the Google ID token with every request, and this script checks it with
 * Google before doing anything. Each user only ever sees their own models.
 *
 * Script properties (Project Settings > Script properties):
 *   CLIENT_ID       required. The OAuth client ID used by the web page
 *                   (ends in .apps.googleusercontent.com).
 *   ALLOWED_USERS   optional. Comma-separated emails and/or @domains allowed to
 *                   save, e.g. "ann@gmail.com, @mycompany.com". Empty = any
 *                   Google account with a verified email.
 *   MAX_MODELS      optional. Most models one user may keep (default 200).
 *   DATA_FOLDER_ID  set automatically the first time; the Drive folder used.
 */

var DEFAULT_MAX_MODELS = 200;
var MAX_BYTES = 5 * 1024 * 1024;
var FOLDER_NAME = 'Warehouse Simulator data';

function doGet() {
  return json_({ ok: true, data: { service: 'warehouse-sim', version: 1 } });
}

function doPost(e) {
  var out;
  try {
    var raw = e && e.postData && e.postData.contents;
    if (!raw) throw httpError_(400, 'Empty request.');
    if (raw.length > MAX_BYTES) throw httpError_(413, 'That is too large to save (limit 5 MB).');
    var req;
    try { req = JSON.parse(raw); } catch (err) { throw httpError_(400, 'The request was not valid JSON.'); }
    var user = verifyUser_(req.idToken);
    out = { ok: true, data: handle_(user, req) };
  } catch (err) {
    out = err && err.status
      ? { ok: false, status: err.status, error: err.message }
      : { ok: false, status: 500, error: 'Something went wrong in the storage script: ' + (err && err.message) };
  }
  return json_(out);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function httpError_(status, message) {
  var e = new Error(message);
  e.status = status;
  return e;
}

// ---------------------------------------------------------------------------
// Who is calling? Google checks the ID token's signature; we check it was
// issued to OUR page (aud), is current, and has a verified email.
// ---------------------------------------------------------------------------
function verifyUser_(token) {
  if (!token || typeof token !== 'string' || token.length > 4096) throw httpError_(401, 'Please sign in.');
  var props = PropertiesService.getScriptProperties();
  var clientId = (props.getProperty('CLIENT_ID') || '').trim();
  if (!clientId) throw httpError_(500, 'The storage script is not set up yet: CLIENT_ID is missing in its script properties.');

  var cache = CacheService.getScriptCache();
  var key = 'tok:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  var info = null;
  var cached = cache.get(key);
  if (cached) {
    info = JSON.parse(cached);
  } else {
    var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw httpError_(401, 'Your sign-in has expired. Please sign in again.');
    info = JSON.parse(res.getContentText());
  }
  var nowSec = Math.floor(Date.now() / 1000);
  if (info.aud !== clientId) throw httpError_(401, 'This sign-in was not made for this simulator.');
  if (info.iss !== 'accounts.google.com' && info.iss !== 'https://accounts.google.com') throw httpError_(401, 'This sign-in was not issued by Google.');
  if (!(Number(info.exp) > nowSec)) throw httpError_(401, 'Your sign-in has expired. Please sign in again.');
  if (String(info.email_verified) !== 'true' || !info.email || !info.sub) throw httpError_(403, 'Your Google account needs a verified email address.');
  if (!cached) cache.put(key, JSON.stringify({ aud: info.aud, iss: info.iss, exp: info.exp, email: info.email, email_verified: info.email_verified, sub: info.sub }), Math.max(1, Math.min(600, Number(info.exp) - nowSec)));

  var email = String(info.email).toLowerCase();
  var allowed = (props.getProperty('ALLOWED_USERS') || '').split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(String);
  if (allowed.length) {
    var domain = '@' + email.split('@')[1];
    if (allowed.indexOf(email) < 0 && allowed.indexOf(domain) < 0) throw httpError_(403, 'Your account (' + email + ') is not on the list of testers for this simulator. Ask the site owner to add you.');
  }
  return { sub: String(info.sub), email: email };
}

// ---------------------------------------------------------------------------
// Storage: <data folder>/user-<google id>/index.json + <model id>.json
// ---------------------------------------------------------------------------
function dataFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('DATA_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* deleted: make a new one */ }
  }
  var folder = DriveApp.createFolder(FOLDER_NAME);
  props.setProperty('DATA_FOLDER_ID', folder.getId());
  return folder;
}

function userFolder_(user, create) {
  var root = dataFolder_();
  var name = 'user-' + user.sub;
  var it = root.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  if (!create) return null;
  var f = root.createFolder(name);
  f.setDescription(user.email);
  return f;
}

function fileIn_(folder, name) {
  var it = folder.getFilesByName(name);
  return it.hasNext() ? it.next() : null;
}

function readIndex_(folder) {
  var f = folder && fileIn_(folder, 'index.json');
  return f ? JSON.parse(f.getBlob().getDataAsString()) : { items: [] };
}

function writeJson_(folder, name, obj) {
  var text = JSON.stringify(obj);
  var f = fileIn_(folder, name);
  if (f) f.setContent(text); else folder.createFile(name, text, 'application/json');
}

function cleanName_(v, fallback) { return typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : fallback; }
function cleanNotes_(v) { return typeof v === 'string' ? v.slice(0, 2000) : ''; }
function checkModel_(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || !Array.isArray(m.elements)) throw httpError_(400, 'That does not look like a simulator model (no "elements" list).');
}
function listEntry_(it) {
  return { id: it.id, name: it.name, notes: it.notes, elementCount: it.model.elements.length, hasSummary: !!it.summary, createdAt: it.createdAt, updatedAt: it.updatedAt };
}
function checkId_(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) throw httpError_(400, 'Unknown model id.');
  return id;
}

function handle_(user, req) {
  var action = req.action;
  if (action === 'me') return { username: user.email };

  if (action === 'list') {
    var folder = userFolder_(user, false);
    var idx = readIndex_(folder);
    return { items: idx.items.slice().sort(function (a, b) { return b.updatedAt < a.updatedAt ? -1 : b.updatedAt > a.updatedAt ? 1 : 0; }) };
  }

  if (action === 'get') {
    var id = checkId_(req.id);
    var uf = userFolder_(user, false);
    var file = uf && fileIn_(uf, id + '.json');
    if (!file) throw httpError_(404, 'That saved model was not found (it may have been deleted).');
    return JSON.parse(file.getBlob().getDataAsString());
  }

  if (action !== 'create' && action !== 'update' && action !== 'delete') throw httpError_(400, 'That action is not supported here.');

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw httpError_(503, 'The storage is busy. Please try again in a moment.');
  try {
    var f = userFolder_(user, true);
    var index = readIndex_(f);
    var now = new Date().toISOString();

    if (action === 'create') {
      var max = Number(PropertiesService.getScriptProperties().getProperty('MAX_MODELS')) || DEFAULT_MAX_MODELS;
      if (index.items.length >= max) throw httpError_(409, 'You have ' + max + ' saved models, the most allowed. Delete some first.');
      checkModel_(req.model);
      var item = { id: Utilities.getUuid(), name: cleanName_(req.name, 'Untitled model'), notes: cleanNotes_(req.notes), model: req.model, summary: req.summary || null, createdAt: now, updatedAt: now };
      writeJson_(f, item.id + '.json', item);
      index.items.push(listEntry_(item));
      writeJson_(f, 'index.json', index);
      return item;
    }

    var mid = checkId_(req.id);
    var mfile = fileIn_(f, mid + '.json');
    if (!mfile) throw httpError_(404, 'That saved model was not found (it may have been deleted).');

    if (action === 'delete') {
      mfile.setTrashed(true);
      index.items = index.items.filter(function (x) { return x.id !== mid; });
      writeJson_(f, 'index.json', index);
      return { ok: true };
    }

    // update
    var cur = JSON.parse(mfile.getBlob().getDataAsString());
    if (req.model !== undefined) { checkModel_(req.model); cur.model = req.model; }
    if (req.name !== undefined) cur.name = cleanName_(req.name, cur.name);
    if (req.notes !== undefined) cur.notes = cleanNotes_(req.notes);
    if (req.summary !== undefined) cur.summary = req.summary || null;
    cur.updatedAt = now;
    mfile.setContent(JSON.stringify(cur));
    index.items = index.items.filter(function (x) { return x.id !== mid; });
    index.items.push(listEntry_(cur));
    writeJson_(f, 'index.json', index);
    return cur;
  } finally {
    lock.releaseLock();
  }
}
