import { bufferLevelAtTime } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== bufferLevelAtTime test ===\n');

const trace = [
  { t: 0, level: 0 },
  { t: 5, level: 1 },
  { t: 5, level: 0 },
  { t: 10, level: 1 },
  { t: 20, level: 2 },
];

check('Before the first entry: level is the first known level (0)', bufferLevelAtTime(trace, -5) === 0);
check('Exactly at t=0: level 0', bufferLevelAtTime(trace, 0) === 0);
check('Between t=0 and t=5: holds at the last known level (0)', bufferLevelAtTime(trace, 3) === 0);
check('Exactly at t=5 (two entries at same t): uses the LAST one recorded (0)', bufferLevelAtTime(trace, 5) === 0);
check('Between t=5 and t=10: holds at 0 (the most recent t=5 entry)', bufferLevelAtTime(trace, 7) === 0);
check('Exactly at t=10: level 1', bufferLevelAtTime(trace, 10) === 1);
check('Between t=10 and t=20: holds at 1', bufferLevelAtTime(trace, 15) === 1);
check('Exactly at t=20: level 2', bufferLevelAtTime(trace, 20) === 2);
check('After the last entry: holds at the final level (2)', bufferLevelAtTime(trace, 100) === 2);
check('Empty trace: level 0', bufferLevelAtTime([], 5) === 0);
check('Null/missing trace: level 0', bufferLevelAtTime(null, 5) === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
