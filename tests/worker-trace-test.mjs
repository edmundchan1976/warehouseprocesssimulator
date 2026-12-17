import { runSimulations } from '../engine.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

const model = {
  meta: { name: 'trace-test', gridCellSizeUnits: 1 },
  control: { timeUnits: 100, numSimulations: 3, seed: 1 },
  resources: [],
  elements: [
    { id: 'incoming', type: 'Entrance', name: 'Incoming', position: { row: 0, col: 0 },
      arrival: { mode: 'schedule', schedule: [{ time: 0, quantity: 1 }] },
      outputs: [{ to: 'inqueue' }] },
    { id: 'inqueue', type: 'Buffer', name: 'InQueue', position: { row: 0, col: 1 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] },
      outputs: [{ to: 'picking', groupSize: 1 }] },
    { id: 'picking', type: 'WorkStation', name: 'Picking', position: { row: 0, col: 10 },
      workingTime: { dist: 'Fixed', params: [999] }, worker: 'picker1', useWorkerRate: true,
      outputs: [{ to: 'storage', numOut: 1 }] },
    { id: 'storage', type: 'Buffer', name: 'Storage', position: { row: 0, col: 11 },
      capacity: 'Unlimited', initial: { dist: 'Fixed', params: [0] }, outputs: [] },
    { id: 'picker1', type: 'WorkerResource', name: 'Picker 1', position: { row: 0, col: 0 },
      count: 1, speed: 5, serviceTime: { dist: 'Fixed', params: [3] },
      destinations: [{ to: 'picking' }] },
  ],
};

const result = runSimulations(model);

console.log('=== Animation trace test ===\n');
check('animationTrace exists on the result', !!result.animationTrace);
check('animationTrace has an entry for Picker 1', !!result.animationTrace['Picker 1']);

const workerTraces = result.animationTrace['Picker 1'];
check('exactly 1 worker instance traced (count=1)', workerTraces.length === 1);

const trace = workerTraces[0];
console.log('Trace segments:', JSON.stringify(trace, null, 2));

check('exactly 2 segments recorded (1 travel, 1 work)', trace.length === 2);

if (trace.length === 2) {
  const [travelSeg, workSeg] = trace;
  check('first segment is traveling', travelSeg.state === 'traveling');
  check('travel segment starts at t=0', travelSeg.start === 0);
  check('travel segment ends at t=2 (10 units / speed 5)', travelSeg.end === 2);
  check('travel segment goes from the worker itself to Picking', travelSeg.fromElementId === 'picker1' && travelSeg.toElementId === 'picking');

  check('second segment is working', workSeg.state === 'working');
  check('work segment starts exactly when travel ends (t=2)', workSeg.start === travelSeg.end);
  check('work segment ends at t=5 (2 + service time 3)', workSeg.end === 5);
  check('work segment stays at Picking (stationary)', workSeg.fromElementId === 'picking' && workSeg.toElementId === 'picking');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
