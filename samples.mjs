// samples.mjs -- the sample models shown in the "Open a sample" picker, in
// the order and groups an operator should meet them. Every file in models/
// must be listed here (tests/samples-catalog-test.mjs checks this).

export const SAMPLE_GROUPS = [
  {
    title: 'Warehouse processes',
    note: 'Start here: real warehouse flows you can open, run and change.',
    samples: [
      { file: 'models/simple-example-receiving-dock.json', title: 'Receiving dock', badge: 'Start here',
        description: 'Pallets arrive, queue at the dock, are put away and leave. The smallest warehouse model.' },
      { file: 'models/simple-warehouse-process.json', title: 'Receiving to outbound staging',
        description: 'Full flow: dock queue, receiving, putaway, racking, picking, packing and outbound staging.' },
      { file: 'models/simple-warehouse-fixed-5min.json', title: 'Same flow, fixed 5-minute steps',
        description: 'Every step takes exactly 5 minutes, so results are easy to check by hand.' },
      { file: 'models/simple-warehouse-move-option1-fixed-step.json', title: 'Adding a move-to-rack step',
        description: 'Adds a 1-minute pallet-jack move between receiving and putaway.' },
      { file: 'models/simple-warehouse-move-option3-forklift.json', title: 'One forklift carries pallets',
        description: 'A single forklift carries pallets 30 m from dock to rack, so travel time and a shared vehicle matter.' },
      { file: 'models/warehouse-starter.json', title: 'Two outbound docks',
        description: 'Receiving through packing, then a decision point splits orders between two docks.' },
      { file: 'models/phased-arrivals-example.json', title: 'Late-morning surge',
        description: 'Arrival rate changes through the day, with a surge late in the morning.' },
    ],
  },
  {
    title: 'Workers and equipment',
    note: 'People or vehicles that serve stations or carry items between them.',
    samples: [
      { file: 'models/receiving-dock-with-worker.json', title: 'One worker, two stations',
        description: 'A single picker does both putaway and quality check, walking between them.' },
      { file: 'models/worker-carries-cartons.json', title: 'Worker carries cartons',
        description: 'A carrier moves inspected cartons from inspection to storage.' },
      { file: 'models/worker-carries-own-work.json', title: 'Worker carries own work',
        description: 'The picker does the putaway and carries each item to storage.' },
      { file: 'models/cross-trained-worker-example10.json', title: 'Cross-trained staff',
        description: 'Drive-through and walk-in counters sharing cashiers who can do either job.' },
    ],
  },
  {
    title: 'Learn step by step',
    note: 'The same model built up one element at a time.',
    samples: [
      { file: 'models/level1-flow-only.json', title: 'Level 1: flow only',
        description: 'Items arrive, sit in storage and leave. No work steps yet.' },
      { file: 'models/level2-plus-workstation.json', title: 'Level 2: + a work station',
        description: 'Adds a receiving station with an in-queue in front of it.' },
      { file: 'models/level3-plus-second-workstation.json', title: 'Level 3: + a second station',
        description: 'Adds putaway after receiving.' },
    ],
  },
  {
    title: 'Other examples',
    note: 'Non-warehouse examples that show the same building blocks.',
    samples: [
      { file: 'models/bank-example.json', title: 'Bank: one teller',
        description: 'Customers queue for a single teller. A busy, overloaded line.' },
      { file: 'models/bank-variation1-two-tellers.json', title: 'Bank: two tellers',
        description: 'The same bank with a second teller. Try it as a scenario against the one-teller baseline.' },
      { file: 'models/box-manufacturing-example20.json', title: 'Box manufacturing',
        description: 'A cutter feeds two finishing lines that meet again at box assembly.' },
      { file: 'models/custom-schedule-example.json', title: 'Custom arrival schedule',
        description: 'Three work stations fed by arrivals that follow a set schedule.' },
    ],
  },
];

export const ALL_SAMPLES = SAMPLE_GROUPS.flatMap((g) => g.samples);
