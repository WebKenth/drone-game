/**
 * LaunchStation.ts — A single catapult pad on the super-carrier flight deck.
 *
 * Visual design is intentionally minimal: one pad mesh + one elevator platform.
 * With up to 77 simultaneous stations that is only ~154 total static meshes —
 * cheap. Status feedback comes from emissive colour changes on the pad material;
 * NO PointLights are used (they are the primary perf killer at scale).
 *
 * Position is computed from the station index using the grid constants in
 * CARRIER.STATION_COLS / STATION_COL_PITCH / STATION_ROWS / STATION_ROW_PITCH.
 *
 * States:
 *   IDLE      → pad dark, ready for the next drone
 *   ELEVATING → drone rising from below deck (blue emissive pulse)
 *   WARMUP    → engines spooling on pad (orange→white emissive)
 *   LAUNCHING → catapult fire (peak white emissive)
 *   COOLDOWN  → brief post-launch pause before accepting next drone
 */
import * as THREE from 'three';
import type { SceneManager } from '@/core/SceneManager';
import type { Drone }        from '@/entities/Drone';
import type { Asteroid }     from '@/entities/Asteroid';
import { CARRIER }           from '@/constants';

type StationState = 'IDLE' | 'ELEVATING' | 'WARMUP' | 'LAUNCHING' | 'COOLDOWN';

const COOLDOWN_DURATION = 0.5; // seconds before accepting next drone

export class LaunchStation {
  readonly index: number;

  /** World-space centre of the pad at deck level. */
  readonly padPos: THREE.Vector3;

  private state:        StationState = 'IDLE';
  private activeDrone:  Drone | null  = null;
  private cooldownTimer = 0;

  // ── Visuals ─────────────────────────────────────────────────────────────
  private readonly padMat:          THREE.MeshStandardMaterial;
  private readonly elevatorPlatform: THREE.Mesh;

  // ── Pre-cached launch positions (avoid allocations in assign()) ──────────
  private readonly belowPos: THREE.Vector3;
  private readonly bowPos:   THREE.Vector3;

  constructor(scene: SceneManager, index: number) {
    this.index = index;

    // ── Compute grid position from index ───────────────────────────────────
    const col    = index % CARRIER.STATION_COLS;
    const row    = Math.floor(index / CARRIER.STATION_COLS);
    const sx     = (col - (CARRIER.STATION_COLS - 1) / 2) * CARRIER.STATION_COL_PITCH;
    const sz     = CARRIER.STATION_Z_FIRST - row * CARRIER.STATION_ROW_PITCH;
    const deckY  = CARRIER.DECK_Y;

    this.padPos  = new THREE.Vector3(sx, deckY, sz);
    this.belowPos = new THREE.Vector3(sx, CARRIER.ELEVATOR_BOTTOM_Y, sz);
    this.bowPos   = new THREE.Vector3(sx, deckY, CARRIER.BOW_Z);

    const add = (o: THREE.Object3D) => scene.add('command', o);

    // ── Launch pad surface ─────────────────────────────────────────────────
    this.padMat = new THREE.MeshStandardMaterial({
      color:             0x0a1520,
      roughness:         0.7,
      metalness:         0.9,
      emissive:          new THREE.Color(0x000000),
      emissiveIntensity: 0,
    });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 4.2), this.padMat);
    pad.position.set(sx, deckY + 0.09, sz);
    add(pad);

    // ── Elevator platform ─────────────────────────────────────────────────
    const elevMat = new THREE.MeshStandardMaterial({
      color: 0x1a2a3a, roughness: 0.5, metalness: 1.0,
    });
    this.elevatorPlatform = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 0.18, 3.0), elevMat,
    );
    this.elevatorPlatform.position.set(sx, CARRIER.ELEVATOR_BOTTOM_Y, sz);
    add(this.elevatorPlatform);
  }

  // ── Public API ───────────────────────────────────────────────────────────

  get isIdle(): boolean {
    return this.state === 'IDLE';
  }

  /**
   * Assign a drone to this station and start the catapult sequence.
   * Drone will: elevate → warmup → launch → fly out to target.
   */
  assign(drone: Drone, target: Asteroid): void {
    this.state       = 'ELEVATING';
    this.activeDrone = drone;
    // Pass pre-cached positions — drone copies them internally (no alloc)
    drone.startLaunch(target, this.belowPos, this.padPos, this.bowPos);
  }

  // ── Per-frame update ─────────────────────────────────────────────────────

  update(delta: number): void {
    if (this.state === 'COOLDOWN') {
      this.cooldownTimer += delta;
      // Fade emissive back to black over the cooldown period
      this.padMat.emissiveIntensity = Math.max(
        0, this.padMat.emissiveIntensity - delta * 6,
      );
      if (this.cooldownTimer >= COOLDOWN_DURATION) {
        this.cooldownTimer         = 0;
        this.state                 = 'IDLE';
        this.padMat.emissiveIntensity = 0;
        this.elevatorPlatform.position.y = CARRIER.ELEVATOR_BOTTOM_Y;
      }
      return;
    }

    if (!this.activeDrone) return;

    const droneState = this.activeDrone.state;
    const now = Date.now();

    switch (droneState) {
      case 'ELEVATING': {
        this.state = 'ELEVATING';
        // Track elevator to drone's rising Y
        this.elevatorPlatform.position.y = this.activeDrone.position.y - 0.10;
        // Blue emissive pulse — "systems coming online"
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);
        this.padMat.emissive.setHex(0x2244aa);
        this.padMat.emissiveIntensity = 0.15 + pulse * 0.15;
        break;
      }
      case 'WARMUP': {
        this.state = 'WARMUP';
        this.elevatorPlatform.position.y = this.padPos.y - 0.10;
        // Orange pulse building to amber-white
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.010);
        this.padMat.emissive.setHex(0xff6600);
        this.padMat.emissiveIntensity = 0.3 + pulse * 0.5;
        break;
      }
      case 'LAUNCHING': {
        this.state = 'LAUNCHING';
        // Peak white flash
        this.padMat.emissive.setHex(0xaaccff);
        this.padMat.emissiveIntensity = 1.2;
        break;
      }
      default: {
        // Drone has left the pad → start cooldown
        this.state         = 'COOLDOWN';
        this.cooldownTimer = 0;
        this.activeDrone   = null;
        this.padMat.emissive.setHex(0x88aaff);
        this.padMat.emissiveIntensity = 0.8;
        break;
      }
    }
  }
}
