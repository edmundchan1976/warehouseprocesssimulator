// The Google Apps Script storage (apps-script/Code.gs), run against in-memory
// stand-ins for Drive and Google's token check.
import { createSandbox } from '../tools/apps-script-sandbox.mjs';

let fail = 0;
const check = (l, c) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${l}`); if (!c) fail++; };
const model = (n = 2) => ({ elements: Array.from({ length: n }, (_, i) => ({ id: 'e' + i, type: 'Buffer', name: 'B' + i })), control: {} });

const sb = createSandbox();
const ann = sb.issueToken({ sub: '111', email: 'Ann@Example.com' });
const bob = sb.issueToken({ sub: '222', email: 'bob@other.org' });

// Health
check('GET answers health', sb.get().ok === true && sb.get().data.service === 'warehouse-sim');

// Who am I
const me = sb.post({ action: 'me', idToken: ann });
check('me returns the lower-cased email', me.ok && me.data.username === 'ann@example.com');

// Auth failures
check('no token -> 401', sb.post({ action: 'list' }).status === 401);
check('unknown token -> 401', sb.post({ action: 'list', idToken: 'a.b.c' }).status === 401);
check('token for another app -> 401', sb.post({ action: 'list', idToken: sb.issueToken({ aud: 'someone-else' }) }).status === 401);
check('expired token -> 401', sb.post({ action: 'list', idToken: sb.issueToken({ expIn: -10 }) }).status === 401);
check('wrong issuer -> 401', sb.post({ action: 'list', idToken: sb.issueToken({ iss: 'evil.example' }) }).status === 401);
check('unverified email -> 403', sb.post({ action: 'list', idToken: sb.issueToken({ verified: false }) }).status === 403);
check('bad JSON -> 400', sb.post('{not json').status === 400);
check('unknown action -> 400', sb.post({ action: 'wipeAll', idToken: ann }).status === 400);

// Create / list / get
check('empty list before saving (and no user folder made)', sb.post({ action: 'list', idToken: ann }).data.items.length === 0 && sb.driveRoot.children.every((d) => d.children.length === 0));
const c1 = sb.post({ action: 'create', idToken: ann, name: '  Dock A baseline ', notes: 'today', model: model(3) });
check('create works', c1.ok && c1.data.id && c1.data.name === 'Dock A baseline' && c1.data.model.elements.length === 3);
const c2 = sb.post({ action: 'create', idToken: ann, name: '', model: model(1) });
check('blank name becomes "Untitled model"', c2.data.name === 'Untitled model');
check('create rejects a non-model', sb.post({ action: 'create', idToken: ann, name: 'x', model: { foo: 1 } }).status === 400);
const list = sb.post({ action: 'list', idToken: ann }).data.items;
check('list has both, without the full model', list.length === 2 && list.every((x) => x.model === undefined) && list.find((x) => x.id === c1.data.id).elementCount === 3);
const got = sb.post({ action: 'get', idToken: ann, id: c1.data.id });
check('get returns the full model', got.ok && got.data.model.elements.length === 3 && got.data.notes === 'today');

// Isolation between users
check("Bob can't see Ann's models", sb.post({ action: 'list', idToken: bob }).data.items.length === 0);
check("Bob can't open Ann's model", sb.post({ action: 'get', idToken: bob, id: c1.data.id }).status === 404);
check("Bob can't delete Ann's model", sb.post({ action: 'delete', idToken: bob, id: c1.data.id }).status === 404);
check("Bob can't overwrite Ann's model", sb.post({ action: 'update', idToken: bob, id: c1.data.id, name: 'hacked' }).status === 404);
check('Ann still has 2', sb.post({ action: 'list', idToken: ann }).data.items.length === 2);
check('ids with path characters are refused', sb.post({ action: 'get', idToken: ann, id: '../index' }).status === 400);

// Update / delete
const before = got.data.updatedAt;
const up = sb.post({ action: 'update', idToken: ann, id: c1.data.id, name: 'Dock A v2', model: model(5) });
check('update changes name and model', up.ok && up.data.name === 'Dock A v2' && up.data.model.elements.length === 5 && up.data.createdAt === c1.data.createdAt && up.data.updatedAt >= before);
const l2 = sb.post({ action: 'list', idToken: ann }).data.items;
check('list reflects the update', l2.find((x) => x.id === c1.data.id).name === 'Dock A v2' && l2.find((x) => x.id === c1.data.id).elementCount === 5);
check('update rejects a non-model', sb.post({ action: 'update', idToken: ann, id: c1.data.id, model: [] }).status === 400);
check('delete works', sb.post({ action: 'delete', idToken: ann, id: c2.data.id }).ok);
check('deleted model is gone', sb.post({ action: 'get', idToken: ann, id: c2.data.id }).status === 404 && sb.post({ action: 'list', idToken: ann }).data.items.length === 1);

// Storage layout in Drive
const root = sb.driveRoot.children.find((c) => c.name === 'Warehouse Simulator data');
check('one data folder in the owner Drive', !!root && sb.props.get('DATA_FOLDER_ID') === root.id);
const annFolder = root.children.find((c) => c.name === 'user-111');
check('per-user folder labelled with the email', annFolder && annFolder.description === 'ann@example.com');

// Token check is cached
const callsBefore = sb.stats.tokenInfoCalls;
sb.post({ action: 'list', idToken: ann });
check('a repeat call does not ask Google again', sb.stats.tokenInfoCalls === callsBefore);

// Tester list
const sb2 = createSandbox({ allowed: 'ann@example.com, @mycompany.com' });
check('listed email allowed', sb2.post({ action: 'me', idToken: sb2.issueToken({ email: 'ann@example.com' }) }).ok);
check('listed domain allowed', sb2.post({ action: 'me', idToken: sb2.issueToken({ email: 'zoe@mycompany.com' }) }).ok);
const denied = sb2.post({ action: 'me', idToken: sb2.issueToken({ email: 'eve@gmail.com' }) });
check('others refused with a clear message', denied.status === 403 && /not on the list of testers/.test(denied.error));

// Model limit
const sb3 = createSandbox({ maxModels: 2 });
const t3 = sb3.issueToken();
sb3.post({ action: 'create', idToken: t3, model: model() });
sb3.post({ action: 'create', idToken: t3, model: model() });
check('limit on models per user', sb3.post({ action: 'create', idToken: t3, model: model() }).status === 409);

// Not configured
const sb4 = createSandbox({ clientId: '' });
const r4 = sb4.post({ action: 'me', idToken: 'x.y.z' });
check('missing CLIENT_ID gives a setup message', r4.status === 500 && /CLIENT_ID/.test(r4.error));

// Too large
check('over 5 MB refused', sb.post(JSON.stringify({ action: 'create', idToken: ann, model: model(), pad: 'x'.repeat(5 * 1024 * 1024) })).status === 413);

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
process.exit(fail ? 1 : 0);
