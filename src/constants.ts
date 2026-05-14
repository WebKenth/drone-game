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
  'ELEVATING',  // rising on elevator from below deck
  'WARMUP',     // on catapult pad, engines spooling up
  'LAUNCHING',  // catapult boost — blasting down the deck to the bow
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

  // ── Launch station catapult pads — grid layout ──────────────────────────
  // Stations are arranged in a grid across the bow half of the flight deck.
  //   Columns: STATION_COLS across X, centred on 0, spaced STATION_COL_PITCH apart.
  //   Rows:    STATION_ROWS along -Z (bow direction), starting at STATION_Z_FIRST.
  // Given station index i:
  //   col = i % STATION_COLS
  //   row = Math.floor(i / STATION_COLS)
  //   x   = (col - (STATION_COLS-1)/2) * STATION_COL_PITCH
  //   z   = STATION_Z_FIRST - row * STATION_ROW_PITCH
  STATION_COLS:       7,    // stations per row   (X span: -12..+12)
  STATION_COL_PITCH:  4,    // horizontal spacing (units)
  STATION_ROWS:      11,    // rows toward bow    (Z span: -5..-45)
  STATION_ROW_PITCH:  4,    // row-to-row depth spacing
  STATION_Z_FIRST:   -5,    // Z of the stern-most row (closest to island)
  MAX_STATIONS:      77,    // STATION_COLS × STATION_ROWS
  DECK_Y:             6.4,  // top of deck surface (same as RUNWAY_L_Y)
  ELEVATOR_BOTTOM_Y:  2.8,  // drone hidden below deck bottom (~4.3)
} as const;

export const LAYER = {
  DEFAULT:       0,
  INTERIOR_WALL: 1,
  ASTEROID:      2,
  DRONE:         3,
  CARGO:         4,
} as const;

