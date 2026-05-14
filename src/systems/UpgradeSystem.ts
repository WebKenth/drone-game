/**
 * UpgradeSystem.ts — Defines and tracks the upgrade tree.
 * Purchases deduct resources and fire 'upgrade:purchased'.
 */
import { globalEvents }    from '@/core/EventSystem';
import type { ResourceSystem } from './ResourceSystem';
import type { System }     from '@/types/System';
import { UPGRADE_IDS }     from '@/constants';
import type { UpgradeDefinition } from '@/types/System';
import type { Game }       from '@/core/Game';

export class UpgradeSystem implements System {
  private readonly purchased = new Set<string>();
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
    def.onPurchase(game);
    globalEvents.emit('upgrade:purchased', { upgradeId: id });
    return true;
  }

  getUnlocked(): string[] {
    return [...this.purchased];
  }

  loadUnlocked(ids: string[]): void {
    ids.forEach(id => this.purchased.add(id));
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
        name: '⚗️ Refinery Overhaul',
        description: 'Increase refinery yield by +10%. Each unit of raw ore produces more goop.',
        costs: { goop: 450 },
        onPurchase: (g) => {
          g.refinery.boostRate(2);
          this.purchased.delete('refinery_efficiency');
        },
      },
      {
        id: 'ai_core',
        name: '🤖 AI Core',
        description: 'Install an autonomous launch AI. Drones auto-dispatch to any targeted asteroid without manual input.',
        costs: { goop: 1000 },
        onPurchase: (g) => {
          g.commandMode.aiCoreActive = true;
          // One-time purchase — stays in purchased set
        },
      },
      {
        id: 'build_launch_station',
        name: '🚀 Construct Launch Station',
        description: 'Build an additional catapult station on the flight deck. Stack up to 77 for simultaneous mass-launches.',
        costs: { goop: 1200 },
        onPurchase: (g) => {
          const added = g.drones.addStation();
          if (!added) {
            // Already at cap — refund the cost
            g.resources.add('goop', 1200);
          }
          // Always allow re-purchasing to build all stations
          this.purchased.delete('build_launch_station');
        },
      },
    ];
  }
}
