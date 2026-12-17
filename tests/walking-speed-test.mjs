import { HUMAN_WALKING_MPS, defaultWalkingSpeedPerSecond, nativeSpeedFromPerSecond, perSecondFromNativeSpeed } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== Walking speed conversion test ===\n');

check('Default human walking speed is 1.4 m/s', HUMAN_WALKING_MPS === 1.4);
check('Default speed in meters matches HUMAN_WALKING_MPS exactly', defaultWalkingSpeedPerSecond('m') === 1.4);
check('Default speed in feet is the real-world-equivalent pace, not the same raw number', Math.abs(defaultWalkingSpeedPerSecond('ft') - 1.4 * 3.28084) < 1e-9);

// 1.4 m/s walking pace, model uses minutes -- native speed should be 1.4 x 60 = 84 grid units per minute.
check('1.4 m/s converts to 84 grid-units/minute (60 seconds per minute)', nativeSpeedFromPerSecond(1.4, 'minutes') === 84);
check('1.4 m/s converts to 5040 grid-units/hour (3600 seconds per hour)', nativeSpeedFromPerSecond(1.4, 'hours') === 5040);
check('1.4 m/s converts to 120960 grid-units/day (86400 seconds per day)', Math.abs(nativeSpeedFromPerSecond(1.4, 'days') - 120960) < 1e-9);

// Round-trip: converting to native and back should recover the original value exactly.
for (const unit of ['minutes', 'hours', 'days']) {
  const native = nativeSpeedFromPerSecond(1.4, unit);
  const back = perSecondFromNativeSpeed(native, unit);
  check(`Round-trip through native speed and back recovers 1.4 m/s exactly (unit=${unit})`, Math.abs(back - 1.4) < 1e-9);
}

// Unknown/missing time unit defaults sensibly to minutes.
check('Missing time unit label defaults to minutes-based conversion', nativeSpeedFromPerSecond(1.4, undefined) === 84);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
