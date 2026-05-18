/**
 * UpgradePanel.ts — Upgrade panel anchored below the minimap (top-right).
 * TAB toggles open/closed. Cards scroll. No emojis.
 */
import type { UpgradeSystem } from '@/systems/UpgradeSystem';
import type { Game }          from '@/core/Game';
import { globalEvents }       from '@/core/EventSystem';

export class UpgradePanel {
  private readonly panel: HTMLElement;
  public visible = false;

  constructor(
    private readonly upgrades: UpgradeSystem,
    private readonly game:     Game,
  ) {
    this.panel = this.buildDOM();
    document.body.appendChild(this.panel);

    globalEvents.on('upgrade:purchased', () => { if (this.visible) this.render(); });

    window.addEventListener('keydown', (e) => {
      if (!this.visible) return;
      if (e.key === 'Escape') { e.preventDefault(); this.close(); }
    });
  }

  toggle(): void { if (this.visible) this.close(); else this.open(); }

  open(): void {
    this.visible = true;
    this.panel.classList.add('up-open');
    this.render();
    this.startTicker();
    // Measure after render so the minimap has its final height
    requestAnimationFrame(() => {
      const topRight = document.getElementById('cmd-top-right');
      if (topRight) {
        const rect = topRight.getBoundingClientRect();
        this.panel.style.top = `${rect.bottom + 8}px`;
      }
    });
  }

  close(): void {
    this.visible = false;
    this.panel.classList.remove('up-open');
    this.stopTicker();
  }

  // ── Ticker ───────────────────────────────────────────────────────────────

  private tickInterval: ReturnType<typeof setInterval> | null = null;

  private startTicker(): void {
    this.stopTicker();
    this.tickInterval = setInterval(() => {
      if (!this.visible) { this.stopTicker(); return; }
      const goopEl  = this.panel.querySelector<HTMLElement>('#up-goop-val');
      const droneEl = this.panel.querySelector<HTMLElement>('#up-drone-val');
      if (goopEl)  goopEl.textContent  = Math.floor(this.game.resources.get('goop')).toLocaleString();
      if (droneEl) droneEl.textContent = String(this.game.drones.droneCount);
      this.updateAffordability();
    }, 250);
  }

  private stopTicker(): void {
    if (this.tickInterval !== null) { clearInterval(this.tickInterval); this.tickInterval = null; }
  }

  private updateAffordability(): void {
    const available = this.upgrades.available();
    for (const def of this.upgrades.definitions) {
      if (!available.some(a => a.id === def.id)) continue;
      const card = this.panel.querySelector<HTMLElement>(`.up-card[data-id="${def.id}"]`);
      if (!card) continue;
      const canAfford = this.canAfford(def.id);
      card.classList.toggle('up-broke', !canAfford);
      card.querySelectorAll<HTMLElement>('.up-cost-item').forEach(el => {
        el.classList.toggle('can-afford',  canAfford);
        el.classList.toggle('cant-afford', !canAfford);
      });
      const btn = card.querySelector<HTMLElement>('.up-btn');
      if (btn) btn.classList.toggle('up-btn-broke', !canAfford);
    }
  }

  // ── Render ───────────────────────────────────────────────────────────────

