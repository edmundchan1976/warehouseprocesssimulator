import { toDays, fmtDays, fmtNative } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Time unit conversion test ===\n');

check('1440 minutes = 1 day', toDays(1440, 'minutes') === 1);
check('24 hours = 1 day', toDays(24, 'hours') === 1);
check('1 day (native days) = 1 day', toDays(1, 'days') === 1);
check('720 minutes = 0.5 days', toDays(720, 'minutes') === 0.5);
check('12 hours = 0.5 days', toDays(12, 'hours') === 0.5);
check('unknown/missing unit defaults to minutes', toDays(1440, undefined) === 1);

check('fmtDays formats correctly', fmtDays(720, 'minutes') === '0.50 days');
check('fmtNative shows minutes with suffix', fmtNative(25, 'minutes') === '25 min');
check('fmtNative shows hours with suffix', fmtNative(3, 'hours') === '3 hr');
check('fmtNative shows one decimal for small values', fmtNative(2.5, 'minutes') === '2.5 min');

// Cross-check against the reference image's own numbers: 400 units with a
// wait of 1.75 days, at a native unit of minutes, should correspond to
// 1.75 x 1440 = 2520 simulated minutes of mean cycle time.
const impliedMinutes = 1.75 * 1440;
check('Round-trip: 1.75 days in minutes converts back to 1.75 days', Math.abs(toDays(impliedMinutes, 'minutes') - 1.75) < 1e-9);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
