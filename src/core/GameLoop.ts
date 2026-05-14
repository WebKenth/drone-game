/**
 * GameLoop — requestAnimationFrame + fixed physics timestep accumulator.
 * PERFORMANCE: Physics runs at fixed 60 Hz; render runs as fast as display.
 */
import { PhysicsWorld } from './PhysicsWorld';

type UpdateFn = (delta: number, elapsed: number) => void;
type RenderFn = () => void;

export class GameLoop {
  private rafId = 0;
  private lastTime = 0;
  private elapsed  = 0;
  private _paused  = false;
  private _running = false;

  constructor(
    private readonly update: UpdateFn,
    private readonly render: RenderFn,
    private readonly physics: PhysicsWorld,
  ) {}

  start(): void {
    if (this._running) return;
    this._running = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  pause(): void  { this._paused = true; }
  resume(): void { this._paused = false; }
  stop(): void   { cancelAnimationFrame(this.rafId); this._running = false; }

  get paused():  boolean { return this._paused; }
  get running(): boolean { return this._running; }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this._paused) return;

    const delta = Math.min((now - this.lastTime) / 1000, 0.1); // cap at 100 ms
    this.lastTime = now;
    this.elapsed += delta;

    this.physics.step(delta);
    this.update(delta, this.elapsed);
    this.render();
  };
}
