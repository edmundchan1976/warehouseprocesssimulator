import { orderedStatKeys, orderElementsForDisplay, STAT_ORDER } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

// A model built in a deliberately "wrong" element order (Exit listed before
// Incoming) to confirm ordering is derived from the flow graph, not from
// insertion order.
const model = {
  meta: {},
  elements: [
    { id: 'exit1', type: 'Exit', name: 'Outgoing' },
    { id: 'ws1', type: 'WorkStation', name: 'Picking', outputs: [{ to: 'exit1' }] },
    { id: 'buf1', type: 'Buffer', name: 'Storage', outputs: [{ to: 'ws1' }] },
    { id: 'in1', type: 'Entrance', name: 'Incoming', outputs: [{ to: 'buf1' }] },
  ],
};

const ordered = orderElementsForDisplay(model);
const orderedNames = ordered.map((e) => e.name);
console.log('Display order:', orderedNames.join(' -> '));
check('Elements ordered by actual flow (Incoming first, Outgoing last), not insertion order', orderedNames[0] === 'Incoming' && orderedNames[orderedNames.length - 1] === 'Outgoing');
check('Storage comes before Picking (matches real flow)', orderedNames.indexOf('Storage') < orderedNames.indexOf('Picking'));

// Stat ordering: fake stats object with keys in a scrambled order, confirm
// the curated narrative order is applied, not object insertion order.
const scrambledWsStats = { finalStatus: 'x', fractionTimeBlocked: 0.3, workCyclesStarted: 10, meanCycleTimeIntBuff: 2, fractionTimeWorking: 0.6, finalInventoryIntBuff: 0 };
const wsKeys = orderedStatKeys('WorkStation', scrambledWsStats);
console.log('WorkStation stat order:', wsKeys.join(', '));
check('Work Station stats follow curated narrative order (started -> working -> blocked -> consequence -> status)',
  JSON.stringify(wsKeys) === JSON.stringify(STAT_ORDER.WorkStation));

// A stat not in the curated list should still appear (not silently dropped), just at the end.
const statsWithExtra = { ...scrambledWsStats, someNewFutureStat: 42 };
const keysWithExtra = orderedStatKeys('WorkStation', statsWithExtra);
check('Unknown/future stats are not dropped, just appended at the end', keysWithExtra.includes('someNewFutureStat') && keysWithExtra[keysWithExtra.length - 1] === 'someNewFutureStat');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