  private render(): void {
    const goopEl  = this.panel.querySelector<HTMLElement>('#up-goop-val');
    const droneEl = this.panel.querySelector<HTMLElement>('#up-drone-val');
    if (goopEl)  goopEl.textContent  = Math.floor(this.game.resources.get('goop')).toLocaleString();
    if (droneEl) droneEl.textContent = String(this.game.drones.droneCount);

    const grid = this.panel.querySelector<HTMLElement>('.up-grid')!;
    grid.innerHTML = '';

    const available = this.upgrades.available();
    const purchased = this.upgrades.getUnlocked();

    const sorted = [...this.upgrades.definitions].sort((a, b) => {
      const rank = (id: string) => {
        if (available.some(x => x.id === id)) return 0;
        if (!purchased.includes(id))          return 1;
        return 2;
      };
      return rank(a.id) - rank(b.id);
    });

    for (const def of sorted) {
      const isPurchased   = purchased.includes(def.id);
      const isAvailable   = available.some(a => a.id === def.id);
      const canAfford     = isAvailable && this.canAfford(def.id);
      const isDrone       = def.id === 'fabricate_drone';
      const purchaseCount = this.upgrades.getPurchaseCount(def.id);

      const card = document.createElement('div');
      card.className = [
        'up-card',
        isPurchased                       ? 'up-purchased' : '',
        isAvailable                       ? 'up-available' : '',
        !isAvailable && !isPurchased      ? 'up-locked'    : '',
        !canAfford && isAvailable         ? 'up-broke'     : '',
        isDrone                           ? 'up-drone-card': '',
      ].filter(Boolean).join(' ');
      card.dataset['id'] = def.id;

      const nameStr = typeof def.name === 'function' ? def.name(this.game) : def.name;

      const costHtml = Object.entries(def.costs)
        .map(([k, v]) => `<span class="up-cost-item ${canAfford ? 'can-afford' : 'cant-afford'}">${(v as number).toLocaleString()} <em>${k}</em></span>`)
        .join('');

      const badge = isPurchased && !isDrone
        ? `<span class="up-badge up-badge-done">INSTALLED</span>`
        : isAvailable
        ? `<span class="up-badge up-badge-avail">AVAILABLE</span>`
        : `<span class="up-badge up-badge-lock">LOCKED</span>`;

      const countBadge = purchaseCount > 0
        ? `<span class="up-count-badge">x${purchaseCount}</span>`
        : '';

      card.innerHTML = `
        <div class="up-card-top">${badge}${countBadge}</div>
        <div class="up-name">${nameStr}</div>
        <div class="up-cost-row">${costHtml}</div>
        ${isAvailable ? `<button class="up-btn${isDrone ? ' up-btn-drone' : ''}${!canAfford ? ' up-btn-broke' : ''}">${isDrone ? 'BUILD DRONE' : 'INSTALL'}</button>` : ''}
      `;

      if (isAvailable) {
        card.querySelector<HTMLButtonElement>('.up-btn')!.addEventListener('click', (e) => {
          e.stopPropagation();
          const ok = this.upgrades.purchase(def.id, this.game);
          if (ok) this.onPurchaseSuccess(card, def.id);
          else    this.onPurchaseFail(card);
          this.render();
        });
      }

      grid.appendChild(card);
    }
  }

  private canAfford(id: string): boolean {
    const def = this.upgrades.definitions.find(d => d.id === id);
    if (!def) return false;
    for (const [res, cost] of Object.entries(def.costs)) {
      if (this.game.resources.get(res as never) < (cost as number)) return false;
    }
    return true;
  }

  // ── Purchase feedback ────────────────────────────────────────────────────

  private onPurchaseSuccess(card: HTMLElement, id: string): void {
    const isDrone = id === 'fabricate_drone';
    card.classList.add('up-flash');
    setTimeout(() => card.classList.remove('up-flash'), 400);

    const pop = document.createElement('div');
    pop.className = 'up-pop' + (isDrone ? ' up-pop-drone' : '');
    pop.textContent = isDrone ? '+1 DRONE' : 'INSTALLED';
    card.appendChild(pop);
    setTimeout(() => pop.remove(), 800);

    if (isDrone) {
      card.classList.add('up-shake');
      setTimeout(() => card.classList.remove('up-shake'), 300);
    }

    const goopEl  = this.panel.querySelector<HTMLElement>('#up-goop-val');
    const droneEl = this.panel.querySelector<HTMLElement>('#up-drone-val');
    if (goopEl)  goopEl.textContent  = Math.floor(this.game.resources.get('goop')).toLocaleString();
    if (droneEl) droneEl.textContent = String(this.game.drones.droneCount);
  }

  private onPurchaseFail(card: HTMLElement): void {
    card.classList.add('up-fail');
    setTimeout(() => card.classList.remove('up-fail'), 350);
  }

  // ── DOM ──────────────────────────────────────────────────────────────────

