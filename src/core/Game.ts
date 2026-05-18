/**
 * Game.ts — The heart of Asteroid Carrier.
 * Orchestrates all systems, entities, modes, and the game loop.
 */
import * as THREE from 'three';
import { GameLoop }        from './GameLoop';
import { SceneManager }    from './SceneManager';
import { PhysicsWorld }    from './PhysicsWorld';
import { InputManager }    from './InputManager';
import { AssetLoader }     from './AssetLoader';
import { globalEvents }    from './EventSystem';
import { InteriorMode }    from '@/modes/InteriorMode';
import { CommandMode }     from '@/modes/CommandMode';
import { ModeSwitcher }    from '@/modes/ModeSwitcher';
import { ResourceSystem }  from '@/systems/ResourceSystem';
import { DroneFleetManager } from '@/systems/DroneFleetManager';
import { RefinerySystem }  from '@/systems/RefinerySystem';
import { FabricationSystem } from '@/systems/FabricationSystem';
import { UpgradeSystem }   from '@/systems/UpgradeSystem';
import { AISpeechSystem }  from '@/systems/AISpeechSystem';
import { HUD }             from '@/ui/HUD';
import { NotificationSystem } from '@/ui/NotificationSystem';
import { UpgradePanel }    from '@/ui/UpgradePanel';
import { Ship }            from '@/entities/Ship';
import { ProceduralAsteroid } from '@/utils/ProceduralAsteroid';
import { SaveManager }     from '@/utils/SaveManager';
import { PauseMenu }       from '@/ui/PauseMenu';
import { CONFIG }          from '@/config';
import type { Entity }     from '@/entities/Entity';
import type { System }     from '@/types/System';

export class Game {
  // ── Core ──────────────────────────────────────────────────────────────────
  public readonly canvas:    HTMLCanvasElement;
  public readonly scene:     SceneManager;
  public readonly physics:   PhysicsWorld;
  public readonly input:     InputManager;
  public readonly assets:    AssetLoader;
  private readonly loop:     GameLoop;

  // ── Mode ──────────────────────────────────────────────────────────────────
  private currentMode: 'interior' | 'command' = 'interior';
  private interiorMode!: InteriorMode;
  public  commandMode!:  CommandMode;
  private modeSwitcher!: ModeSwitcher;

  // ── Entities & Systems ────────────────────────────────────────────────────
  private readonly entities = new Set<Entity>();
  private readonly systems:  System[] = [];

  public resources!:    ResourceSystem;
  public drones!:       DroneFleetManager;
  public refinery!:     RefinerySystem;
  public fabrication!:  FabricationSystem;
  public upgrades!:     UpgradeSystem;
  public speech!:       AISpeechSystem;
  public hud!:          HUD;
  public notifications!: NotificationSystem;
  public upgradePanel!: UpgradePanel;
  public ship!:         Ship;
  public saveManager!:  SaveManager;
  public pauseMenu!:    PauseMenu;

