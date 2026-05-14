/**
 * ModeSwitcher.ts — Orchestrates seamless transitions between modes.
 * Fires speech line and HUD state changes on switch.
 */
import { globalEvents }   from '@/core/EventSystem';
import type { Game }      from '@/core/Game';
import type { InteriorMode } from './InteriorMode';
import type { CommandMode }  from './CommandMode';

const SPEECH_LINES: Record<'interior' | 'command', string> = {
  interior: 'Returning to interior. Gravity plating nominal.',
  command:  'Switching to command overlay. All systems nominal.',
};

export class ModeSwitcher {
  private readonly game: Game;
  private readonly interior: InteriorMode;
  private readonly command:  CommandMode;

  constructor(game: Game, interior: InteriorMode, command: CommandMode) {
    this.game     = game;
    this.interior = interior;
    this.command  = command;

    // Captain's chair triggers mode switch
    globalEvents.on('player:interact', ({ stationId }) => {
      if (stationId === 'captains_chair') {
        this.switchTo('command');
      }
    });

    // Escape from command returns to interior
    // (handled in update — InputManager watches Escape key)
  }

  switchTo(mode: 'interior' | 'command'): void {
    this.game.switchMode(mode);
    // Notification panel handles mode-switch feedback; no TTS needed here.
  }
}
