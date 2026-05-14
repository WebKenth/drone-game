/**
 * UpgradePanel.ts — Full-screen modal upgrade tree.
 * Opens on Tab key from command mode or interact with upgrade bench.
 */
import type { UpgradeSystem } from '@/systems/UpgradeSystem';
import type { Game }          from '@/core/Game';
import { globalEvents }       from '@/core/EventSystem';

export class UpgradePanel {
  private readonly overlay: HTMLElement;
  public visible = false;

  constructor(
    private readonly upgrades: UpgradeSystem,
    private readonly game:     Game,
  ) {
    this.overlay = this.buildDOM();
    document.body.appendChild(this.overlay);

    globalEvents.on('upgrade:purchased', () => { if (this.visible) this.render(); });
  }

  toggle(): void {
    if (this.visible) this.close(); else this.open();
  }

  open(): void {
    this.visible = true;
    this.overlay.style.display = 'flex';
    this.render();
  }

  close(): void {
    this.visible = false;
    this.overlay.style.display = 'none';
  }

  private render(): void {
    const grid = this.overlay.querySelector('.up-grid')!;
    grid.innerHTML = '';

    const available = this.upgrades.available();
    const purchased = this.upgrades.getUnlocked();

    for (const def of this.upgrades.definitions) {
      const isPurchased = purchased.includes(def.id);
      const isAvailable = available.some(a => a.id === def.id);
      const state = isPurchased ? 'purchased' : isAvailable ? 'available' : 'locked';

      const card = document.createElement('div');
      card.className = `up-card up-${state}`;
      card.innerHTML = `
        <div class="up-state-badge">${isPurchased ? '✓ INSTALLED' : isAvailable ? 'AVAILABLE' : '🔒 LOCKED'}</div>
        <div class="up-name">${def.name}</div>
        <div class="up-desc">${def.description}</div>
        <div class="up-cost">
          ${Object.entries(def.costs).map(([k, v]) => `<span>${v} <em>${k}</em></span>`).join('')}
        </div>
        ${isAvailable ? `<button class="up-btn" data-id="${def.id}">INSTALL</button>` : ''}
      `;
      if (isAvailable) {
        card.querySelector('.up-btn')!.addEventListener('click', (e) => {
          const id = (e.currentTarget as HTMLElement).dataset['id']!;
          this.upgrades.purchase(id, this.game);
          this.render();
        });
      }
      grid.appendChild(card);
    }
  }

  private buildDOM(): HTMLElement {
    const overlay = document.createElement('div');
    overlay.id = 'up-overlay';
    overlay.style.display = 'none';
    overlay.innerHTML = `
      <div class="up-modal">
        <div class="up-modal-header">
          <span class="up-modal-title">🔧 UPGRADE TERMINAL</span>
          <button class="up-modal-close" id="up-close-btn">✕ CLOSE [TAB]</button>
        </div>
        <div class="up-grid"></div>
      </div>
    `;

    overlay.querySelector('#up-close-btn')!.addEventListener('click', () => this.close());
    overlay.addEventListener('click', (e) => { if (e.target === overlay) this.close(); });
    // Tab and Escape close the panel. We stop propagation so InputManager
    // doesn't also set keys.tab = true and re-open it on the next frame.
    window.addEventListener('keydown', (e) => {
      if (!this.visible) return;
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.close();
      }
    });

    const style = document.createElement('style');
    style.textContent = `
      #up-overlay {
        position: fixed; inset: 0; z-index: 9999;
        background: rgba(0,5,15,0.88);
        display: flex; align-items: center; justify-content: center;
        backdrop-filter: blur(4px);
      }
      .up-modal {
        width: min(900px, 92vw); max-height: 85vh;
        background: #050f1a; border: 1px solid #1a4a5a;
        border-radius: 8px; overflow: hidden;
        display: flex; flex-direction: column;
        box-shadow: 0 0 60px rgba(0,180,255,0.08);
        font-family: 'Courier New', monospace;
      }
      .up-modal-header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 18px 24px; border-bottom: 1px solid #1a3a5a;
        background: #040d18;
      }
      .up-modal-title {
        font-size: 16px; font-weight: bold; letter-spacing: 0.25em;
        color: #5aafff; text-shadow: 0 0 16px #5aafff88;
      }
      .up-modal-close {
        background: none; border: 1px solid #2a4a6a; border-radius: 4px;
        color: #4a8aaf; font-family: inherit; font-size: 12px;
        letter-spacing: 0.1em; padding: 6px 16px; cursor: pointer;
        transition: all 0.15s;
      }
      .up-modal-close:hover { border-color: #5aafff; color: #5aafff; }
      .up-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
        gap: 14px; padding: 24px; overflow-y: auto;
      }
      .up-card {
        background: #070f1c; border: 1px solid #1a2a3a;
        border-radius: 6px; padding: 16px;
        display: flex; flex-direction: column; gap: 8px;
      }
      .up-available { border-color: #2a5a8a; background: rgba(0,15,40,0.8); }
      .up-purchased { opacity: 0.45; }
      .up-locked    { opacity: 0.30; }
      .up-state-badge {
        font-size: 10px; letter-spacing: 0.2em;
        color: #3a6a8a;
      }
      .up-available .up-state-badge { color: #5aafff; }
      .up-purchased .up-state-badge { color: #3aaf6a; }
      .up-name {
        font-size: 14px; font-weight: bold; color: #7ecfff;
        letter-spacing: 0.1em;
      }
      .up-desc { font-size: 12px; color: #4a7a9a; line-height: 1.5; }
      .up-cost {
        display: flex; flex-wrap: wrap; gap: 8px;
        font-size: 11px; color: #3a8a6a;
      }
      .up-cost em { color: #5aaafa; font-style: normal; }
      .up-btn {
        margin-top: 4px; padding: 8px 0; width: 100%;
        background: none; border: 1px solid #5aafff;
        color: #5aafff; cursor: pointer;
        font-family: inherit; font-size: 12px; letter-spacing: 0.2em;
        border-radius: 4px; transition: all 0.15s;
      }
      .up-btn:hover { background: #5aafff; color: #000; }
    `;
    document.head.appendChild(style);
    return overlay;
  }
}

