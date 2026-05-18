/**
 * Drone.ts — Mining drone: pure state machine, zero Three.js scene objects.
 *
 * All visual rendering is handled by InstancedDroneRenderer.
 * This class only owns game state, world-space position/quaternion, and timers.
 *
 * State machine:
 *   DOCKED     → invisible, waiting in hangar pool
 *   ELEVATING  → rising on elevator from below deck to pad surface
 *   WARMUP     → engines spooling (afterburner colour/scale fields animate)
 *   LAUNCHING  → catapult boost along deck to bow
 *   FLYING_OUT → Bézier flight from bow to asteroid
 *   MINING     → orbiting asteroid, laser active
 *   RETURNING  → Bézier flight back to stern
 *   LANDING    → diving below deck
 *   UNLOADING  → depositing ore → DOCKED
 */
import * as THREE from 'three';
import { Entity }            from './Entity';
import type { Asteroid }     from './Asteroid';
import { CARRIER, type DroneState } from '@/constants';
import { globalEvents }      from '@/core/EventSystem';
import { CONFIG }            from '@/config';

export interface DroneStats {
  speed:      number;
  miningRate: number; // rawOre/sec
  capacity:   number; // max rawOre per trip
}

// ── Timing constants ─────────────────────────────────────────────────────────
/** Speed (units/s) of the straight ballistic phase immediately after muzzle exit. */
const BULLET_SPEED          = 140;
/** How long (seconds) the drone flies straight before curving toward the asteroid. */
const BULLET_PHASE_DURATION = 0.35;

/** Arc-length-parameterised Δt/s for a cubic Bézier. */
function curveSpeed(curve: THREE.CubicBezierCurve3, speed: number): number {
  const pts = curve.getPoints(120);
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += pts[i]!.distanceTo(pts[i - 1]!);
  return len > 0 ? speed / len : 1;
}

const DRONE_NAMES = [
  'APEX','BOLT','CROW','DUSK','ECHO','FLUX','GRIT','HAZE','IRIS','JINX',
  'KITE','LARK','MIST','NOVA','ONYX','PIKE','QUAD','RAZE','SILO','TRON',
  'URAL','VEGA','WREN','XRAY','YOKE','ZERO','ARC','BIT','COG','DOT',
];
const _usedNames = new Set<string>();
function pickName(): string {
  const pool = DRONE_NAMES.filter(n => !_usedNames.has(n));
  const name = pool.length > 0
    ? pool[Math.floor(Math.random() * pool.length)]!
    : `UNIT-${Math.floor(Math.random() * 9000) + 1000}`;
  _usedNames.add(name);
  return name;
}

// ── Module-level scratch objects — avoid per-frame allocations ───────────────
const _dummy    = new THREE.Object3D();
const _tmpEuler = new THREE.Euler();
// Pre-computed "face bow" quaternion (yaw π — nose toward -Z)
const _FACE_BOW = (() => {
  _tmpEuler.set(0, Math.PI, 0);
  return new THREE.Quaternion().setFromEuler(_tmpEuler);
})();

export class Drone extends Entity {
  public  readonly callsign: string;
  public  state:    DroneState = 'DOCKED';
  public  oreAmount = 0;
  public  stats:    DroneStats;

  // ── Renderer data (read by InstancedDroneRenderer each frame) ────────────
  public readonly position         = new THREE.Vector3();
  public readonly quaternion       = new THREE.Quaternion();
  public          visualScale      = 1;
  public          visible          = false;
  // Afterburner cone — with AdditiveBlending: colour (0,0,0) = invisible
  public          afterburnerOpacity  = 0;
  public          afterburnerScaleXY  = 1;
  public          afterburnerScaleZ   = 1;
  public          afterburnerColorHex = 0xff6600;
  // Mining laser
  public          laserVisible        = false;
  public readonly laserEnd            = new THREE.Vector3();
  // Engine glow 0–1 (informational; may drive emissive tinting in renderer)
  public          engineGlow          = 0;

  // ── Private game state ──────────────────────────────────────────────────
  private target: Asteroid | null = null;

  private readonly stationPadPos   = new THREE.Vector3();

  private miningTimer    = 0;
  private miningOrbitAng = 0;
  private unloadTimer    = 0;
  private landTimer      = 0;

