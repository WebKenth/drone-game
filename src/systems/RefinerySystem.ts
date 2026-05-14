/**
 * RefinerySystem.ts — Converts rawOre → fabrication goop over time.
 */
import { globalEvents }    from '@/core/EventSystem';
import type { ResourceSystem } from './ResourceSystem';
import type { System }     from '@/types/System';
import { CONFIG }          from '@/config';

export class RefinerySystem implements System {
  private timer = 0;
  private interval: number;
  private speedMultiplier = 1;
  private readonly resources: ResourceSystem;

  constructor(resources: ResourceSystem) {
    this.resources = resources;
    this.interval  = CONFIG.refineryTickInterval;
  }

  boostRate(multiplier: number): void {
    this.speedMultiplier *= multiplier;
    this.interval = CONFIG.refineryTickInterval / this.speedMultiplier;
  }

  update(delta: number, _elapsed: number): void {
    const rawOre = this.resources.get('rawOre');
    if (rawOre <= 0) return;

    this.timer += delta;
    if (this.timer < this.interval) return;
    this.timer = 0;

    const batch = Math.min(rawOre, 20 * this.speedMultiplier);
    this.resources.add('rawOre', -batch);
    const goop = batch * CONFIG.refineryConversionRate;
    this.resources.add('goop', goop);

    globalEvents.emit('refinery:tick', { goopGained: goop });
  }
}

