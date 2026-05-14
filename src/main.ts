/**
 * main.ts — Entry point.
 * Creates the Game instance, calls init(), wires up UI panels.
 */
import { Game }            from './core/Game';
import { UpgradePanel }    from './ui/UpgradePanel';
import { FabricationMenu } from './ui/FabricationMenu';
import { CaptainLog }      from './ui/CaptainLog';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  if (!canvas) throw new Error('No #game-canvas element found');

  const game = new Game(canvas);

  // These must exist BEFORE game.init() because init fires events
  new CaptainLog();

  await game.init();

  // Post-init panels (need game references)
  new UpgradePanel(game.upgrades, game);
  new FabricationMenu(game.fabrication);

  // Expose for debugging
  (window as unknown as Record<string, unknown>)['game'] = game;
}

bootstrap().catch(err => {
  console.error('[Bootstrap] Fatal error:', err);
  const status = document.getElementById('loading-status');
  if (status) status.textContent = 'BOOT FAILURE — See console.';
});
