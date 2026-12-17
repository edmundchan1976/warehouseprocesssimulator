// Mock localStorage before importing, since equipmentCatalog.js is a
// browser module that assumes it's available.
const store = {};
global.localStorage = {
  getItem: (k) => (store[k] !== undefined ? store[k] : null),
  setItem: (k, v) => { store[k] = v; },
  removeItem: (k) => { delete store[k]; },
};

const { loadCatalog, saveCatalog, resetCatalog, catalogToPromptText, DEFAULT_EQUIPMENT_CATALOG, CATEGORIES } = await import('../equipmentCatalog.js');

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Equipment catalog test ===\n');

check('Default catalog has entries in all 5 categories', CATEGORIES.every((c) => DEFAULT_EQUIPMENT_CATALOG.some((e) => e.category === c)));
check('No duplicate names in the default catalog', new Set(DEFAULT_EQUIPMENT_CATALOG.map((e) => e.name)).size === DEFAULT_EQUIPMENT_CATALOG.length);
check('Conveyor & sortation category exists (the gap flagged and fixed)', DEFAULT_EQUIPMENT_CATALOG.some((e) => e.category === 'Conveyor & sortation'));

const original = loadCatalog();
check('loadCatalog() with no saved data returns the default catalog', original.length === DEFAULT_EQUIPMENT_CATALOG.length);

const withAddition = [...original, { category: 'Warehouse automation', name: 'Test Robot X', description: 'A test entry' }];
saveCatalog(withAddition);
const reloaded = loadCatalog();
check('An added entry persists across a simulated reload', reloaded.length === original.length + 1 && reloaded.some((e) => e.name === 'Test Robot X'));

const afterRemove = reloaded.filter((e) => e.name !== 'Test Robot X');
saveCatalog(afterRemove);
check('A removed entry no longer appears after reload', loadCatalog().length === original.length);

const afterReset = resetCatalog();
check('resetCatalog() restores exactly the default set', afterReset.length === DEFAULT_EQUIPMENT_CATALOG.length);
check('resetCatalog() clears saved storage (next load falls through to defaults)', loadCatalog().length === DEFAULT_EQUIPMENT_CATALOG.length && store['warehouseApp_equipmentCatalog'] === undefined);

const promptText = catalogToPromptText(DEFAULT_EQUIPMENT_CATALOG);
check('catalogToPromptText includes every category header', CATEGORIES.every((c) => promptText.includes(`${c}:`)));
check('catalogToPromptText includes every entry name', DEFAULT_EQUIPMENT_CATALOG.every((e) => promptText.includes(e.name)));
check('Entries without a description still appear correctly (no dangling colon)', !promptText.includes('Receiving / goods-in inspection:'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
