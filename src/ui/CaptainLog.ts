/**
 * CaptainLog.ts — A scrolling mission-log / event journal.
 * Appended by globalEvents so the player has full history.
 */
import { globalEvents } from '@/core/EventSystem';

export class CaptainLog {
  private readonly el:   HTMLElement;
  private readonly list: HTMLElement;
  private visible = false;
  private readonly entries: string[] = [];

  constructor() {
    this.el   = this.buildDOM();
    this.list = this.el.querySelector('.log-list')!;
    document.getElementById('ui-root')!.appendChild(this.el);

    this.bindEvents();
    this.log('Captain\'s log initialized. Systems online.');

    // Toggle with L key (Tab is used for upgrades in command mode)
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyL') {
        e.preventDefault();
        this.toggle();
      }
    });
  }

  log(message: string): void {
    const now  = new Date();
    const time = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
    this.entries.push(`[${time}] ${message}`);
    if (this.entries.length > 100) this.entries.shift();
    if (this.visible) this.render();
  }

  toggle(): void {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'flex' : 'none';
    if (this.visible) this.render();
  }

  private render(): void {
    this.list.innerHTML = this.entries
      .slice(-30)
      .map(e => `<div class="log-entry">${e}</div>`)
      .join('');
    this.list.scrollTop = this.list.scrollHeight;
  }

  private bindEvents(): void {
    globalEvents.on('drone:returned', ({ droneId, ore }) => {
      this.log(`Drone ${droneId.slice(-4)} returned: ${Math.round(ore)} ore`);
    });
    globalEvents.on('asteroid:depleted', ({ asteroidId }) => {
      this.log(`Asteroid ${asteroidId.slice(-4)} fully depleted.`);
    });
    globalEvents.on('upgrade:purchased', ({ upgradeId }) => {
      this.log(`Upgrade purchased: ${upgradeId}`);
    });
    globalEvents.on('fabrication:done', ({ recipeId }) => {
      this.log(`Fabrication complete: ${recipeId}`);
    });
    globalEvents.on('mode:switch', ({ to }) => {
      this.log(`Mode switched → ${to}`);
    });
    globalEvents.on('resource:changed', ({ resource, value }) => {
      if (resource === 'metal' && Math.round(value) % 50 === 0 && value > 0) {
        this.log(`Metal reserves: ${Math.floor(value)}`);
      }
    });
  }

  private buildDOM(): HTMLElement {
    const el = document.createElement('div');
    el.id = 'captain-log';
    el.style.display = 'none';
    el.innerHTML = `
      <div class="log-header">CAPTAIN'S LOG <span class="log-sub">[TAB to toggle]</span></div>
      <div class="log-list"></div>
    `;
    const style = document.createElement('style');
    style.textContent = `
      #captain-log {
        position:fixed; bottom:60px; left:50%;
        transform:translateX(-50%);
        width:500px; max-height:220px;
        background:rgba(2,10,18,0.92);
        border:1px solid #1a4a4a; border-radius:4px;
        color:#7efff5; font-family:'Courier New',monospace;
        flex-direction:column; pointer-events:all; z-index:20;
      }
      .log-header {
        padding:8px 12px; font-size:11px; letter-spacing:0.2em;
        border-bottom:1px solid #1a3a3a; color:#3a8a8a;
      }
      .log-sub { color:#1a4a4a; margin-left:8px; }
      .log-list { padding:8px 12px; overflow-y:auto; flex:1; font-size:11px; line-height:1.7; }
      .log-entry { color:#5aafaf; }
      .log-entry:last-child { color:#7efff5; }
    `;
    document.head.appendChild(style);
    return el;
  }
}
