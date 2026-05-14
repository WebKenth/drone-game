/**
 * FabricationSystem.ts — Blueprint queue with real-time progress.
 * Recipes unlocked by UpgradeSystem; each recipe produces an item.
 */
import { globalEvents }    from '@/core/EventSystem';
import type { ResourceSystem } from './ResourceSystem';
import type { UpgradeSystem }  from './UpgradeSystem';
import type { System }     from '@/types/System';
import type { FabricationRecipe } from '@/types/System';

export class FabricationSystem implements System {
  private queue:    FabricationRecipe[] = [];
  private active:   FabricationRecipe | null = null;
  private progress  = 0; // 0–1
  private readonly resources: ResourceSystem;
  private readonly upgrades:  UpgradeSystem;

  public readonly recipes: FabricationRecipe[] = [
    {
      id: 'laser_array',
      name: 'Laser Array',
      description: 'Fabricates a mining laser array for drone upgrade.',
      costs: { goop: 120, energy: 20 },
      durationSeconds: 30,
      unlockUpgradeId: 'mining_laser_1',
    },
    {
      id: 'cargo_hold',
      name: 'Cargo Hold Mk I',
      description: 'Expanded ore storage for drones.',
      costs: { goop: 150 },
      durationSeconds: 25,
      unlockUpgradeId: 'drone_capacity_1',
    },
    {
      id: 'thruster_mk1',
      name: 'Thruster Mk I',
      description: 'Boosts drone travel speed.',
      costs: { goop: 80 },
      durationSeconds: 20,
      unlockUpgradeId: 'drone_speed_1',
    },
  ];

  constructor(resources: ResourceSystem, upgrades: UpgradeSystem) {
    this.resources = resources;
    this.upgrades  = upgrades;
  }

  enqueue(recipeId: string): boolean {
    const recipe = this.recipes.find(r => r.id === recipeId);
    if (!recipe) return false;
    if (!this.resources.spend(recipe.costs as Record<string, number>)) return false;
    this.queue.push(recipe);
    globalEvents.emit('fabrication:start', { recipeId, duration: recipe.durationSeconds });
    return true;
  }

  getProgress(): number { return this.progress; }
  getCurrent():  FabricationRecipe | null { return this.active; }
  getQueue():    FabricationRecipe[] { return this.queue; }

  update(delta: number, _elapsed: number): void {
    if (!this.active) {
      if (this.queue.length > 0) {
        this.active   = this.queue.shift()!;
        this.progress = 0;
      }
      return;
    }

    this.progress += delta / this.active.durationSeconds;
    if (this.progress >= 1) {
      const done = this.active;
      this.active   = null;
      this.progress = 0;
      globalEvents.emit('fabrication:done', { recipeId: done.id });

      if (done.unlockUpgradeId) {
        globalEvents.emit('upgrade:unlocked', { upgradeId: done.unlockUpgradeId });
      }
    }
  }
}
