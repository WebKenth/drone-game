/**
 * SaveManager.ts — JSON save/load via localStorage.
 *
 * Save format v2:
 *   - resources:      current rawOre + goop balances
 *   - purchaseCounts: Record<upgradeId, timesP purchased> — covers both
 *                     repeatable and one-shot upgrades
 *   - droneCount:     total drones in fleet
 *   - stationCount:   number of minigun barrels built
 *   - refineryCount:  total refinery buildings (including the starter)
 *   - elapsed:        placeholder for future playtime tracking
 *
 * Migration: v1 saves used an `upgrades` string[] of one-shot ids.
 * On load we convert that to purchaseCounts automatically.
 */
import type { Game }     from '@/core/Game';
import type { SaveData } from '@/types/System';

const SAVE_KEY     = 'asteroid_carrier_save_v2';
const SAVE_KEY_V1  = 'asteroid_carrier_save_v1';
const CURRENT_VER  = 2;

export class SaveManager {
  private readonly game: Game;

  constructor(game: Game) {
    this.game = game;
  }

  hasSave(): boolean {
    return (
      localStorage.getItem(SAVE_KEY)    !== null ||
      localStorage.getItem(SAVE_KEY_V1) !== null
    );
  }

  // ── Save ────────────────────────────────────────────────────────────────

  save(): void {
    const data: SaveData = {
      version:       CURRENT_VER,
      timestamp:     Date.now(),
      resources:     this.game.resources.getAll(),
      purchaseCounts: this.game.upgrades.getPurchaseCounts(),
      droneCount:    this.game.drones.droneCount,
      stationCount:  this.game.drones.stationCount,
      refineryCount: this.game.refinery.count,
      refineryLevels: this.game.refinery.getWorkerLevels(),
      elapsed:       0,
    };
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      console.info('[SaveManager] Game saved (v2).');
    } catch (e) {
      console.warn('[SaveManager] Save failed:', e);
    }
  }

  // ── Load ────────────────────────────────────────────────────────────────

  load(): boolean {
    // Prefer v2; fall back to v1 for migration
    const raw = localStorage.getItem(SAVE_KEY) ?? localStorage.getItem(SAVE_KEY_V1);
    if (!raw) return false;

    try {
      const data = JSON.parse(raw) as SaveData;

      // ── Migrate v1 → v2 in-memory ──────────────────────────────────────
      let purchaseCounts = data.purchaseCounts ?? {};
      if (data.version === 1 && Array.isArray(data.upgrades)) {
        // v1 only stored one-shot ids; treat each as count=1
        purchaseCounts = {};
        for (const id of data.upgrades) {
          purchaseCounts[id] = 1;
        }
        console.info('[SaveManager] Migrated v1 save to v2 format.');
      } else if (data.version !== CURRENT_VER) {
        console.warn('[SaveManager] Unknown save version. Starting fresh.');
        return false;
      }

      // ── Restore resources ──────────────────────────────────────────────
      this.game.resources.loadFrom(data.resources);

      // ── Restore upgrades (effects + counts) ───────────────────────────
      // restoreFromCounts silently replays onPurchase N times per upgrade.
      // This correctly restores drone stat multipliers, AI flags, barrel
      // counts, and refinery workers — everything driven by onPurchase.
      this.game.isRestoring = true;
      this.game.upgrades.restoreFromCounts(purchaseCounts, this.game);
      this.game.isRestoring = false;

      // ── Restore drone fleet size ───────────────────────────────────────
      // restoreFromCounts already called addDrone() for each fabricate_drone
      // purchase, so the fleet may already be partially populated.
      // restoreToCount() is idempotent — it only adds drones if needed.
      if (typeof data.droneCount === 'number' && data.droneCount > 0) {
        this.game.drones.restoreToCount(data.droneCount);
      }

      // ── Restore launch barrels ─────────────────────────────────────────
      // build_launch_station onPurchase already called addStation() via
      // restoreFromCounts, so stationCount should match. restoreStationCount
      // is a safety net in case counts diverge.
      if (typeof data.stationCount === 'number' && data.stationCount > 1) {
        this.game.drones.restoreStationCount(data.stationCount);
      }

      // ── Restore refinery buildings on the carrier deck ─────────────────
      // The initial building is always spawned in Game.init() before load()
      // is called. We only need to spawn the extras purchased via upgrade.
      // refinery_efficiency onPurchase already called addRefinery() (worker)
      // AND addRefineryBuilding() (visual) via restoreFromCounts above, so
      // the count should already match. But if refineryCount disagrees
      // (e.g. v1 migration where refinery_efficiency wasn't tracked), fill
      // the gap by spawning missing buildings + workers directly.
      const targetCount = typeof data.refineryCount === 'number'
        ? data.refineryCount
        : 1;
      while (this.game.refinery.count < targetCount) {
        this.game.refinery.addRefinery(true);   // silent — no toast
        this.game.commandMode.addRefineryBuilding();
      }

      // ── Restore per-worker upgrade levels ─────────────────────────────
      // Must run AFTER all buildings are present so indices line up.
      if (Array.isArray(data.refineryLevels) && data.refineryLevels.length > 0) {
        this.game.refinery.restoreWorkerLevels(data.refineryLevels);
        // Re-apply upgrade rings on visuals to match restored levels
        for (let i = 0; i < data.refineryLevels.length; i++) {
          const lvl = data.refineryLevels[i];
          if (typeof lvl === 'number' && lvl > 1) {
            // Each call adds one ring; level N means (N-1) rings above the base
            for (let r = 1; r < lvl; r++) {
              this.game.commandMode.upgradeRefineryBuilding(i);
            }
          }
        }
      }

      console.info(
        '[SaveManager] Loaded save from',
        new Date(data.timestamp).toLocaleString(),
        `| drones=${this.game.drones.droneCount}`,
        `| refineries=${this.game.refinery.count}`,
        `| stations=${this.game.drones.stationCount}`,
      );

      // Remove stale v1 key if we migrated it
      if (data.version === 1) {
        localStorage.removeItem(SAVE_KEY_V1);
        this.save(); // write a clean v2 save immediately
      }

      return true;

    } catch (e) {
      console.warn('[SaveManager] Load failed:', e);
      return false;
    }
  }

  // ── Delete ──────────────────────────────────────────────────────────────

  deleteSave(): void {
    localStorage.removeItem(SAVE_KEY);
    localStorage.removeItem(SAVE_KEY_V1);
    console.info('[SaveManager] Save deleted.');
  }
}
