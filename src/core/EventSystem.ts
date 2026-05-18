/**
 * EventSystem — typed pub/sub event bus.
 * PERFORMANCE: Zero allocations in hot path when no listeners.
 */

export type EventMap = Record<string, unknown>;

type Listener<T> = (payload: T) => void;

export class EventSystem<TMap extends EventMap = EventMap> {
  private readonly listeners = new Map<keyof TMap, Set<Listener<unknown>>>();

  on<K extends keyof TMap>(event: K, listener: Listener<TMap[K]>): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    const set = this.listeners.get(event)!;
    set.add(listener as Listener<unknown>);
    return () => set.delete(listener as Listener<unknown>);
  }

  once<K extends keyof TMap>(event: K, listener: Listener<TMap[K]>): void {
    const unsub = this.on(event, (payload) => {
      listener(payload);
      unsub();
    });
  }

  emit<K extends keyof TMap>(event: K, payload: TMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const fn of set) fn(payload);
  }

  clear(): void {
    this.listeners.clear();
  }
}

// ---------------------------------------------------------------------------
// Global game event types
// ---------------------------------------------------------------------------
export interface GameEvents extends EventMap {
  'mode:switch':        { to: 'interior' | 'command' };
  'drone:launched':     { droneId: string };
  'drone:returned':     { droneId: string; ore: number };
  'drone:docked':       { droneId: string };
  'asteroid:depleted':  { asteroidId: string };
  'resource:changed':   { resource: string; value: number; delta: number };
  'upgrade:unlocked':   { upgradeId: string };
  'upgrade:purchased':  { upgradeId: string };
  'fabrication:start':  { recipeId: string; duration: number };
  'fabrication:done':   { recipeId: string };
  'refinery:tick':      { goopGained: number; refineryCount?: number };
  'refinery:added':     { count: number };
  'refinery:upgraded':  { index: number; level: number };
  'refinery:active':    { index: number };
  'refinery:idle':      { index: number; goopGained: number };
  'speech:queue':       { line: string; priority: number };
  'game:save':          Record<string, never>;
  'game:load':          Record<string, never>;
  'player:interact':    { stationId: string };
}

export const globalEvents = new EventSystem<GameEvents>();
