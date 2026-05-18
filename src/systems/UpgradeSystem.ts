/**
 * UpgradeSystem.ts — Defines and tracks the upgrade tree.
 * Purchases deduct resources and fire 'upgrade:purchased'.
 */
import { globalEvents }    from '@/core/EventSystem';
import type { ResourceSystem } from './ResourceSystem';
import type { System }     from '@/types/System';
import { UPGRADE_IDS, CARRIER }     from '@/constants';
import type { UpgradeDefinition } from '@/types/System';
import type { Game }       from '@/core/Game';

export class UpgradeSystem implements System {
  private readonly purchased = new Set<string>();
  /** Purchase count per upgrade id — increments on every purchase including repeatable ones. */
  private readonly purchaseCounts = new Map<string, number>();
  private readonly resources: ResourceSystem;
  public  definitions: UpgradeDefinition[] = [];

  constructor(resources: ResourceSystem) {
    this.resources   = resources;
    this.definitions = this.buildTree();
  }

  isPurchased(id: string): boolean {
    return this.purchased.has(id);
  }

  available(): UpgradeDefinition[] {
    return this.definitions.filter(d => {
      if (this.purchased.has(d.id)) return false;
      return (d.requires ?? []).every(req => this.purchased.has(req));
    });
  }

  purchase(id: string, game: Game): boolean {
    const def = this.definitions.find(d => d.id === id);
    if (!def) return false;
    if (!this.resources.spend(def.costs as Record<string, number>)) return false;
    this.purchased.add(id);
    this.purchaseCounts.set(id, (this.purchaseCounts.get(id) ?? 0) + 1);
    def.onPurchase(game);
    globalEvents.emit('upgrade:purchased', { upgradeId: id });
    return true;
  }

  /** How many times a given upgrade has been purchased. */
  getPurchaseCount(id: string): number {
    return this.purchaseCounts.get(id) ?? 0;
  }

  getUnlocked(): string[] {
    return [...this.purchased];
  }

  /** Returns a plain object mapping upgrade id → purchase count. Used for saving. */
  getPurchaseCounts(): Record<string, number> {
    return Object.fromEntries(this.purchaseCounts);
  }

  /**
   * Restore upgrade state from saved purchase counts.
   * Replays each upgrade's onPurchase exactly N times with no cost deduction
   * and no 'upgrade:purchased' events (silent restore).
   * Handles both repeatable upgrades (re-enabled mid-replay) and one-shots.
   */
  restoreFromCounts(counts: Record<string, number>, game: Game): void {
    for (const [id, count] of Object.entries(counts)) {
      if (!count || count <= 0) continue;
      const def = this.definitions.find(d => d.id === id);
      if (!def) continue;
      for (let i = 0; i < count; i++) {
        // Add to purchased so the def can delete it (repeatable) or keep it (one-shot)
        this.purchased.add(id);
        this.purchaseCounts.set(id, (this.purchaseCounts.get(id) ?? 0) + 1);
        def.onPurchase(game);
        // After onPurchase, repeatable upgrades will have deleted themselves —
        // that's fine, the loop keeps going for the next iteration.
      }
    }
  }