  private outCurve:         THREE.CubicBezierCurve3 | null = null;
  private retCurve:         THREE.CubicBezierCurve3 | null = null;
  private flightT           = 0;
  private flightDtPerS      = 0;
  private flyOutBoostTimer  = 0;
  /** Ballistic exit velocity (world units/s) — set at launch, zeroed when curve begins. */
  private readonly bulletVel = new THREE.Vector3();
  /** True while drone is in straight-line ballistic phase after tube exit. */
  private bulletPhase        = false;

  constructor(stats?: Partial<DroneStats>) {
    super('drone');
    this.callsign = pickName();
    this.stats = {
      speed:      stats?.speed      ?? CONFIG.droneBaseSpeed,
      miningRate: stats?.miningRate ?? CONFIG.droneBaseMiningRate,
      capacity:   stats?.capacity   ?? CONFIG.droneBaseCapacity,
    };
    // `mesh` is declared on Entity but intentionally unused here —
    // all visuals are owned by InstancedDroneRenderer.
  }

  // ── Public interface ────────────────────────────────────────────────────

  startLaunch(
    target:       Asteroid,
    belowDeckPos: THREE.Vector3,
    padPos:       THREE.Vector3,
    bowPos:       THREE.Vector3,
  ): void {
    // Legacy path — kept for any callers that still pass tube positions.
    // Delegates to fireDirect using padPos as the spawn position.
    void belowDeckPos; void bowPos;
    this.fireDirect(target, padPos);
  }

  /**
   * Instant launch — drone spawns at muzzlePos and immediately begins
   * the ballistic fly-out phase toward the target. No warmup, no elevating.
   */
  fireDirect(target: Asteroid, muzzlePos: THREE.Vector3): void {
    this.target    = target;
    this.oreAmount = 0;
    this.stationPadPos.copy(muzzlePos);

    this.position.copy(muzzlePos);
    this.quaternion.copy(_FACE_BOW);
    this.visualScale        = 1;
    this.visible            = true;
    this.afterburnerOpacity = 0;
    this.engineGlow         = 1.0;

    globalEvents.emit('drone:launched', { droneId: this.id });
    this.beginFlyOut();
  }

  // ── Per-frame update ────────────────────────────────────────────────────

  update(delta: number): void {
    switch (this.state) {
      case 'DOCKED':     this.updateDocked();          break;
      case 'FLYING_OUT': this.updateFlyOut(delta);     break;
      case 'MINING':     this.updateMining(delta);     break;
      case 'RETURNING':  this.updateReturn(delta);     break;
      case 'LANDING':    this.updateLanding(delta);    break;
      case 'UNLOADING':  this.updateUnload(delta);     break;
      // Legacy states — safe no-ops if somehow reached
      case 'ELEVATING':
      case 'WARMUP':
      case 'LAUNCHING':
        this.beginFlyOut();
        break;
    }
  }

  // ── State handlers ──────────────────────────────────────────────────────

  private updateDocked(): void {
    this.visible            = false;
    this.laserVisible       = false;
    this.afterburnerOpacity = 0;
    this.engineGlow         = 0;
  }

  private updateFlyOut(delta: number): void {
    this.flyOutBoostTimer += delta;

    if (this.bulletPhase) {
      // Straight-line ballistic — full speed along tube exit direction.
      this.position.addScaledVector(this.bulletVel, delta);
      // Keep facing along bullet direction
      _dummy.position.copy(this.position);
      _dummy.lookAt(this.position.clone().add(this.bulletVel));
      this.quaternion.copy(_dummy.quaternion);
      this.visible = true;
      this.engineGlow = 1.0;

      // Switch to Bézier once we've cleared the ship (~20 units from tube exit)
      if (this.flyOutBoostTimer >= BULLET_PHASE_DURATION) {
        this.bulletPhase = false;
        this.buildOutCurve();
      }
      return;
    }

    if (!this.outCurve) return;
    this.flightT = Math.min(1, this.flightT + this.flightDtPerS * delta);
    this.followCurve(this.outCurve, this.flightT);
    this.engineGlow = 0.6;

    if (this.flightT >= 1) { this.flightT = 0; this.state = 'MINING'; }
  }

