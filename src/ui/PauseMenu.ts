/**
 * PauseMenu.ts — ESC overlay with a game summary and a hard-reset button.
 */
import type { Game } from '@/core/Game';

export class PauseMenu {
  private readonly game: Game;
  private readonly el:   HTMLElement;
  public  visible = false;

  constructor(game: Game) {
    this.game = game;
    this.el   = this.build();
    document.body.appendChild(this.el);
  }

  // ── Public ────────────────────────────────────────────────────────────────

  toggle(): void {
    this.visible ? this.hide() : this.show();
  }

  show(): void {
    this.visible = true;
    this.refresh();
    this.el.style.display = 'flex';
  }

  hide(): void {
    this.visible = false;
    this.el.style.display = 'none';
  }

  // ── Internal ──────────────────────────────────────────────────────────────

  private refresh(): void {
    const ore   = Math.floor(this.game.resources.get('rawOre')).toLocaleString();
    const goop  = Math.floor(this.game.resources.get('goop')).toLocaleString();
    const drones = this.game.drones.droneCount;
    const upgrades = this.game.upgrades.getUnlocked().length;
    const saved = this.game.saveManager.hasSave()
      ? 'Auto-save active'
      : 'No save yet';

    this.el.querySelector('#pm-ore')!.textContent     = ore;
    this.el.querySelector('#pm-goop')!.textContent    = goop;
    this.el.querySelector('#pm-drones')!.textContent  = String(drones);
    this.el.querySelector('#pm-upgrades')!.textContent = String(upgrades);
    this.el.querySelector('#pm-save-status')!.textContent = saved;
  }

  private build(): HTMLElement {
    const overlay = document.createElement('div');
    overlay.id = 'pause-menu';
    overlay.style.display = 'none';

    overlay.innerHTML = `
      <div id="pm-panel">
        <div id="pm-title">— PAUSED —</div>

        <div id="pm-stats">
          <div class="pm-row">
            <span class="pm-label">RAW ORE</span>
            <span class="pm-val" id="pm-ore">—</span>
          </div>
          <div class="pm-row">
            <span class="pm-label">GOOP</span>
            <span class="pm-val" id="pm-goop">—</span>
          </div>
          <div class="pm-row">
            <span class="pm-label">DRONES</span>
            <span class="pm-val" id="pm-drones">—</span>
          </div>
          <div class="pm-row">
            <span class="pm-label">UPGRADES</span>
            <span class="pm-val" id="pm-upgrades">—</span>
          </div>
          <div class="pm-row pm-save-row">
            <span class="pm-save-status" id="pm-save-status"></span>
          </div>
        </div>

        <div id="pm-buttons">
          <button id="pm-resume">RESUME</button>
          <button id="pm-save-now">SAVE NOW</button>
          <button id="pm-reset" class="danger">WIPE PROGRESS</button>
        </div>

        <div id="pm-confirm" style="display:none">
          <p>This will permanently delete all progress and reload the game.</p>
          <div id="pm-confirm-btns">
            <button id="pm-confirm-yes" class="danger">YES, RESET</button>
            <button id="pm-confirm-no">CANCEL</button>
          </div>
        </div>
      </div>
    `;

    // Style
    const style = document.createElement('style');
    style.textContent = `
      #pause-menu {
        position:fixed; inset:0; z-index:9000;
        pointer-events:all;
        background:rgba(0,4,12,0.82);
        backdrop-filter:blur(6px);
        display:flex; align-items:center; justify-content:center;
        font-family:'Courier New',monospace;
      }
      #pm-panel {
        background:rgba(0,10,24,0.95);
        border:1px solid #0e3a3a;
        border-radius:8px;
        padding:36px 44px;
        min-width:340px;
        display:flex; flex-direction:column; gap:24px;
        box-shadow:0 0 60px rgba(0,180,140,0.06);
      }
      #pm-title {
        font-size:18px; letter-spacing:0.35em;
        color:#00ffcc; text-align:center;
        text-shadow:0 0 18px #00ffcc55;
      }
      #pm-stats { display:flex; flex-direction:column; gap:8px; }
      .pm-row {
        display:flex; justify-content:space-between; align-items:center;
        font-size:12px; letter-spacing:0.1em;
        border-bottom:1px solid #081e1e; padding-bottom:6px;
      }
      .pm-label { color:#2a7a7a; }
      .pm-val   { color:#7efff5; font-weight:bold; }
      .pm-save-row { border-bottom:none; justify-content:center; margin-top:2px; }
      .pm-save-status { font-size:10px; color:#1e5050; letter-spacing:0.12em; }
      #pm-buttons {
        display:flex; flex-direction:column; gap:8px;
      }
      #pm-buttons button, #pm-confirm-btns button {
        width:100%; padding:10px 0;
        background:rgba(0,16,30,0.9);
        border:1px solid #0e3535; border-radius:4px;
        color:#3aafaf; font-family:'Courier New',monospace;
        font-size:11px; letter-spacing:0.18em; cursor:pointer;
        transition:border-color 0.15s, color 0.15s, background 0.15s;
      }
      #pm-buttons button:hover { border-color:#00ffcc; color:#00ffcc; background:rgba(0,30,40,0.95); }
      #pm-buttons button.danger, #pm-confirm-btns button.danger {
        border-color:#3a0a0a; color:#aa3333;
      }
      #pm-buttons button.danger:hover, #pm-confirm-btns button.danger:hover {
        border-color:#ff4444; color:#ff5555; background:rgba(20,0,0,0.95);
      }
      #pm-confirm {
        background:rgba(20,0,0,0.6); border:1px solid #3a0a0a;
        border-radius:4px; padding:16px;
        display:flex; flex-direction:column; gap:12px;
      }
      #pm-confirm p {
        font-size:11px; color:#aa6666; text-align:center;
        letter-spacing:0.06em; margin:0; line-height:1.6;
      }
      #pm-confirm-btns { display:flex; gap:8px; }
      #pm-confirm-btns button { flex:1; font-size:11px; letter-spacing:0.12em; }
    `;
    document.head.appendChild(style);

    // Events
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.hide();
    });

    overlay.querySelector('#pm-resume')!.addEventListener('click', () => this.hide());

    overlay.querySelector('#pm-save-now')!.addEventListener('click', () => {
      this.game.saveManager.save();
      const btn = overlay.querySelector<HTMLButtonElement>('#pm-save-now')!;
      btn.textContent = 'SAVED ✓';
      setTimeout(() => { btn.textContent = 'SAVE NOW'; }, 1500);
    });

    overlay.querySelector('#pm-reset')!.addEventListener('click', () => {
      overlay.querySelector<HTMLElement>('#pm-confirm')!.style.display = 'flex';
    });

    overlay.querySelector('#pm-confirm-no')!.addEventListener('click', () => {
      overlay.querySelector<HTMLElement>('#pm-confirm')!.style.display = 'none';
    });

    overlay.querySelector('#pm-confirm-yes')!.addEventListener('click', () => {
      this.game.saveManager.deleteSave();
      location.reload();
    });

    return overlay;
  }
}
