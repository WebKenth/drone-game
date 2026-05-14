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
  name: string;
  description: string;
  costs: Partial<Record<string, number>>;
  requires?: string[];
  maxLevel?: number;
  /** Called when purchased — mutates game state */
  onPurchase(game: Game): void;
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
  version: number;
  timestamp: number;
  resources: Record<string, number>;
  upgrades: string[];
  droneCount: number;
  stationCount?: number;
  elapsed: number;
}