  private buildDOM(): HTMLElement {
    const panel = document.createElement('div');
    panel.id = 'up-panel';
    panel.innerHTML = `
      <div id="up-panel-header">
        <span id="up-panel-title">UPGRADES</span>
        <button id="up-close-btn">[TAB]</button>
      </div>
      <div id="up-resource-bar">
        <div class="up-res-item">
          <span class="up-res-label">GOOP</span>
          <span class="up-res-val goop" id="up-goop-val">0</span>
        </div>
        <div class="up-res-item">
          <span class="up-res-label">DRONES</span>
          <span class="up-res-val cyan" id="up-drone-val">0</span>
        </div>
      </div>
      <div class="up-grid"></div>
    `;

    panel.querySelector('#up-close-btn')!.addEventListener('click', () => this.close());

    const style = document.createElement('style');
    style.id = 'up-panel-style';
    style.textContent = `
      #up-panel {
        position: fixed;
        top: 0;
        bottom: 14px;
        right: clamp(10px, 1vw, 20px);
        width: clamp(220px, 18vw, 280px);
        display: flex;
        flex-direction: column;
        background: rgba(2, 8, 18, 0.97);
        border: 1px solid #0d3a3a;
        border-radius: 6px;
        font-family: 'Courier New', monospace;
        z-index: 500;
        pointer-events: none;
        opacity: 0;
        transform: translateY(-6px);
        transition: opacity 0.18s ease, transform 0.18s ease;
        box-shadow: 0 8px 40px rgba(0,0,0,0.7);
      }
      #up-panel.up-open {
        opacity: 1;
        transform: translateY(0);
        pointer-events: all;
      }

      #up-panel-header {
        flex-shrink: 0;
        display: flex; align-items: center; justify-content: space-between;
        padding: 10px 14px;
        border-bottom: 1px solid #0d2e2e;
        background: rgba(0,6,14,0.9);
        border-radius: 6px 6px 0 0;
      }
      #up-panel-title {
        font-size: 11px; letter-spacing: 0.3em; color: #00ffcc;
        text-shadow: 0 0 12px #00ffcc55;
      }
      #up-close-btn {
        background: none; border: 1px solid #0d3535; border-radius: 3px;
        color: #2a7070; font-family: inherit; font-size: 10px;
        letter-spacing: 0.1em; padding: 3px 8px; cursor: pointer;
        transition: all 0.12s;
      }
      #up-close-btn:hover { border-color: #00ffcc55; color: #00ffcc; }

      #up-resource-bar {
        flex-shrink: 0;
        display: flex;
        border-bottom: 1px solid #0a2828;
      }
      .up-res-item {
        flex: 1; display: flex; flex-direction: column; align-items: center;
        padding: 8px 0; gap: 4px;
        border-right: 1px solid #0a2828;
      }
      .up-res-item:last-child { border-right: none; }
      .up-res-label { font-size: 9px; letter-spacing: 0.2em; color: #2a5a5a; }
      .up-res-val   { font-size: 15px; font-weight: bold; }
      .up-res-val.goop { color: #ffaa44; text-shadow: 0 0 8px #ffaa4444; }
      .up-res-val.cyan { color: #00ffcc; text-shadow: 0 0 8px #00ffcc44; }

      .up-grid {
        flex: 1 1 0;
        min-height: 0;
        overflow-y: scroll;
        overflow-x: hidden;
        display: flex; flex-direction: column; gap: 6px;
        padding: 10px 12px 14px;
      }
      .up-grid::-webkit-scrollbar       { width: 5px; }
      .up-grid::-webkit-scrollbar-track { background: #030d12; }
      .up-grid::-webkit-scrollbar-thumb { background: #0d4040; border-radius: 3px; }

      .up-card {
        flex-shrink: 0;
        border-radius: 5px; padding: 10px 12px;
        display: flex; flex-direction: column; gap: 7px;
        position: relative;
        border: 1px solid #0a2020;
        background: rgba(0,8,16,0.85);
        transition: border-color 0.12s;
      }
      .up-available             { border-color: #0d4040; background: rgba(0,10,22,0.95); }
      .up-available:hover       { border-color: #1a6060; }
      .up-purchased             { opacity: 0.35; }
      .up-locked                { opacity: 0.2; }
      .up-broke                 { border-color: #2a1a00 !important; }
      .up-drone-card.up-available           { border-color: #004a3a; background: rgba(0,14,12,0.95); }
      .up-drone-card.up-available:hover     { border-color: #007a5a; }

      .up-card-top {
        display: flex; align-items: center; justify-content: space-between;
      }
      .up-badge {
        font-size: 9px; letter-spacing: 0.18em;
      }
      .up-badge-done  { color: #00aa66; }
      .up-badge-avail { color: #3a8888; }
      .up-badge-lock  { color: #2a3a3a; }
      .up-count-badge {
        font-size: 10px; letter-spacing: 0.1em;
        color: #00ffcc88; background: rgba(0,255,204,0.07);
        border: 1px solid #00ffcc22; border-radius: 3px;
        padding: 1px 6px;
      }

      .up-name {
        font-size: 12px; font-weight: bold; color: #7efff5;
        letter-spacing: 0.08em; line-height: 1.35;
      }
      .up-drone-card .up-name { color: #00ffcc; font-size: 13px; }

      .up-cost-row { display: flex; gap: 6px; flex-wrap: wrap; }
      .up-cost-item {
        font-size: 11px; border-radius: 3px; padding: 3px 8px;
        letter-spacing: 0.05em;
      }
      .up-cost-item.can-afford  { background: rgba(0,180,100,0.1); border: 1px solid #004a2a; color: #00cc77; }
      .up-cost-item.cant-afford { background: rgba(180,60,0,0.12); border: 1px solid #3a1a00; color: #884400; }
      .up-cost-item em { font-style: normal; opacity: 0.65; }

      .up-btn {
        padding: 8px 0; width: 100%;
        background: rgba(0,255,204,0.04); border: 1px solid #1a5a5a;
        color: #00ffcc; cursor: pointer;
        font-family: inherit; font-size: 11px; letter-spacing: 0.22em;
        border-radius: 4px;
        transition: background 0.1s, border-color 0.1s, transform 0.08s;
      }
      .up-btn:hover:not(.up-btn-broke) {
        background: rgba(0,255,204,0.14);
        border-color: #00ffcc;
        transform: translateY(-1px);
      }
      .up-btn:active:not(.up-btn-broke) { transform: translateY(1px); }
      .up-btn-drone {
        padding: 10px 0; font-size: 12px; font-weight: bold;
        letter-spacing: 0.18em; border-color: #006644;
      }
      .up-btn-drone:hover:not(.up-btn-broke) {
        background: rgba(0,255,180,0.15) !important;
        border-color: #00ffcc !important;
      }
      .up-btn-broke { border-color: #2a1800; color: #4a2800; cursor: not-allowed; background: none; }

      @keyframes upFlash {
        0%   { background: rgba(0,255,180,0.18); box-shadow: 0 0 0 transparent; }
        50%  { box-shadow: 0 0 24px #00ffcc44; }
        100% { background: inherit; box-shadow: 0 0 0 transparent; }
      }
      .up-flash { animation: upFlash 0.4s ease-out forwards; }

      @keyframes upFail {
        0%,100% { transform: translateX(0); }
        25%     { transform: translateX(-5px); }
        75%     { transform: translateX(5px); }
      }
      .up-fail { animation: upFail 0.35s ease-out; border-color: #660000 !important; }

      @keyframes upShake {
        0%,100% { transform: scale(1); }
        25%     { transform: translateX(-3px) scale(1.01); }
        75%     { transform: translateX(3px) scale(1.01); }
      }
      .up-shake { animation: upShake 0.3s ease-out; }

      .up-pop {
        position: absolute; top: 50%; left: 50%;
        transform: translate(-50%, -50%);
        font-family: 'Courier New', monospace; font-size: 11px;
        letter-spacing: 0.2em; color: #00ffcc;
        text-shadow: 0 0 10px #00ffcc;
        pointer-events: none; z-index: 10;
        animation: upPopAnim 0.8s ease-out forwards;
      }
      .up-pop-drone { font-size: 14px; font-weight: bold; }
      @keyframes upPopAnim {
        0%   { opacity: 1; transform: translate(-50%,-50%) scale(0.85); }
        40%  { opacity: 1; transform: translate(-50%,-80%) scale(1.1); }
        100% { opacity: 0; transform: translate(-50%,-130%) scale(1); }
      }
    `;
    document.head.appendChild(style);
    return panel;
  }
}
