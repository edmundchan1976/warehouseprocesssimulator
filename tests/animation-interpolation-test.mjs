import { interpolateWorkerPosition } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

const positions = { home: { x: 0, y: 0 }, stationA: { x: 100, y: 0 }, stationB: { x: 100, y: 50 } };
const getPos = (id) => positions[id];

const trace = [
  { start: 0, end: 10, state: 'traveling', fromElementId: 'home', toElementId: 'stationA' },
  { start: 10, end: 15, state: 'working', fromElementId: 'stationA', toElementId: 'stationA' },
  { start: 20, end: 24, state: 'traveling', fromElementId: 'stationA', toElementId: 'stationB' },
  { start: 24, end: 30, state: 'working', fromElementId: 'stationB', toElementId: 'stationB' },
];

let r = interpolateWorkerPosition(trace, 'home', -1, getPos);
check('before first segment: at home, idle', r.pos.x === 0 && r.pos.y === 0 && r.workState === 'idle');

r = interpolateWorkerPosition(trace, 'home', 0, getPos);
check('t=0: exactly at home (0% of the way to stationA)', r.pos.x === 0 && r.workState === 'traveling');

r = interpolateWorkerPosition(trace, 'home', 5, getPos);
check('t=5: halfway from home to stationA (x=50)', Math.abs(r.pos.x - 50) < 1e-9 && r.workState === 'traveling');

r = interpolateWorkerPosition(trace, 'home', 3, getPos);
check('t=3: 30% of the way (x=30)', Math.abs(r.pos.x - 30) < 1e-9);

r = interpolateWorkerPosition(trace, 'home', 10, getPos);
check('t=10: exactly at stationA, counted as start of work segment', r.pos.x === 100 && r.pos.y === 0 && r.workState === 'working');

r = interpolateWorkerPosition(trace, 'home', 12, getPos);
check('t=12: stationary at stationA while working', r.pos.x === 100 && r.pos.y === 0 && r.workState === 'working');

r = interpolateWorkerPosition(trace, 'home', 17, getPos);
check('t=17 (gap): idle, held at stationA (not home, not stationB)', r.pos.x === 100 && r.pos.y === 0 && r.workState === 'idle');

r = interpolateWorkerPosition(trace, 'home', 22, getPos);
check('t=22: halfway from stationA to stationB (x stays 100, y=25)', Math.abs(r.pos.x - 100) < 1e-9 && Math.abs(r.pos.y - 25) < 1e-9 && r.workState === 'traveling');

r = interpolateWorkerPosition(trace, 'home', 35, getPos);
check('t=35 (after everything): idle, held at stationB', r.pos.x === 100 && r.pos.y === 50 && r.workState === 'idle');

r = interpolateWorkerPosition([], 'home', 50, getPos);
check('empty trace: always at home, idle', r.pos.x === 0 && r.pos.y === 0 && r.workState === 'idle');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
