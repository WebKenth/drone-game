/**
 * AISpeechSystem.ts — Jarvis/EDI voice companion via Web SpeechSynthesis.
 * Throttled to 1 line per CONFIG.speechMinInterval seconds.
 * Priority queue: higher priority interrupts lower unless cooldown active.
 */
import { CONFIG }     from '@/config';
import { globalEvents } from '@/core/EventSystem';
import type { System } from '@/types/System';

interface SpeechEntry {
  line:     string;
  priority: number;
}

export class AISpeechSystem implements System {
  private readonly synth   = window.speechSynthesis;
  private queue:   SpeechEntry[] = [];
  private cooldown = 0;
  private voice:   SpeechSynthesisVoice | null = null;

  constructor() {
    // Pick a pleasant voice when available
    const loadVoices = () => {
      const voices = this.synth.getVoices();
      this.voice = voices.find(v =>
        v.lang.startsWith('en') && (v.name.includes('Google') || v.name.includes('Samantha'))
      ) ?? voices.find(v => v.lang.startsWith('en')) ?? null;
    };
    if (this.synth.getVoices().length > 0) loadVoices();
    else this.synth.addEventListener('voiceschanged', loadVoices, { once: true });

    // Wire up global events → canned lines
    this.wireEvents();
  }

  say(line: string, priority = 1): void {
    globalEvents.emit('speech:queue', { line, priority });
    // If higher priority than head of queue or queue empty, push front
    const entry: SpeechEntry = { line, priority };
    const insertIdx = this.queue.findIndex(e => e.priority < priority);
    if (insertIdx === -1) this.queue.push(entry);
    else this.queue.splice(insertIdx, 0, entry);
  }

  update(delta: number, _elapsed: number): void {
    if (this.cooldown > 0) {
      this.cooldown -= delta;
      return;
    }
    if (this.queue.length === 0 || this.synth.speaking) return;

    const entry = this.queue.shift()!;
    this.speak(entry.line);
    this.cooldown = CONFIG.speechMinInterval;
  }

  private speak(line: string): void {
    const utt  = new SpeechSynthesisUtterance(line);
    utt.rate   = 1.0;
    utt.pitch  = 0.85;
    utt.volume = 0.9;
    if (this.voice) utt.voice = this.voice;
    this.synth.speak(utt);
  }

  private wireEvents(): void {
    // TTS kept to a minimum — notifications handle the rest.
    // Only fire on high-importance one-shot events.
    globalEvents.on('upgrade:purchased', ({ upgradeId }) => {
      this.say(`Upgrade installed: ${upgradeId.replace(/_/g, ' ')}.`, 4);
    });
  }
}
