/**
 * config.ts — Runtime-tunable game configuration.
 * Edit these values to balance the game without changing logic.
 */
export const CONFIG = {
  // ── World ────────────────────────────────────────────────────────────────
  asteroidCount:         200,
  asteroidBeltRadius:    1200,
  asteroidBeltWidth:     600,
  asteroidMinScale:      4,
  asteroidMaxScale:      30,

  // ── Player ───────────────────────────────────────────────────────────────
  playerWalkSpeed:       5,
  playerSprintMultiplier: 2.2,
  playerCapsuleRadius:   0.35,
  playerCapsuleHeight:   1.0,
  mouseSensitivity:      0.002,

  // ── Drone ────────────────────────────────────────────────────────────────
  droneBaseSpeed:        55,
  droneBaseMiningRate:   10,   // rawOre/sec
  droneBaseCapacity:     100,  // max rawOre per trip
  droneInitialCount:     1,
  droneGoopCost:         150,  // goop to build a new drone
  droneTaxiSpeed:        10,   // units/sec along runway

  // ── Refinery ─────────────────────────────────────────────────────────────
  refineryConversionRate: 0.5, // rawOre → goop (1 ore = 0.5 goop)
  refineryTickInterval:   2.0,  // seconds between ticks

  // ── Fabrication ──────────────────────────────────────────────────────────
  fabricationBaseTime:    15,   // seconds

  // ── UI ────────────────────────────────────────────────────────────────────
  hudUpdateInterval:      0.25, // seconds between HUD DOM updates

  // ── Camera transitions ────────────────────────────────────────────────────
  modeTransitionDuration: 1.2, // seconds

  // ── Audio ─────────────────────────────────────────────────────────────────
  masterVolume:           0.7,
  sfxVolume:              0.8,
  musicVolume:            0.35,

  // ── Speech ────────────────────────────────────────────────────────────────
  speechMinInterval:      3.0, // minimum seconds between AI lines
} as const;