  loadUnlocked(ids: string[], game?: Game): void {
    ids.forEach(id => {
      this.purchased.add(id);
      if (game) {
        const def = this.definitions.find(d => d.id === id);
        if (def?.reapplyOnLoad) def.onPurchase(game);
      }
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  update(_delta: number, _elapsed: number): void { /* event-driven */ }

  private buildTree(): UpgradeDefinition[] {
    return [
      {
        id: 'fabricate_drone',
        name: '⬡ Fabricate Drone',
        description: 'Build and deploy a new mining drone to the runway queue.',
        costs: { goop: 150 },
        onPurchase: (g) => {
          // purchase() already spent the goop — call addDrone() which is free
          g.drones.addDrone();
          // Allow re-purchasing immediately
          this.purchased.delete('fabricate_drone');
        },
      },
      {
        id: 'mining_laser_upgrade',
        name: '⚡ Mining Laser Upgrade',
        description: 'Upgrade all drone lasers. +10% mining rate per purchase.',
        costs: { goop: 500 },
        onPurchase: (g) => {
          g.drones.upgradeAll('miningRate', 1.1);
          this.purchased.delete('mining_laser_upgrade');
        },
      },
      {
        id: 'flight_speed_upgrade',
        name: '🚀 Thruster Overcharge',
        description: 'Boost all drone flight speed by 20%. Faster transit, faster returns.',
        costs: { goop: 400 },
        onPurchase: (g) => {
          g.drones.upgradeAll('speed', 1.2);
          this.purchased.delete('flight_speed_upgrade');
        },
      },
      {
        id: 'cargo_capacity_upgrade',
        name: '📦 Expanded Ore Bay',
        description: 'Increase all drone cargo capacity by 25%. More ore per trip.',
        costs: { goop: 600 },
        onPurchase: (g) => {
          g.drones.upgradeAll('capacity', 1.25);
          this.purchased.delete('cargo_capacity_upgrade');
        },
      },
      {
        id: 'refinery_efficiency',
        name: (g) => g.refinery.canBuildMore
          ? '⚗️ Build Refinery'
          : `⬆ Upgrade Refinery #${g.refinery.nextUpgradeIndex + 1}`,
        description: (g) => {
          if (g.refinery.canBuildMore) {
            return `Construct refinery #${g.refinery.count + 1} on the carrier deck. `
              + `Each refinery processes 10 ore/s independently.`;
          }
          const idx = g.refinery.nextUpgradeIndex;
          if (idx === -1) return 'All refineries are fully upgraded.';
          return `Upgrade refinery #${idx + 1} to the next level. `
            + `Higher levels produce more goop per cycle.`;
        },
        costs: { goop: 450 },
        onPurchase: (g) => {
          if (g.refinery.canBuildMore) {
            g.refinery.addRefinery(g.isRestoring);
            g.commandMode.addRefineryBuilding();
          } else {
            const idx = g.refinery.upgradeNextRefinery(g.isRestoring);
            if (idx !== -1) g.commandMode.upgradeRefineryBuilding(idx);
          }
          // Re-enable unless every refinery is at max level and the cap is full
          if (g.refinery.canBuildMore || g.refinery.canUpgradeMore) {
            this.purchased.delete('refinery_efficiency');
          }
        },
      },
      {
        id: 'ai_core',
        name: '🤖 AI Core',
        description: 'Install an autonomous launch AI. Drones auto-dispatch to any targeted asteroid without manual input.',
        costs: { goop: 1000 },
        reapplyOnLoad: true,
        onPurchase: (g) => {
          g.commandMode.aiCoreActive = true;
          // One-time purchase — stays in purchased set
        },
      },
      {
        id: 'build_launch_station',
        name: '🔫 Additional Launch Barrel',
        description: 'Mount another minigun barrel cluster under the keel. Each unit fires drones instantly. Stack up to 6 for simultaneous mass-launches.',
        costs: { goop: 1200 },
        onPurchase: (g) => {
          const added = g.drones.addStation();
          if (!added) {
            // Already at 6 barrels — refund and do NOT re-enable
            g.resources.add('goop', 1200);
            return;
          }
          // Under cap — allow purchasing again for the next barrel
          if (g.drones.stationCount < CARRIER.MAX_STATIONS) {
            this.purchased.delete('build_launch_station');
          }
        },
      },
      {
        id: 'ai_auto_target',
        name: '🎯 AI Auto-Targeting',
        description: 'Install autonomous targeting AI. Drones are spread evenly around the asteroid belt — no manual targeting needed.',
        costs: { goop: 2000 },
        requires: ['ai_core'],
        reapplyOnLoad: true,
        onPurchase: (g) => {
          g.commandMode.aiTargetActive = true;
          // One-time purchase — stays in purchased set
        },
      },
    ];
  }
}
