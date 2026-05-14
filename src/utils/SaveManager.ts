/**
 * SaveManager.ts — JSON save/load via localStorage.
 * Serializes resources, upgrades, and drone count.
 */
import type { Game }     from '@/core/Game';
import type { SaveData } from '@/types/System';

const SAVE_KEY = 'asteroid_carrier_save_v1';

export class SaveManager {
  private readonly game: Game;

  constructor(game: Game) {
    this.game = game;
  }

  hasSave(): boolean {
    return localStorage.getItem(SAVE_KEY) !== null;
  }

  save(): void {
    const data: SaveData = {
      version:    1,
      timestamp:  Date.now(),
      resources:  this.game.resources.getAll(),
      upgrades:   this.game.upgrades.getUnlocked(),
      droneCount:   this.game.drones.droneCount,
      stationCount: this.game.drones.stationCount,
      elapsed:    0,
    };
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      console.info('[SaveManager] Game saved.');
    } catch (e) {
      console.warn('[SaveManager] Save failed:', e);
    }
  }

  load(): boolean {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    try {
      const data = JSON.parse(raw) as SaveData;
      if (data.version !== 1) {
        console.warn('[SaveManager] Save version mismatch. Starting fresh.');
        return false;
      }
      this.game.resources.loadFrom(data.resources);
      this.game.upgrades.loadUnlocked(data.upgrades);
      if (typeof data.droneCount === 'number' && data.droneCount > 0) {
        this.game.drones.restoreToCount(data.droneCount);
      }
      if (typeof data.stationCount === 'number' && data.stationCount > 1) {
        this.game.drones.restoreStationCount(data.stationCount);
      }
      console.info('[SaveManager] Game loaded from', new Date(data.timestamp).toLocaleString());
      return true;
    } catch (e) {
      console.warn('[SaveManager] Load failed:', e);
      return false;
    }
  }

  deleteSave(): void {
    localStorage.removeItem(SAVE_KEY);
    console.info('[SaveManager] Save deleted.');
  }
}