  /** True while save data is being restored — suppresses cosmetic side-effects. */
  public isRestoring = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas  = canvas;
    this.scene   = new SceneManager(canvas);
    this.physics = new PhysicsWorld();
    this.input   = new InputManager();
    this.assets  = new AssetLoader();
    this.loop    = new GameLoop(this.update, this.render, this.physics);
  }

  async init(): Promise<void> {
    this.setLoadingStatus('Loading assets…', 0);

    // Asset manifest (placeholder paths — swap for real .glb files)
    this.assets.onProgress = (loaded, total, item) => {
      this.setLoadingStatus(`Loading ${item}…`, loaded / total);
    };
    await this.assets.loadManifest({
      models:   {
        carrier: '/models/carrier.glb',
        drone:   '/models/drone.glb',
        station: '/models/station.glb',
      },
      textures: {
        asteroidNoise: '/textures/asteroid_noise.png',
      },
    }).catch(() => {
      console.warn('[AssetLoader] Some assets missing — using procedural fallbacks.');
    });

    this.setLoadingStatus('Building world…', 0.7);

    // ── Systems (order matters) ────────────────────────────────────────────
    this.resources   = new ResourceSystem();
    this.upgrades    = new UpgradeSystem(this.resources);
    this.refinery    = new RefinerySystem(this.resources);
    this.fabrication = new FabricationSystem(this.resources, this.upgrades);
    this.speech      = new AISpeechSystem();
    this.saveManager = new SaveManager(this);
    this.hud           = new HUD(this.resources, this.upgrades, this.fabrication);
    this.notifications = new NotificationSystem();
    this.upgradePanel  = new UpgradePanel(this.upgrades, this);
    this.pauseMenu     = new PauseMenu(this);

    this.systems.push(
      this.resources, this.upgrades, this.refinery,
      this.fabrication, this.speech, this.hud,
    );

    // ── Ship ──────────────────────────────────────────────────────────────
    this.ship = new Ship(this.scene, this.physics, this.assets);
    this.ship.init();
    this.addEntity(this.ship);

    // ── Asteroid belt ─────────────────────────────────────────────────────
    const belt = new ProceduralAsteroid();
    const asteroidMesh = belt.createBelt(CONFIG.asteroidCount, this.scene.scenes.command);
    this.scene.add('command', asteroidMesh);

    // ── Drone fleet ───────────────────────────────────────────────────────
    this.drones = new DroneFleetManager(this.scene, this.resources);
    this.systems.push(this.drones);

    // ── Modes ─────────────────────────────────────────────────────────────
    this.interiorMode = new InteriorMode(this);
    this.commandMode  = new CommandMode(this);
    this.modeSwitcher = new ModeSwitcher(this, this.interiorMode, this.commandMode);

    // Spawn the one refinery that RefinerySystem starts with
    this.commandMode.addRefineryBuilding();

    // Start directly in command (exterior) view
    this.currentMode = 'command';
    this.commandMode.enter();
    this.scene.beginTransition('command');

    // ── Load existing save, or seed fresh-game resources ─────────────────
    const didLoad = this.saveManager.load();
    if (!didLoad) {
      // First run — spawn initial drones and seed starting goop
      this.drones.restoreToCount(CONFIG.droneInitialCount);
      this.resources.add('goop', 500);
    }

    // ── Global event hooks ────────────────────────────────────────────────
    globalEvents.on('mode:switch', ({ to }) => this.modeSwitcher.switchTo(to));
    globalEvents.on('game:save',   () => this.saveManager.save());
    globalEvents.on('game:load',   () => this.saveManager.load());

    // Auto-save every 60 s
    setInterval(() => this.saveManager.save(), 60_000);

    this.setLoadingStatus('Systems online.', 1.0);
    await this.sleep(600);
    this.hideLoadingScreen();

    this.speech.say('Systems online. Welcome back, Commander.', 10);
    this.loop.start();
  }

  switchMode(mode: 'interior' | 'command'): void {
    if (mode === this.currentMode) return;
    this.currentMode = mode;
    if (mode === 'interior') {
      this.commandMode.exit();
      this.interiorMode.enter();
      this.scene.beginTransition('interior');
    } else {
      this.interiorMode.exit();
      this.commandMode.enter();
      this.scene.beginTransition('command');
    }
    globalEvents.emit('mode:switch', { to: mode });
  }

  addEntity(entity: Entity): void {
    this.entities.add(entity);
  }

  removeEntity(entity: Entity): void {
    entity.onRemove();
    this.entities.delete(entity);
  }

  // ── Main loop callbacks ──────────────────────────────────────────────────

  private update = (delta: number, elapsed: number): void => {
    // Active mode update
    if (this.currentMode === 'interior') {
      this.interiorMode.update(delta);
    } else {
      this.commandMode.update(delta);
    }

    // Entity updates
    for (const entity of this.entities) {
      if (entity.alive) entity.update(delta);
      else this.removeEntity(entity);
    }

    // System updates
    for (const system of this.systems) {
      system.update(delta, elapsed);
    }

    // Scene transition
    this.scene.updateTransition(delta);

    this.input.flush();
  };

  private render = (): void => {
    this.scene.render();
  };

  // ── Helpers ───────────────────────────────────────────────────────────────

  private setLoadingStatus(text: string, progress: number): void {
    const bar = document.getElementById('loading-bar-inner');
    const status = document.getElementById('loading-status');
    if (bar)    bar.style.width = `${Math.round(progress * 100)}%`;
    if (status) status.textContent = text.toUpperCase();
  }

  private hideLoadingScreen(): void {
    const el = document.getElementById('loading-screen');
    if (!el) return;
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 900);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
  }
}