  private updateMining(delta: number): void {
    if (!this.target?.alive) { this.beginReturn(); return; }

    const ap = this.target.mesh.position;
    const r  = ((this.target.mesh as THREE.Mesh).geometry.boundingSphere?.radius ?? 8) + 5;

    this.miningOrbitAng += delta * 0.55;
    this.position.set(
      ap.x + Math.cos(this.miningOrbitAng) * r,
      ap.y + 2,
      ap.z + Math.sin(this.miningOrbitAng) * r,
    );
    _dummy.position.copy(this.position);
    _dummy.lookAt(ap);
    this.quaternion.copy(_dummy.quaternion);

    this.visible            = true;
    this.laserVisible       = true;
    this.laserEnd.copy(ap);
    this.afterburnerOpacity = 0;
    this.engineGlow         = 0.35;

    this.miningTimer += delta;
    if (this.miningTimer >= 1) {
      this.miningTimer -= 1;
      const mined  = Math.min(this.stats.miningRate, this.stats.capacity - this.oreAmount);
      const actual = this.target.mine(mined);
      this.oreAmount += actual * this.target.oreMultiplier;
    }
    if (this.oreAmount >= this.stats.capacity) this.beginReturn();
  }

  private updateReturn(delta: number): void {
    if (!this.retCurve) return;
    this.laserVisible = false;
    this.flightT = Math.min(1, this.flightT + this.flightDtPerS * delta);
    this.followCurve(this.retCurve, this.flightT);
    this.engineGlow = 0.3;
    if (this.flightT >= 1) {
      this.flightT   = 0;
      this.state     = 'LANDING';
      this.landTimer = 0;
    }
  }

  private updateLanding(delta: number): void {
    this.landTimer += delta;
    const p = Math.min(1, this.landTimer / 0.85);
    this.position.y -= delta * 7 * (1 + p);
    this.visualScale = 1 - p * 0.65;
    this.engineGlow  = 0;
    if (this.landTimer >= 0.85) {
      this.visible     = false;
      this.visualScale = 1;
      this.unloadTimer = 0;
      this.state       = 'UNLOADING';
    }
  }

  private updateUnload(delta: number): void {
    this.unloadTimer += delta;
    if (this.unloadTimer >= 1.4) {
      globalEvents.emit('drone:returned', { droneId: this.id, ore: this.oreAmount });
      this.oreAmount = 0;
      this.state     = 'DOCKED';
    }
  }

  // ── Private helpers ─────────────────────────────────────────────────────

  private beginFlyOut(): void {
    if (!this.target) { this.state = 'DOCKED'; return; }

    // Fire straight toward the bow (-Z) at full speed — minigun fires forward.
    this.bulletVel.set(0, 0, -1).multiplyScalar(BULLET_SPEED);
    this.bulletPhase      = true;
    this.flyOutBoostTimer = 0;
    this.outCurve         = null;
    this.flightT          = 0;
    this.state            = 'FLYING_OUT';
  }

  /** Build the Bézier curve from current position to target — called after ballistic phase. */
  private buildOutCurve(): void {
    if (!this.target) { this.state = 'DOCKED'; return; }
    const p0 = this.position.clone();
    const p3 = this.target.mesh.position.clone();
    const d  = p0.distanceTo(p3);
    // Entry tangent matches current velocity direction
    const entryDir = this.bulletVel.clone().normalize();
    const p1 = p0.clone().addScaledVector(entryDir, d * 0.3);
    const p2 = p3.clone().add(new THREE.Vector3(0, d * 0.1, 0));
    this.outCurve     = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
    this.flightT      = 0;
    this.flightDtPerS = curveSpeed(this.outCurve, this.stats.speed);
  }

  private beginReturn(): void {
    this.laserVisible = false;
    const p0 = this.position.clone();
    const p3 = new THREE.Vector3(CARRIER.HANGAR_X, CARRIER.HANGAR_Y, CARRIER.STERN_Z);
    const d  = p0.distanceTo(p3);
    const p1 = p0.clone().add(new THREE.Vector3(0, d * 0.28, 0));
    const p2 = p3.clone().add(new THREE.Vector3(0, d * 0.08, d * 0.22));
    this.retCurve     = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
    this.flightT      = 0;
    this.flightDtPerS = curveSpeed(this.retCurve, this.stats.speed);
    this.target       = null;
    this.state        = 'RETURNING';
  }

  private followCurve(curve: THREE.CubicBezierCurve3, t: number): void {
    const pt  = curve.getPoint(t);
    const tan = curve.getTangent(Math.min(t + 0.01, 1)).normalize();
    this.position.copy(pt);
    this.visualScale = 1;
    this.visible     = true;
    if (tan.lengthSq() > 0.001) {
      _dummy.position.copy(pt);
      _dummy.lookAt(pt.clone().add(tan));
      this.quaternion.copy(_dummy.quaternion);
    }
  }

  onRemove(): void {
    // No Three.js objects owned — InstancedDroneRenderer handles all visuals.
  }
}
