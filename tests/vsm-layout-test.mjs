import { computeVsmLayout } from '../model.mjs';

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${label}`);
  if (cond) pass++; else fail++;
}

console.log('=== computeVsmLayout test ===\n');

const nodes1 = [
  { id: 'a', kind: 'endpoint' },
  { id: 'b', kind: 'inventory' },
  { id: 'c', kind: 'process' },
  { id: 'd', kind: 'inventory' },
  { id: 'e', kind: 'endpoint' },
];
const layout1 = computeVsmLayout(nodes1);
console.log('Layout 1:', JSON.stringify([...layout1.entries()]));

check('Main-sequence nodes get equal integer spacing (0, 1, 2)', layout1.get('a') === 0 && layout1.get('c') === 1 && layout1.get('e') === 2);
check('First buffer sits exactly halfway between its neighbors (0 and 1 -> 0.5)', layout1.get('b') === 0.5);
check('Second buffer sits exactly halfway between its neighbors (1 and 2 -> 1.5)', layout1.get('d') === 1.5);
check('Distance between consecutive main-sequence nodes is always exactly 1 (equal spacing)', (layout1.get('c') - layout1.get('a')) === (layout1.get('e') - layout1.get('c')));

const nodes2 = [
  { id: 'buf', kind: 'inventory' },
  { id: 'proc', kind: 'process' },
];
const layout2 = computeVsmLayout(nodes2);
check('A leading buffer with no predecessor sits just before its only neighbor', layout2.get('buf') === -0.5 && layout2.get('proc') === 0);

const nodes3 = [
  { id: 'proc', kind: 'process' },
  { id: 'buf', kind: 'inventory' },
];
const layout3 = computeVsmLayout(nodes3);
check('A trailing buffer with no successor sits just after its only neighbor', layout3.get('proc') === 0 && layout3.get('buf') === 0.5);

const nodes4 = [
  { id: 'p1', kind: 'process' },
  { id: 'p2', kind: 'process' },
  { id: 'buf', kind: 'inventory' },
  { id: 'p3', kind: 'process' },
];
const layout4 = computeVsmLayout(nodes4);
check('Consecutive processes with no buffer between them still get equal integer spacing', layout4.get('p1') === 0 && layout4.get('p2') === 1 && layout4.get('p3') === 2);
check('The buffer between p2 and p3 sits at their midpoint (1.5)', layout4.get('buf') === 1.5);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
