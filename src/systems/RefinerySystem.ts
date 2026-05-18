/**
 * RefinerySystem.ts — Converts rawOre → goop via per-building queue workers.
 *
 * Each refinery is an independent worker that:
 *   1. Waits idle until rawOre >= BATCH (10 ore).
 *   2. Claims exactly BATCH ore (serial — one claim per update pass).
 *   3. Spends PROCESS_TIME (1 s) converting it.
 *   4. Deposits BATCH * level * conversionRate goop and goes back to step 1.
 *
 * Build limit: MAX_REFINERIES (6). Once full, upgrades increase the level of
 * individual refineries (max level MAX_WORKER_LEVEL). Each level adds one
 * extra BATCH worth of goop output per cycle.
 */
import { globalEvents }       from '@/core/EventSystem';
import type { ResourceSystem } from './ResourceSystem';
import type { System }         from '@/types/System';
import { CONFIG }              from '@/config';

export const MAX_REFINERIES   = 6;
export const MAX_WORKER_LEVEL = 5;

const BATCH        = 10;   // ore consumed per processing cycle
const PROCESS_TIME = 1.0;  // seconds to convert one batch

export interface Worker {
  index:   number;
  level:   number;   // 1 = base; each upgrade adds +1 (max MAX_WORKER_LEVEL)
  timer:   number;
  active:  boolean;
}

export class RefinerySystem implements System {
  private workers: Worker[] = [];
  private readonly resources: ResourceSystem;

  constructor(resources: ResourceSystem) {
    this.resources = resources;
    // The game always starts with one refinery building
    this.addWorker();
  }

  // ── Build / upgrade API ───────────────────────────────────────────────

  /** Add one more refinery worker. Ignored if already at MAX_REFINERIES. */
  addRefinery(silent = false): void {
    if (this.workers.length >= MAX_REFINERIES) return;
    this.addWorker();
    if (!silent) globalEvents.emit('refinery:added', { count: this.workers.length });
  }

  /**
   * Upgrade the next refinery that isn't at max level yet.
   * Returns the index of the upgraded worker, or -1 if all are maxed.
   */
  upgradeNextRefinery(silent = false): number {
    const target = this.workers.find(w => w.level < MAX_WORKER_LEVEL);
    if (!target) return -1;
    target.level++;
    if (!silent) {
      globalEvents.emit('refinery:upgraded', { index: target.index, level: target.level });
    }
    return target.index;
  }

  /** True if more refineries can still be built. */
  get canBuildMore(): boolean {
    return this.workers.length < MAX_REFINERIES;
  }

  /** True if at least one refinery can still be upgraded. */
  get canUpgradeMore(): boolean {
    return this.workers.some(w => w.level < MAX_WORKER_LEVEL);
  }

  /** Index of the next worker to be upgraded (lowest level first). -1 if all maxed. */
  get nextUpgradeIndex(): number {
    return this.workers.find(w => w.level < MAX_WORKER_LEVEL)?.index ?? -1;
  }

  /** How many refineries are currently built. */
  get count(): number { return this.workers.length; }

  /** Snapshot of worker states for saving. */
  getWorkerLevels(): number[] {
    return this.workers.map(w => w.level);
  }

  /**
   * Restore worker levels from a saved array.
   * Called by SaveManager after workers have been added via restoreFromCounts.
   */
  restoreWorkerLevels(levels: number[]): void {
    for (let i = 0; i < levels.length && i < this.workers.length; i++) {
      this.workers[i]!.level = Math.max(1, Math.min(MAX_WORKER_LEVEL, levels[i]!));
    }
  }

  /** @deprecated — kept so old save reapply paths compile. */
  boostRate(_multiplier: number): void { this.addRefinery(); }

  // ── Update ────────────────────────────────────────────────────────────

  update(delta: number, _elapsed: number): void {
    // ── Step 1: advance all active workers ───────────────────────────────
    for (const w of this.workers) {
      if (!w.active) continue;
      w.timer += delta;
      if (w.timer >= PROCESS_TIME) {
        w.timer  = 0;
        w.active = false;
        // Output scales with level: level 1 = base batch, each extra level adds another batch
        const goop = BATCH * w.level * CONFIG.refineryConversionRate;
        this.resources.add('goop', goop);
        globalEvents.emit('refinery:tick',  { goopGained: goop, refineryCount: this.workers.length });
        globalEvents.emit('refinery:idle',  { index: w.index, goopGained: goop });
      }
    }

    // ── Step 2: feed idle workers serially ───────────────────────────────
    for (const w of this.workers) {
      if (w.active) continue;
      const available = this.resources.get('rawOre');
      if (available < BATCH) break;
      this.resources.add('rawOre', -BATCH);
      w.active = true;
      w.timer  = 0;
      globalEvents.emit('refinery:active', { index: w.index });
    }
  }

  private addWorker(): void {
    this.workers.push({ index: this.workers.length, level: 1, timer: 0, active: false });
  }
}
