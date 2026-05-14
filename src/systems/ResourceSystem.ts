/**
 * ResourceSystem.ts — Simplified resource ledger.
 * rawOre: mined from asteroids by drones.
 * goop:   produced by refinery from rawOre; used to build drones.
 */
import { globalEvents } from '@/core/EventSystem';
import type { System }  from '@/types/System';

export type ResourceKey = 'rawOre' | 'goop';

export class ResourceSystem implements System {
  private readonly _res: Map<ResourceKey, number> = new Map([
    ['rawOre', 0],
    ['goop',   0],
  ]);

  get(key: ResourceKey): number {
    return this._res.get(key) ?? 0;
  }

  add(key: ResourceKey, amount: number): void {
    const prev = this.get(key);
    const next = Math.max(0, prev + amount);
    this._res.set(key, next);
    globalEvents.emit('resource:changed', { resource: key, value: next, delta: amount });
  }

  canAfford(costs: Partial<Record<ResourceKey, number>>): boolean {
    for (const [k, v] of Object.entries(costs) as Array<[ResourceKey, number]>) {
      if (this.get(k) < v) return false;
    }
    return true;
  }

  spend(costs: Partial<Record<ResourceKey, number>>): boolean {
    if (!this.canAfford(costs)) return false;
    for (const [k, v] of Object.entries(costs) as Array<[ResourceKey, number]>) {
      this.add(k, -v);
    }
    return true;
  }

  getAll(): Record<string, number> {
    return Object.fromEntries(this._res.entries());
  }

  loadFrom(data: Record<string, number>): void {
    for (const [k, v] of Object.entries(data)) {
      if (this._res.has(k as ResourceKey)) {
        this._res.set(k as ResourceKey, v);
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  update(_delta: number, _elapsed: number): void { /* event-driven */ }
}

