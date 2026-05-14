/**
 * DroneFleetManager.ts — Drone pool, launch station management, and dispatch queue.
 *
 * Architecture:
 *   • Drones live in a pool (allDrones[]).  When DOCKED they're invisible in the hangar.
 *   • Up to CARRIER.MAX_STATIONS (77) LaunchStations can be built on the flight deck.
 *   • queueLaunch(asteroid) appends a target to pendingQueue.
 *   • Each frame: idle stations + DOCKED drones are matched to pending targets.
 *   • Returning drones deposit ore and go back to DOCKED, completing the cycle.
 *   • InstancedDroneRenderer renders the entire fleet in 2 draw calls — no per-drone meshes.
 */
import { Drone }                   from '@/entities/Drone';
import { LaunchStation }           from './LaunchStation';
import { InstancedDroneRenderer }  from './InstancedDroneRenderer';
import type { Asteroid }           from '@/entities/Asteroid';
import type { SceneManager }       from '@/core/SceneManager';
import type { ResourceSystem }     from './ResourceSystem';
import { globalEvents }            from '@/core/EventSystem';
import { CONFIG }                  from '@/config';
import { CARRIER }                 from '@/constants';
import type { System }             from '@/types/System';

export class DroneFleetManager implements System {
  private readonly scene:     SceneManager;
  private readonly resources: ResourceSystem;
  private readonly renderer:  InstancedDroneRenderer;

  /** All drones ever built. DOCKED = in hangar pool (hidden). */
  public readonly allDrones: Drone[] = [];

  /** Built launch stations (max 4). */
  public readonly stations: LaunchStation[] = [];

  /** Pending launch targets. Consumed by idle stations each frame. */
  private readonly pendingQueue: Asteroid[] = [];

  /** Asteroids known to CommandMode (for auto-assign). */
  public asteroids: Asteroid[] = [];

  constructor(scene: SceneManager, resources: ResourceSystem) {
    this.scene     = scene;
    this.resources = resources;
    this.renderer  = new InstancedDroneRenderer(scene);

    // Start with one launch station
    this.addStation();

    // Returning drones deposit ore
    globalEvents.on('drone:returned', ({ ore }) => {
      this.resources.add('rawOre', ore);
    });
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /** Build a new launch station (up to CARRIER.MAX_STATIONS). Returns false when full. */
  addStation(): boolean {
    if (this.stations.length >= CARRIER.MAX_STATIONS) return false;
    this.stations.push(new LaunchStation(this.scene, this.stations.length));
    globalEvents.emit('station:built', { index: this.stations.length - 1 });
    return true;
  }

  get stationCount(): number { return this.stations.length; }
  get stationMax(): number   { return CARRIER.MAX_STATIONS; }

  /** Build a new drone (free — cost deducted upstream by UpgradeSystem). */
  addDrone(): void {
    this.allDrones.push(new Drone());
    globalEvents.emit('drone:purchased', {});
  }

  /** Queue a launch at the given asteroid target.
   * Each pending entry claims one DOCKED drone — rejects if no unclaimed drones remain.
   */
  queueLaunch(asteroid: Asteroid): boolean {
    const dockedCount = this.allDrones.filter(d => d.state === 'DOCKED').length;
    if (this.pendingQueue.length >= dockedCount) return false; // no free drone to claim
    this.pendingQueue.push(asteroid);
    return true;
  }

  /** Backward-compatible alias — queues one launch per call. */
  launchAtAsteroid(asteroid: Asteroid): boolean {
    return this.queueLaunch(asteroid);
  }

  get pendingCount(): number { return this.pendingQueue.length; }
  get droneCount(): number   { return this.allDrones.length; }

  get activeDroneCount(): number {
    return this.allDrones.filter(d =>
      d.state === 'FLYING_OUT' || d.state === 'MINING' || d.state === 'RETURNING',
    ).length;
  }

  upgradeAll(stat: keyof Drone['stats'], multiplier: number): void {
    this.allDrones.forEach(d => { (d.stats[stat] as number) *= multiplier; });
  }

  /**
   * Rebuild the fleet to exactly `count` drones — used on save-load.
   * Existing drones are removed; new DOCKED drones are created.
   */
  restoreToCount(count: number): void {
    for (const d of this.allDrones) d.onRemove();
    this.allDrones.length    = 0;
    this.pendingQueue.length = 0;
    for (let i = 0; i < count; i++) {
      this.allDrones.push(new Drone());
    }
  }

  /**
   * Rebuild stations to exactly `count` — used on save-load.
   * Station 0 is always built by the constructor, so we only need to add more.
   */
  restoreStationCount(count: number): void {
    while (this.stations.length < count) {
      if (!this.addStation()) break;
    }
  }

  // ── System update ─────────────────────────────────────────────────────────

  update(delta: number, _elapsed: number): void {
    // ── Dispatch pending targets to idle stations ─────────────────────────
    for (const station of this.stations) {
      if (!station.isIdle || this.pendingQueue.length === 0) continue;

      // Find a DOCKED (available) drone
      const drone = this.allDrones.find(d => d.state === 'DOCKED');
      if (!drone) break; // no drones ready — wait

      // Pop next alive target (skip dead asteroids)
      let target: Asteroid | undefined;
      while (this.pendingQueue.length > 0) {
        const candidate = this.pendingQueue.shift()!;
        if (candidate.alive) { target = candidate; break; }
      }
      if (!target) break;

      station.assign(drone, target);
    }

    for (const station of this.stations) station.update(delta);
    for (const drone   of this.allDrones)  drone.update(delta);

    // Sync all drone visual data to the InstancedMesh in 2 draw calls
    this.renderer.update(this.allDrones);
  }
}

