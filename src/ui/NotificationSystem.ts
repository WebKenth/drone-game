/**
 * NotificationSystem.ts — Animated toast notifications in the lower-right corner.
 * Listens to globalEvents and pops up a styled card for each relevant event.
 * No TTS dependency.
 */
import { globalEvents } from '@/core/EventSystem';

interface Toast {
  el:      HTMLElement;
  ttl:     number;   // seconds remaining
  total:   number;   // initial duration (for progress bar)
}

const ICONS: Record<string, string> = {
  info:     '◈',
  success:  '✓',
  warning:  '⚠',
  resource: '◆',
  drone:    '⬡',
  fab:      '⚙',
  upgrade:  '▲',
};

export type NotifKind = 'info' | 'success' | 'warning' | 'resource' | 'drone' | 'fab' | 'upgrade';

export class NotificationSystem {
  private readonly container: HTMLElement;
  private readonly active: Toast[] = [];
  private lastFrame = performance.now();

  constructor() {
    this.container = this.buildContainer();
    document.body.appendChild(this.container);
    this.wireEvents();
    requestAnimationFrame(() => this.tick());
  }

  // ── Public API ───────────────────────────────────────────────────────────

  push(message: string, kind: NotifKind = 'info', duration = 4): void {
    const el = document.createElement('div');
    el.className = `notif notif-${kind}`;
    el.innerHTML = `
      <span class="notif-icon">${ICONS[kind] ?? '◈'}</span>
      <span class="notif-msg">${message}</span>
      <div class="notif-bar"><div class="notif-bar-fill"></div></div>
    `;
    // Dismiss on click
    el.addEventListener('click', () => this.dismiss(el));

    this.container.prepend(el);

    // Force reflow then animate in
    el.getBoundingClientRect();
    el.classList.add('notif-enter');

    this.active.push({ el, ttl: duration, total: duration });

    // Cap at 6 visible toasts
    if (this.active.length > 6) {
      const oldest = this.active.shift()!;
      this.dismiss(oldest.el);
    }
  }

  // ── Internal ─────────────────────────────────────────────────────────────

  private tick(): void {
    const now   = performance.now();
    const delta = (now - this.lastFrame) / 1000;
    this.lastFrame = now;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const t = this.active[i]!;
      t.ttl -= delta;
      const pct = Math.max(0, t.ttl / t.total) * 100;
      const fill = t.el.querySelector<HTMLElement>('.notif-bar-fill');
      if (fill) fill.style.width = `${pct}%`;

      if (t.ttl <= 0) {
        this.active.splice(i, 1);
        this.dismiss(t.el);
      }
    }

    requestAnimationFrame(() => this.tick());
  }

  private dismiss(el: HTMLElement): void {
    el.classList.remove('notif-enter');
    el.classList.add('notif-exit');
    el.addEventListener('transitionend', () => el.remove(), { once: true });
  }

  private wireEvents(): void {
    globalEvents.on('asteroid:depleted', ({ asteroidId }) => {
      this.push(`Asteroid ${asteroidId.slice(-4)} fully mined`, 'resource', 4);
    });

    globalEvents.on('upgrade:purchased', ({ upgradeId }) => {
      this.push(`Upgrade installed: ${upgradeId.replace(/_/g, ' ')}`, 'upgrade', 5);
    });

    globalEvents.on('fabrication:done', ({ recipeId }) => {
      this.push(`Fabricated: ${recipeId.replace(/_/g, ' ')}`, 'fab', 5);
    });

    globalEvents.on('refinery:tick', ({ goopGained }) => {
      if (goopGained >= 10) {
        this.push(`Refinery: +${Math.round(goopGained)} goop`, 'resource', 3);
      }
    });

    globalEvents.on('drone:docked', ({ droneId }) => {
      this.push(`Drone ${droneId} returned to bay`, 'drone', 3);
    });

    globalEvents.on('mode:switch', ({ to }) => {
      const labels: Record<string, string> = {
        interior: 'Interior Mode',
        command:  'Tactical Bridge',
      };
      this.push(labels[to] ?? to, 'info', 3);
    });
  }

  private buildContainer(): HTMLElement {
    const el = document.createElement('div');
    el.id = 'notif-container';

    const style = document.createElement('style');
    style.textContent = `
      #notif-container {
        position: fixed;
        bottom: 24px;
        right: 24px;
        width: 320px;
        display: flex;
        flex-direction: column-reverse;
        gap: 8px;
        z-index: 8000;
        pointer-events: none;
      }

      .notif {
        pointer-events: all;
        background: rgba(4, 12, 22, 0.92);
        border-left: 3px solid #2a6a6a;
        border-radius: 4px;
        padding: 10px 14px 16px;
        font-family: 'Courier New', monospace;
        font-size: 12px;
        color: #7efff5;
        display: flex;
        align-items: flex-start;
        gap: 10px;
        position: relative;
        overflow: hidden;
        cursor: pointer;
        box-shadow: 0 2px 16px rgba(0,0,0,0.5);
        opacity: 0;
        transform: translateX(24px);
        transition: opacity 0.2s ease, transform 0.2s ease;
      }
      .notif-enter {
        opacity: 1;
        transform: translateX(0);
      }
      .notif-exit {
        opacity: 0;
        transform: translateX(32px);
      }

      .notif-icon {
        font-size: 14px;
        margin-top: 1px;
        flex-shrink: 0;
      }
      .notif-msg {
        flex: 1;
        line-height: 1.5;
        letter-spacing: 0.04em;
      }

      /* Progress bar at bottom */
      .notif-bar {
        position: absolute;
        bottom: 0; left: 0; right: 0;
        height: 2px;
        background: rgba(255,255,255,0.06);
      }
      .notif-bar-fill {
        height: 100%;
        width: 100%;
        transition: width 0.1s linear;
      }

      /* Kind colours */
      .notif-info     { border-color: #2a6a8a; color: #7ecfff; }
      .notif-info     .notif-icon    { color: #5aafff; }
      .notif-info     .notif-bar-fill { background: #5aafff; }

      .notif-success  { border-color: #2a7a4a; color: #7effc5; }
      .notif-success  .notif-icon    { color: #3aff8a; }
      .notif-success  .notif-bar-fill { background: #3aff8a; }

      .notif-warning  { border-color: #7a5a1a; color: #ffcc6a; }
      .notif-warning  .notif-icon    { color: #ffaa00; }
      .notif-warning  .notif-bar-fill { background: #ffaa00; }

      .notif-resource { border-color: #2a7a5a; color: #7effd5; }
      .notif-resource .notif-icon    { color: #00ffaa; }
      .notif-resource .notif-bar-fill { background: #00ffaa; }

      .notif-drone    { border-color: #3a4a8a; color: #aabfff; }
      .notif-drone    .notif-icon    { color: #7a9fff; }
      .notif-drone    .notif-bar-fill { background: #7a9fff; }

      .notif-fab      { border-color: #5a3a7a; color: #dfaaff; }
      .notif-fab      .notif-icon    { color: #bf7aff; }
      .notif-fab      .notif-bar-fill { background: #bf7aff; }

      .notif-upgrade  { border-color: #7a5a1a; color: #ffd97a; }
      .notif-upgrade  .notif-icon    { color: #ffbb33; }
      .notif-upgrade  .notif-bar-fill { background: #ffbb33; }
    `;
    document.head.appendChild(style);
    return el;
  }
}
