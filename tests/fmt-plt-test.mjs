import { fmtPlt } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== fmtPlt threshold test ===\n');

check('Well under 0.5 days shows in minutes', fmtPlt(0.015277777777777777) === '22.0 min');
check('Just under 0.5 days shows in minutes', fmtPlt(0.499) === `${(0.499 * 1440).toFixed(1)} min`);
check('Exactly 0.5 days shows in days (boundary is exclusive, matching "less than 0.5")', fmtPlt(0.5) === '0.50 days');
check('Just over 0.5 days shows in days', fmtPlt(0.501) === '0.50 days' || fmtPlt(0.501) === '0.50 days'); // sanity: still days format
check('Well over 0.5 days shows in days', fmtPlt(17.42) === '17.42 days');
check('Zero shows as 0.0 min, not 0.00 days', fmtPlt(0) === '0.0 min');

// Cross-check against a real, already-validated PLT value from earlier in this conversation.
const knownPlt = (0 + 19 / 1440 + 3 / 1440); // receiving-dock example's PLT
check('Matches the already-validated receiving-dock PLT, shown in minutes since it is well under 0.5 days', fmtPlt(knownPlt) === `${(knownPlt * 1440).toFixed(1)} min`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
