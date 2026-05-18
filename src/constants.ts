/**
 * constants.ts — Immutable game constants (IDs, labels, enum-like values).
 */

// OreType kept for Asteroid visual variety only. All mining produces rawOre.
export const ORE_TYPES = ['ironite', 'cobaltium', 'xenocryst', 'darkMatter'] as const;
export type OreType = typeof ORE_TYPES[number];

export const RESOURCE_LABELS: Record<string, string> = {
  rawOre: 'Asteroid Ore',
  goop:   'Fabrication Goop',
};

export const DRONE_STATES = [
  'DOCKED',
  'ELEVATING',  // legacy — immediately transitions to FLYING_OUT
  'WARMUP',     // legacy — immediately transitions to FLYING_OUT
  'LAUNCHING',  // legacy — immediately transitions to FLYING_OUT
  'FLYING_OUT', 'MINING', 'RETURNING', 'LANDING', 'UNLOADING',
] as const;
export type DroneState = typeof DRONE_STATES[number];

export const STATION_IDS = {
  CAPTAINS_CHAIR: 'captains_chair',
  REFINERY:       'refinery',
  FABRICATION:    'fabrication',
  UPGRADE_BENCH:  'upgrade_bench',
} as const;

export const UPGRADE_IDS = {
  DRONE_SPEED_1:    'drone_speed_1',
  DRONE_SPEED_2:    'drone_speed_2',
  MINING_LASER_1:   'mining_laser_1',
  DRONE_CAPACITY_1: 'drone_capacity_1',
  REFINERY_BOOST:   'refinery_boost',
  AUTO_ASSIGN:      'auto_assign',
} as const;
export type UpgradeId = typeof UPGRADE_IDS[keyof typeof UPGRADE_IDS];

// ── Carrier geometry constants — Uraga-class (flat flight deck at Y=5.7, twin hulls) ──
export const CARRIER = {
  // Legacy triangular-prism values (kept for deprecated buildToblerone only)
  R:           12,
  HL:          45,

  // Uraga flight deck: BoxGeometry(32, 1.4, 100) centred at Y=5
  // Top-of-deck surface Y = 5 + 0.7 = 5.7; drone sits ~0.5 above that
  RUNWAY_L_X:  -5,
  RUNWAY_L_Y:   6.4,   // on top of flight deck
  RUNWAY_R_X:   5,
  RUNWAY_R_Y:   6.4,

  // No runway tilt on a flat deck
  RUNWAY_L_TILT: 0,
  RUNWAY_R_TILT: 0,

  // Z range of the 100-unit deck (-50 … +50)
  BOW_Z:   -50,   // drone launch point (bow end)
  STERN_Z:  50,   // drone return point (stern end)

  // Hangar entry (stern, below deck surface)
  HANGAR_X: 0,
  HANGAR_Y: 4,

  // Legacy queue slot spacing (no longer used for positioning)
  SLOT_Z_START:   42,
  SLOT_Z_SPACING:  8,

  // ── Minigun launcher layout ─────────────────────────────────────────────
  // Up to 6 minigun units mounted under the keel, spaced along Z.
  // Each unit has 6 barrels in a ring. Drones fire instantly straight toward bow (-Z).
  STATION_COLS:       1,    // single column (one gun per index)
  STATION_COL_PITCH:  5,    // unused (single column)
  STATION_ROWS:       6,    // max 6 minigun units
  STATION_ROW_PITCH:  5,    // Z spacing between units (matches GUN_Z_SPACING in LaunchStation)
  STATION_Z_FIRST:   -18,   // Z of first (bow-most) unit (matches GUN_Z_FIRST in LaunchStation)
  MAX_STATIONS:       6,    // max minigun units
  DECK_Y:             6.4,  // top of deck surface (kept for other systems)
  ELEVATOR_BOTTOM_Y:  2.8,  // legacy (kept for compatibility)
} as const;

export const LAYER = {
  DEFAULT:       0,
  INTERIOR_WALL: 1,
  ASTEROID:      2,
  DRONE:         3,
  CARGO:         4,
} as const;

