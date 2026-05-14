/**
 * FabricationMenu.ts — Full-screen modal for the fabrication station.
 * Opens on interact, freezes pointer lock, fully clickable.
 */
import type { FabricationSystem } from '@/systems/FabricationSystem';
import { globalEvents }           from '@/core/EventSystem';

export class FabricationMenu {
  private readonly overlay: HTMLElement;
  private visible = false;

  constructor(private readonly fab: FabricationSystem) {
    this.overlay = this.buildDOM();
    document.body.appendChild(this.overlay);

    globalEvents.on('player:interact', ({ stationId }) => {
      if (stationId === 'fabrication') this.open();
    });
    globalEvents.on('fabrication:done', () => { if (this.visible) this.render(); });
  }

  open(): void {
    document.exitPointerLock();
    this.visible = true;
    this.overlay.style.display = 'flex';
    this.render();
  }

  close(): void {
    this.visible = false;
    this.overlay.style.display = 'none';
  }

  private render(): void {
    const grid = this.overlay.querySelector('.fab-grid')!;
    grid.innerHTML = '';

    for (const recipe of this.fab.recipes) {
      const isActive  = this.fab.getCurrent()?.id === recipe.id;
      const isQueued  = this.fab.getQueue().some(r => r.id === recipe.id);
      const card = document.createElement('div');
      card.className = 'fab-card' + (isActive ? ' is-active' : isQueued ? ' is-queued' : '');
      card.innerHTML = `
        <div class="fab-card-name">${recipe.name}</div>
        <div class="fab-card-desc">${recipe.description}</div>
        <div class="fab-card-cost">
          ${Object.entries(recipe.costs).map(([k, v]) => `<span>${v} <em>${k}</em></span>`).join('')}
          <span class="fab-card-time">⏱ ${recipe.durationSeconds}s</span>
        </div>
        <div class="fab-card-status">${isActive ? '⚙ FABRICATING…' : isQueued ? '⏳ QUEUED' : ''}</div>
        <button class="fab-card-btn" data-id="${recipe.id}" ${isActive ? 'disabled' : ''}>
          ${isActive ? 'IN PROGRESS' : 'BUILD'}
        </button>
      `;
      card.querySelector('.fab-card-btn')!.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).dataset['id']!;
        const ok = this.fab.enqueue(id);
        if (!ok) {
          const btn = e.currentTarget as HTMLButtonElement;
          btn.textContent = 'NO RESOURCES';
          btn.style.borderColor = '#ff4444';
          btn.style.color = '#ff4444';
          setTimeout(() => { btn.textContent = 'BUILD'; btn.style.borderColor = ''; btn.style.color = ''; }, 1500);
        } else {
          this.render();
        }
      });
      grid.appendChild(card);
    }
  }

  private buildDOM(): HTMLElement {
    const overlay = document.createElement('div');
    overlay.id = 'fab-overlay';
    overlay.style.display = 'none';
    overlay.innerHTML = `
      <div class="fab-modal">
        <div class="fab-modal-header">
          <span class="fab-modal-title">⚙ FABRICATION TERMINAL</span>
          <button class="fab-modal-close" id="fab-close-btn">✕ CLOSE [ESC]</button>
        </div>
        <div class="fab-grid"></div>
      </div>
    `;

    overlay.querySelector('#fab-close-btn')!.addEventListener('click', () => this.close());
    overlay.addEventListener('click', (e) => { if (e.target === overlay) this.close(); });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.visible) this.close(); });

    const style = document.createElement('style');
    style.textContent = `
      #fab-overlay {
        position: fixed; inset: 0; z-index: 9999;
        background: rgba(0,5,15,0.88);
        display: flex; align-items: center; justify-content: center;
        backdrop-filter: blur(4px);
      }
      .fab-modal {
        width: min(900px, 92vw); max-height: 85vh;
        background: #050f1a; border: 1px solid #1a5a5a;
        border-radius: 8px; overflow: hidden;
        display: flex; flex-direction: column;
        box-shadow: 0 0 60px rgba(0,255,200,0.08);
        font-family: 'Courier New', monospace;
      }
      .fab-modal-header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 18px 24px; border-bottom: 1px solid #1a4a4a;
        background: #040d18;
      }
      .fab-modal-title {
        font-size: 16px; font-weight: bold; letter-spacing: 0.25em;
        color: #00ffcc; text-shadow: 0 0 16px #00ffcc88;
      }
      .fab-modal-close {
        background: none; border: 1px solid #2a5a5a; border-radius: 4px;
        color: #5aafaf; font-family: inherit; font-size: 12px;
        letter-spacing: 0.1em; padding: 6px 16px; cursor: pointer;
        transition: all 0.15s;
      }
      .fab-modal-close:hover { border-color: #00ffcc; color: #00ffcc; }
      .fab-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
        gap: 14px; padding: 24px; overflow-y: auto;
      }
      .fab-card {
        background: #070f1c; border: 1px solid #1a3a4a;
        border-radius: 6px; padding: 16px;
        display: flex; flex-direction: column; gap: 8px;
        transition: border-color 0.15s;
      }
      .fab-card:hover { border-color: #2a6a6a; }
      .fab-card.is-active { border-color: #00ffcc; box-shadow: 0 0 12px #00ffcc22; }
      .fab-card.is-queued { border-color: #ffaa00; }
      .fab-card-name {
        font-size: 14px; font-weight: bold; color: #7efff5;
        letter-spacing: 0.12em;
      }
      .fab-card-desc { font-size: 12px; color: #4a8a8a; line-height: 1.5; }
      .fab-card-cost {
        display: flex; flex-wrap: wrap; gap: 8px;
        font-size: 11px; color: #3a9a6a;
      }
      .fab-card-cost em { color: #5aaafa; font-style: normal; }
      .fab-card-time { color: #7a7a5a; }
      .fab-card-status {
        font-size: 11px; min-height: 16px;
        color: #00ffcc; letter-spacing: 0.1em;
      }
      .fab-card-btn {
        margin-top: 4px; padding: 8px 0; width: 100%;
        background: none; border: 1px solid #00ffcc;
        color: #00ffcc; cursor: pointer;
        font-family: inherit; font-size: 12px; letter-spacing: 0.2em;
        border-radius: 4px; transition: all 0.15s;
      }
      .fab-card-btn:hover:not(:disabled) { background: #00ffcc; color: #000; }
      .fab-card-btn:disabled { border-color: #1a4a4a; color: #2a5a5a; cursor: default; }
    `;
    document.head.appendChild(style);
    return overlay;
  }
}

