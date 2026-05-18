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

/** Returns fire interval in seconds for a given barrel count.
 *  1 barrel → 0.55 s (slow single-shot feel)
 *  6 barrels → 0.05 s (minigun spew)
 *  Interpolated exponentially so every upgrade feels meaningful.
 */
export function shotIntervalForBarrels(barrelCount: number): number {
  const MIN_INTERVAL = 0.05; // 6 barrels
  const MAX_INTERVAL = 0.55; // 1 barrel
  const t = Math.max(0, Math.min(1, (barrelCount - 1) / 5)); // 0..1
  // Exponential ease: fast curve so mid-upgrades feel punchy
  return MAX_INTERVAL * Math.pow(MIN_INTERVAL / MAX_INTERVAL, t);
}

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

  /** Accumulated time since last shot fired — rate-limits the dispatch loop. */
  private shotTimer = 0;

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

  /**
   * First call: creates the single gun (1 barrel).
   * Subsequent calls: add one barrel to the existing gun (up to 6).
   */
  addStation(): boolean {
    if (this.stations.length === 0) {
      this.stations.push(new LaunchStation(this.scene, 0));
      globalEvents.emit('station:built', { index: 0 });
      return true;
    }
    // Single gun — add a barrel instead of a new station
    const gun = this.stations[0]!;
    const added = gun.addBarrel();
    if (added) globalEvents.emit('station:built', { index: gun.barrelCount - 1 });
    return added;
  }

  /** Barrel count on the single gun (1–6). */
  get stationCount(): number { return this.stations[0]?.barrelCount ?? 0; }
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
    // ── Dispatch pending targets to the gun — rate-limited ────────────────
    // One drone fires per interval tick; interval shrinks as barrels increase.
    const gun = this.stations[0];
    if (gun && this.pendingQueue.length > 0) {
      this.shotTimer += delta;
      const interval = shotIntervalForBarrels(gun.barrelCount);
      while (this.shotTimer >= interval && this.pendingQueue.length > 0) {
        this.shotTimer -= interval;
        const drone = this.allDrones.find(d => d.state === 'DOCKED');
        if (!drone) break;
        let target: Asteroid | undefined;
        while (this.pendingQueue.length > 0) {
          const candidate = this.pendingQueue.shift()!;
          if (candidate.alive) { target = candidate; break; }
        }
        if (!target) break;
        gun.assign(drone, target);
      }
    } else {
      // Bleed the timer down when queue is empty so it doesn't pre-fire on refill
      this.shotTimer = 0;
    }

    for (const station of this.stations) station.update(delta);
    for (const drone   of this.allDrones)  drone.update(delta);

    // Sync all drone visual data to the InstancedMesh in 2 draw calls
    this.renderer.update(this.allDrones);
  }
}

