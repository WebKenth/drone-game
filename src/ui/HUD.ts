/**
 * HUD.ts — Interior heads-up display. Pure HTML/CSS overlay.
 * Only visible during interior mode. Shows resource ledger and fabrication.
 */
import type { ResourceSystem }  from '@/systems/ResourceSystem';
import type { UpgradeSystem }   from '@/systems/UpgradeSystem';
import type { FabricationSystem } from '@/systems/FabricationSystem';
import { globalEvents }         from '@/core/EventSystem';
import { CONFIG }               from '@/config';
import { RESOURCE_LABELS }      from '@/constants';
import type { System }          from '@/types/System';

export class HUD implements System {
  private readonly root:  HTMLElement;
  private readonly panel: HTMLElement;
  private updateTimer = 0;

  constructor(
    private readonly resources:   ResourceSystem,
    private readonly upgrades:    UpgradeSystem,
    private readonly fabrication: FabricationSystem,
  ) {
    this.root  = document.getElementById('ui-root')!;
    this.panel = this.createPanel();
    this.root.appendChild(this.panel);

    // Game starts in command mode — hide until interior
    this.panel.style.display = 'none';

    globalEvents.on('mode:switch', ({ to }) => {
      this.panel.style.display = to === 'interior' ? 'block' : 'none';
    });
  }

  update(delta: number, _elapsed: number): void {
    this.updateTimer += delta;
    if (this.updateTimer < CONFIG.hudUpdateInterval) return;
    this.updateTimer = 0;
    this.refresh();
  }

  private refresh(): void {
    const res = this.resources.getAll();
    const resEl = this.panel.querySelector('.hud-resources')!;
    // Always show all resources (including zeros), skip 'energy'
    resEl.innerHTML = Object.entries(res)
      .filter(([k]) => k !== 'energy')
      .map(([k, v]) =>
        `<div class="hud-row"><span class="hud-label">${RESOURCE_LABELS[k] ?? k}</span><span class="hud-value">${Math.floor(v).toLocaleString()}</span></div>`
      ).join('');

    // Fabrication progress bar
    const fab    = this.fabrication.getCurrent();
    const fabEl  = this.panel.querySelector('.hud-fab')! as HTMLElement;
    if (fab) {
      fabEl.style.display = 'block';
      const pct = Math.round(this.fabrication.getProgress() * 100);
      fabEl.innerHTML = `<div class="hud-fab-label">FAB: ${fab.name}</div>
        <div class="hud-fab-bar"><div class="hud-fab-fill" style="width:${pct}%"></div></div>`;
    } else {
      fabEl.style.display = 'none';
    }
  }

  private createPanel(): HTMLElement {
    const panel = document.createElement('div');
    panel.id = 'hud-panel';
    panel.innerHTML = `
      <div class="hud-header">CARRIER STATUS</div>
      <div class="hud-resources"></div>
      <div class="hud-fab" style="display:none"></div>
    `;

    const style = document.createElement('style');
    style.textContent = `
      #hud-panel {
        position: fixed; inset: 0;
        pointer-events: none;
        font-family: 'Courier New', monospace;
        color: #7efff5;
        font-size: clamp(13px, 1vw, 20px);
      }
      .hud-header {
        position: absolute; top: clamp(14px,1.6vh,28px); left: clamp(18px,1.6vw,32px);
        font-size: clamp(9px,0.7vw,14px); letter-spacing: 0.22em;
        color: #2a7070; text-transform: uppercase;
      }
      .hud-resources {
        position: absolute; top: clamp(38px,4.5vh,72px); left: clamp(18px,1.6vw,32px);
        background: rgba(0,8,18,0.82);
        border: 1px solid #0a3535;
        border-radius: 5px;
        padding: clamp(8px,0.8vh,16px) clamp(12px,1vw,20px);
        display: flex; flex-direction: column; gap: clamp(4px,0.4vh,8px);
        min-width: clamp(180px,14vw,280px);
      }
      .hud-row {
        display: flex; gap: clamp(10px,1vw,18px); justify-content: space-between;
      }
      .hud-label { color: #5aafaf; font-size: clamp(11px,0.8vw,16px); letter-spacing: 0.08em; }
      .hud-value { color: #7efff5; font-weight: bold; font-size: clamp(11px,0.8vw,16px); }
      .hud-fab {
        position: absolute; bottom: clamp(50px,7vh,100px); left: clamp(18px,1.6vw,32px);
        width: clamp(180px,16vw,280px);
      }
      .hud-fab-label { font-size: clamp(10px,0.75vw,14px); color: #5aafaf; margin-bottom: clamp(3px,0.3vh,6px); }
      .hud-fab-bar {
        height: clamp(4px,0.4vh,7px); background: #1a3a3a; border-radius: 2px; overflow: hidden;
      }
      .hud-fab-fill {
        height: 100%; background: linear-gradient(90deg, #7efff5, #00b4d8);
        border-radius: 2px; transition: width 0.3s;
      }
    `;
    document.head.appendChild(style);
    return panel;
  }
}
