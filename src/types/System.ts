/**
 * Global TypeScript interfaces and type definitions.
 */

import type { Game } from '@/core/Game';

// ── Shared interface for all ECS-light systems ────────────────────────────
export interface System {
  update(delta: number, elapsed: number): void;
}

// ── Upgrade tree node ────────────────────────────────────────────────────
export interface UpgradeDefinition {
  id: string;
  /** Static string or a function that returns a context-aware label. */
  name: string | ((game: Game) => string);
  /** Static string or a function that returns a context-aware description. */
  description: string | ((game: Game) => string);
  costs: Partial<Record<string, number>>;
  requires?: string[];
  maxLevel?: number;
  /** Called when purchased — mutates game state */
  onPurchase(game: Game): void;
  /** If true, onPurchase is re-called on save load to restore persistent effects */
  reapplyOnLoad?: boolean;
}

// ── Fabrication recipe ────────────────────────────────────────────────────
export interface FabricationRecipe {
  id: string;
  name: string;
  description: string;
  costs: Partial<Record<string, number>>;
  durationSeconds: number;
  unlockUpgradeId?: string;
}

// ── Serialized save data ──────────────────────────────────────────────────
export interface SaveData {
  version:        number;
  timestamp:      number;
  resources:      Record<string, number>;
  /** How many times each upgrade has been purchased (covers repeatable upgrades). */
  purchaseCounts: Record<string, number>;
  /** Legacy field from v1 — list of one-shot purchased ids. Kept for migration. */
  upgrades?:      string[];
  droneCount:     number;
  stationCount?:  number;
  refineryCount:  number;
  /** Per-refinery upgrade levels, indexed by building position. */
  refineryLevels: number[];
  elapsed:        number;
}
