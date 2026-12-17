// The warehouse equipment catalog, as structured data rather than a fixed
// string, so the user can add, remove, or edit entries themselves without
// needing code changes. The current catalog (default + any user edits) is
// persisted in localStorage and used both for the "identify from photo"
// feature.

const STORAGE_KEY = 'warehouseApp_equipmentCatalog';

export const CATEGORIES = [
  'Racking & storage',
  'Material handling equipment',
  'Workstations',
  'Conveyor & sortation',
  'Warehouse automation',
  'Entrance & exit structures',
];

export const DEFAULT_EQUIPMENT_CATALOG = [
  // Racking & storage -- all map to Buffer (a storage location)
  { category: 'Racking & storage', name: 'Selective pallet racking', description: 'Standard single-depth racking, direct access to every pallet', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Double-deep racking', description: 'Two pallets deep per bay, needs a reach truck with extending forks', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Drive-in / drive-through racking', description: 'Forklift drives into the rack structure itself, high density', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Push-back racking', description: 'Pallets on nested carts on a slight incline, push back as new ones are added', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Pallet flow / gravity flow racking', description: 'Gravity-fed rollers, true FIFO', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Cantilever racking', description: 'Arms extending from posts, no front columns, for long items', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Mobile/compactor racking', description: 'Racks on rails that slide together, one working aisle at a time', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Mezzanine racking/flooring', description: 'A built second level over existing floor space', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Multi-tier shelving', description: 'Small-parts/carton-pick shelving, bin or tote based', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Nestainers', description: 'Stackable, collapsible steel bulk-storage racks/cages', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Cage pallets / wire mesh containers', description: 'Rigid bulk storage cages', baseType: 'Buffer' },
  { category: 'Racking & storage', name: 'Intermediate Bulk Container (IBC)', description: 'Rigid ~1000L plastic cube in a metal cage frame on a pallet base, for bulk liquids/granular materials', baseType: 'Buffer' },

  // Material handling equipment -- all map to WorkerResource (something that travels and carries)
  { category: 'Material handling equipment', name: 'Counterbalance forklift', description: 'Standard sit-down forklift', baseType: 'WorkerResource' },
  { category: 'Material handling equipment', name: 'Reach truck', description: 'Extends forks forward into racking, narrower aisles than counterbalance', baseType: 'WorkerResource' },
  { category: 'Material handling equipment', name: 'Very narrow aisle (VNA) truck', description: 'Works aisles as tight as ~1.6m', baseType: 'WorkerResource' },
  { category: 'Material handling equipment', name: 'Order picker (man-up truck)', description: 'Operator rides up with the forks for piece-picking at height', baseType: 'WorkerResource' },
  { category: 'Material handling equipment', name: 'Pallet jack (manual or electric)', description: 'Low-lift, short-distance pallet moves', baseType: 'WorkerResource' },
  { category: 'Material handling equipment', name: 'Tow tractor / tugger with carts', description: 'Pulls a train of carts on a fixed route', baseType: 'WorkerResource' },
  { category: 'Material handling equipment', name: 'AGV (automated guided vehicle)', description: 'Follows a fixed path (wire/tape/laser-guided)', baseType: 'WorkerResource' },

  // Workstations -- fixed processing locations, except Manual sorting point (a decision, not processing)
  { category: 'Workstations', name: 'Receiving / goods-in inspection', description: '', baseType: 'WorkStation' },
  { category: 'Workstations', name: 'Put-away station', description: '', baseType: 'WorkStation' },
  { category: 'Workstations', name: 'Pick station', description: 'Piece-pick, case-pick, or pallet-pick', baseType: 'WorkStation' },
  { category: 'Workstations', name: 'Pack / carton-sealing station', description: '', baseType: 'WorkStation' },
  { category: 'Workstations', name: 'Label / weigh station', description: '', baseType: 'WorkStation' },
  { category: 'Workstations', name: 'QC / returns processing', description: '', baseType: 'WorkStation' },
  { category: 'Workstations', name: 'Cross-dock staging', description: '', baseType: 'WorkStation' },

  // Conveyor & sortation -- conveyors map to Conveyor; sortation is a routing decision, maps to DecisionPoint
  { category: 'Conveyor & sortation', name: 'Belt conveyor', description: 'Continuous fabric/rubber belt, for cartons or loose items', baseType: 'Conveyor' },
  { category: 'Conveyor & sortation', name: 'Roller conveyor (gravity or powered)', description: 'Rollers moving cartons/totes, gravity-fed or motor-driven', baseType: 'Conveyor' },
  { category: 'Conveyor & sortation', name: 'Automated sortation system', description: 'Conveyor line with automatic diverts routing items by destination', baseType: 'DecisionPoint' },

  // Warehouse automation -- mixed, per how each actually behaves in the simulation
  { category: 'Warehouse automation', name: 'HaiPick / ACR (Hai Robotics)', description: 'Climbing robot picks totes/cartons directly from multi-level racking, goods-to-person', baseType: 'Conveyor' },
  { category: 'Warehouse automation', name: 'HaiClimber / HaiPick Climb (Hai Robotics)', description: 'Lighter climbing robot working the rack face directly, tolerant of less-precise floors', baseType: 'Conveyor' },
  { category: 'Warehouse automation', name: 'QuickBin Ultra (Quicktron)', description: 'Two-robot system, a small bin-picker within the rack plus a larger tote-mover to workstations', baseType: 'Conveyor' },
  { category: 'Warehouse automation', name: 'P800 goods-to-person (Geek+)', description: 'Flat disc-shaped AMR that drives under a whole shelving pod and carries it to a stationary picker', baseType: 'WorkerResource' },
  { category: 'Warehouse automation', name: 'T-Sort (Libiao Robotics)', description: 'Small swarm sorting robots on the floor that carry parcels to sort chutes', baseType: 'WorkerResource' },
  { category: 'Warehouse automation', name: 'AirRob (Libiao Robotics)', description: 'Climbing pick robot (works both sides of an aisle) paired with ground-level Floorbots, bin-to-person', baseType: 'Conveyor' },
  { category: 'Warehouse automation', name: 'Pick-to-light / put-to-light', description: 'Light indicators at each bin guiding manual picking, no robot', baseType: 'Buffer' },
  { category: 'Warehouse automation', name: 'Robotic picking/palletizing arm', description: 'Fixed-base robot arm for repetitive pick-and-place', baseType: 'WorkStation' },
  { category: 'Warehouse automation', name: 'Humanoid robot', description: 'Bipedal general-purpose robot, early-stage deployment', baseType: 'WorkStation' },
  { category: 'Warehouse automation', name: 'AS/RS (unit-load, mini-load, vertical lift module)', description: 'Fixed crane/shuttle infrastructure for high-bay racking', baseType: 'Conveyor' },
  { category: 'Warehouse automation', name: 'Cube storage (AutoStore-style)', description: 'Bins stacked directly on each other in a dense grid, robots travel on top', baseType: 'Conveyor' },
  { category: 'Warehouse automation', name: '4-way shuttle system', description: 'Robotic shuttle moving omnidirectionally inside dense pallet-racking lanes, paired with vertical elevators', baseType: 'Conveyor' },
  { category: 'Warehouse automation', name: 'Autonomous Mobile Robot (AMR) -- generic transport', description: 'Floor-level robot that navigates autonomously around obstacles to carry totes/carts between zones', baseType: 'WorkerResource' },

  // Entrance & exit structures -- default to Entrance; use the generic Exit palette button + Configure if you want an Exit variant
  { category: 'Entrance & exit structures', name: 'Dock door with leveller', description: 'Loading dock door with a hydraulic leveller ramp bridging to the trailer bed', baseType: 'Entrance' },
  { category: 'Entrance & exit structures', name: 'Roller shutter door', description: 'Corrugated metal door that rolls up vertically, common on Singapore industrial units', baseType: 'Entrance' },

  // Workstations (manual sorting) -- a decision, not processing, maps to DecisionPoint
  { category: 'Workstations', name: 'Manual sorting point', description: 'A decision/routing point with no automation -- floor markings or a simple sorting table', baseType: 'DecisionPoint' },
];

export function loadCatalog() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return JSON.parse(saved);
  } catch (e) { /* fall through to default if storage is corrupt/unavailable */ }
  return DEFAULT_EQUIPMENT_CATALOG.slice();
}

export function saveCatalog(catalog) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(catalog));
}

export function resetCatalog() {
  localStorage.removeItem(STORAGE_KEY);
  return DEFAULT_EQUIPMENT_CATALOG.slice();
}

// Turns the structured catalog into a plain-text listing grouped by category.
export function catalogToPromptText(catalog) {
  return CATEGORIES.map((cat) => {
    const items = catalog.filter((e) => e.category === cat);
    if (items.length === 0) return null;
    const lines = items.map((e) => e.description ? `- ${e.name}: ${e.description}` : `- ${e.name}`);
    return `${cat}:\n${lines.join('\n')}`;
  }).filter(Boolean).join('\n\n');
}
