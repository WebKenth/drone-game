/**
 * CommandMode.ts — Tactical bridge overlay.
 *
 * Camera  : right-click HOLD + drag to orbit; scroll to zoom.
 * Select  : left-click an asteroid to target it.
 * Launch  : press E to send an idle drone to the targeted asteroid.
 * Upgrades: Tab opens the upgrade panel.
 */
import * as THREE from 'three';
import { Asteroid, type AsteroidType } from '@/entities/Asteroid';
import { CARRIER }      from '@/constants';
import { globalEvents } from '@/core/EventSystem';
import type { Game }    from '@/core/Game';
import type { Drone }   from '@/entities/Drone';
import { shotIntervalForBarrels } from '@/systems/DroneFleetManager';

const ORBIT_SPEED = 1.2;
const MOUSE_SENS  = 0.004;
const MIN_ZOOM    = 40;
const MAX_ZOOM    = 500;

export class CommandMode {
  private readonly game:   Game;
  private readonly camera: THREE.PerspectiveCamera;

  // Orbit state
  private orbitAngle  = 0;
  private orbitPitch  = 0.45;   // elevation in radians; 0 = horizon, +π/2 = zenith
  private orbitRadius = 140;
  // Camera pivot: either carrier origin or a focused asteroid position
  private readonly pivot = new THREE.Vector3(0, 0, 0);
  private readonly targetPivot = new THREE.Vector3(0, 0, 0); // smooth lerp target
  private focusMode: 'carrier' | 'asteroid' = 'carrier';

  // Right-click drag
  private rightDown = false;

  // Mouse NDC updated on every mousemove
  private readonly mouseNDC = new THREE.Vector2(0, 0);

  // Raycaster for click-to-select
  private readonly raycaster = new THREE.Raycaster();

  // Currently selected asteroid
  public  targeted:  Asteroid | null = null;
  private prevLaunchKey = false;
  private launchHoldTimer = 0;
  private hudThrottleTimer = 0;
  private compactFleet = false;

  // Scene visuals
  private targetRing!:     THREE.Mesh;
  private ghostRoute!:     THREE.Line;
  private cmdHUDEl!:       HTMLElement;
  private fleetPanelEl!:   HTMLElement;
  private lastGhostTarget: Asteroid | null = null;

  // Refinery buildings on the carrier deck
  private refineryBuildings: Array<{
    group:      THREE.Group;
    glow:       THREE.PointLight;
    windowMat:  THREE.MeshBasicMaterial;
    smokeParts: THREE.Points;
    smokeVels:  Float32Array;
    active:     boolean;
    progress:   number;   // 0‥1 while processing
  }> = [];
  // Max refinery slots along the deck
  private static readonly MAX_REFINERIES = 6;
  // Slot positions (port side of deck, evenly spaced Z)
  private static readonly REFINERY_SLOTS: Array<{ x: number; z: number }> = Array.from(
    { length: CommandMode.MAX_REFINERIES },
    (_, i) => ({ x: -9, z: -35 + i * 14 }),
  );

  public readonly asteroids: Asteroid[] = [];

  // Stats tracking for sparkline
  private oreEvents:  { t: number; v: number }[] = [];
  private goopEvents: { t: number; v: number }[] = [];
  private statsTimer  = 0;
  private statCtx:    CanvasRenderingContext2D | null = null;
  private minimapCtx: CanvasRenderingContext2D | null = null;

  constructor(game: Game) {
    this.game = game;

    this.camera = new THREE.PerspectiveCamera(
      55, window.innerWidth / window.innerHeight, 1, 60000,
    );
    (game.scene.cameras as Record<string, THREE.Camera>)['command'] = this.camera;
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    });

    this.buildSceneVisuals();
    this.spawnAsteroidField();
    this.buildCommandHUD();
    this.syncCamera();

    const canvas = game.canvas;

    // Right-click drag to orbit
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 2) { this.rightDown = true; e.preventDefault(); }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.rightDown = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Track mouse position for raycasting; right-drag orbits
    canvas.addEventListener('mousemove', (e) => {
      if (this.game.scene.key !== 'command') return;
      const rect = canvas.getBoundingClientRect();
      this.mouseNDC.set(
        ((e.clientX - rect.left) / rect.width)  *  2 - 1,
        -((e.clientY - rect.top)  / rect.height) *  2 + 1,
      );
      if (this.rightDown) {
        this.orbitAngle += e.movementX * MOUSE_SENS;
        // Full spherical freedom: clamp just shy of poles to avoid gimbal flip
        this.orbitPitch = Math.max(-1.55,
          Math.min(1.55, this.orbitPitch - e.movementY * MOUSE_SENS));
        this.syncCamera();
      }
    });

    // Left-click to select asteroid
    canvas.addEventListener('click', (e) => {
      if (e.button !== 0) return;
      if (this.game.scene.key !== 'command') return;
      this.selectAsteroidAtMouse();
    });

    // Scroll to zoom — disabled when cursor is over the fleet manager or upgrade panel
    window.addEventListener('wheel', (e) => {
      if (this.game.scene.key !== 'command') return;
      const fp = document.getElementById('cmd-fleet-section');
      if (fp && fp.matches(':hover')) return;
      const up = document.getElementById('up-panel');
      if (up && up.matches(':hover')) return;
      this.orbitRadius = Math.max(MIN_ZOOM,
        Math.min(MAX_ZOOM, this.orbitRadius + e.deltaY * 0.2));
      this.syncCamera();
    }, { passive: true });

    // Track resource income for sparklines
    globalEvents.on('resource:changed', ({ resource, delta }) => {
      if (delta <= 0) return;
      const now = performance.now();
      if (resource === 'rawOre') this.oreEvents.push({ t: now, v: delta });
      if (resource === 'goop')   this.goopEvents.push({ t: now, v: delta });
    });

    // Respawn asteroid when one is fully mined
    globalEvents.on('asteroid:depleted', () => this.spawnSingleAsteroid());

    // Refinery animation triggers
    globalEvents.on('refinery:active', ({ index }) => {
      const b = this.refineryBuildings[index];
      if (b) { b.active = true; b.progress = 0; }
    });
    globalEvents.on('refinery:idle', ({ index, goopGained }) => {
      const b = this.refineryBuildings[index];
      if (b) {
        b.active = false;
        this.spawnRefineryPopup(index, goopGained);
      }
    });
    globalEvents.on('refinery:upgraded', ({ index, level }) => {
      const b = this.refineryBuildings[index];
      if (b) this.spawnRefineryUpgradePopup(index, level);
    });
  }

  // ── Scene ─────────────────────────────────────────────────────────────

  private buildSceneVisuals(): void {
    this.buildUragaCarrier();

    // Target ring (billboard)
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x00ffcc, side: THREE.DoubleSide, transparent: true, opacity: 0.85,
    });
    this.targetRing = new THREE.Mesh(new THREE.RingGeometry(1, 1.18, 48), ringMat);
    this.targetRing.visible = false;
    this.game.scene.add('command', this.targetRing);

    // Ghost route line (hidden until target selected)
    const ghostMat = new THREE.LineBasicMaterial({
      color: 0x00ffaa, transparent: true, opacity: 0.4,
    });
    const ghostGeo = new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: 80 }, () => new THREE.Vector3())
    );
    this.ghostRoute = new THREE.Line(ghostGeo, ghostMat);
    this.ghostRoute.visible = false;
    this.game.scene.add('command', this.ghostRoute);

    // Star field
    const starPos = new Float32Array(3000 * 3);
    for (let i = 0; i < starPos.length; i++) starPos[i] = (Math.random() - 0.5) * 80000;
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.game.scene.add('command', new THREE.Points(starGeo,
      new THREE.PointsMaterial({ color: 0xffffff, size: 5, sizeAttenuation: true })));
  }

  /** Uraga-class fleet carrier: flat flight deck over twin catamaran hulls. */
  private buildUragaCarrier(): void {
    const add = (m: THREE.Object3D) => this.game.scene.add('command', m);
    const stdMat = (color: number, rough = 0.65, metal = 0.85) =>
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

    const DECK_W  = 32,  DECK_H  = 1.4, DECK_L  = 100;
    const HULL_W  =  7,  HULL_H  = 6,   HULL_L  = 90;
    const HULL_OX = 10;  // offset from center on X axis
    const DECK_Y  =  5;
    const HULL_Y  = -0.5;

    // ── Flight deck ────────────────────────────────────────────────────────
    const deckMat = stdMat(0x1a2332, 0.8, 0.5);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(DECK_W, DECK_H, DECK_L), deckMat);
    deck.position.set(0, DECK_Y, 0);
    deck.castShadow = true;
    add(deck);

    // ── Refinery pad foundations (port side of deck) ─────────────────────
    // These empty pads show where refineries will be built.
    // The actual refinery structures are added via addRefineryBuilding().
    const padMat = new THREE.MeshStandardMaterial({
      color: 0x0e1c2c, roughness: 0.9, metalness: 0.6,
      emissive: 0x001122, emissiveIntensity: 0.15,
    });
    for (const slot of CommandMode.REFINERY_SLOTS) {
      const pad = new THREE.Mesh(new THREE.BoxGeometry(5, 0.12, 5.5), padMat.clone());
      pad.position.set(slot.x, DECK_Y + DECK_H / 2 + 0.06, slot.z);
      add(pad);
      // Corner indicator dots
      for (const cx of [-2, 2]) for (const cz of [-2, 2]) {
        const dot = new THREE.Mesh(
          new THREE.BoxGeometry(0.25, 0.08, 0.25),
          new THREE.MeshBasicMaterial({ color: 0x224466 }),
        );
        dot.position.set(slot.x + cx, DECK_Y + DECK_H / 2 + 0.14, slot.z + cz);
        add(dot);
      }
    }
    // Edge safety lights along starboard side only (port now has refineries)
    for (let z = -44; z <= 44; z += 7) {
      const sx = DECK_W / 2 - 1;
      const dot = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 0.05, 0.3),
        new THREE.MeshBasicMaterial({ color: 0xffffff }),
      );
      dot.position.set(sx, DECK_Y + DECK_H / 2 + 0.01, z);
      add(dot);
      if (z % 14 === 0) {
        const pl = new THREE.PointLight(0xaaddff, 1.0, 16);
        pl.position.set(sx, DECK_Y + 2, z);
        add(pl);
      }
    }

    // ── Port & starboard hulls ────────────────────────────────────────────
    for (const sx of [-HULL_OX, HULL_OX]) {
      // Main hull box
      const hull = new THREE.Mesh(new THREE.BoxGeometry(HULL_W, HULL_H, HULL_L), stdMat(0x151e2b));
      hull.position.set(sx, HULL_Y, 0);
      hull.castShadow = true;
      add(hull);

      // Wedge bow cap (angled nose)
      const bowGeo = new THREE.CylinderGeometry(0, HULL_W / 2, 14, 4, 1, false);
      bowGeo.rotateX(-Math.PI / 2);
      const bow = new THREE.Mesh(bowGeo, stdMat(0x0d1520));
      bow.position.set(sx, HULL_Y, -HULL_L / 2 - 4);
      add(bow);

      // Stern engine cluster (4 exhausts per hull)
      const engineOffsets = [-1.5, 1.5];
      for (const ey of engineOffsets) {
        const exhaustGeo = new THREE.CylinderGeometry(1.1, 0.8, 2.5, 8);
        exhaustGeo.rotateX(Math.PI / 2);
        const exhaust = new THREE.Mesh(exhaustGeo, stdMat(0x080e18, 0.3, 1.0));
        exhaust.position.set(sx, HULL_Y + ey, HULL_L / 2 + 1.2);
        add(exhaust);
        const glow = new THREE.PointLight(0x3366ff, 8, 50);
        glow.position.set(sx, HULL_Y + ey, HULL_L / 2 + 3);
        add(glow);
        // Glowing ring inside
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.6, 1.05, 8),
          new THREE.MeshBasicMaterial({ color: 0x2255ff, side: THREE.DoubleSide }),
        );
        ring.rotation.y = Math.PI / 2;
        ring.position.set(sx, HULL_Y + ey, HULL_L / 2 + 2.4);
        add(ring);
      }
    }

    // ── Cross-struts connecting hulls to deck underside ───────────────────
    for (const z of [-35, -10, 15, 40]) {
      const strut = new THREE.Mesh(
        new THREE.BoxGeometry(HULL_OX * 2 + HULL_W, 0.8, 3),
        stdMat(0x111a27, 0.7, 0.9),
      );
      strut.position.set(0, (DECK_Y + HULL_Y) / 2, z);
      strut.scale.y = (DECK_Y - HULL_Y - HULL_H / 2 - DECK_H / 2) / 0.8;
      add(strut);
    }

    // ── Island superstructure (starboard, mid-ship) ───────────────────────
    const island = new THREE.Mesh(new THREE.BoxGeometry(4, 5, 18), stdMat(0x1c2e45));
    island.position.set(DECK_W / 2 - 2.5, DECK_Y + DECK_H / 2 + 2.5, -8);
    add(island);
    // Bridge window strip
    const winMat = new THREE.MeshBasicMaterial({ color: 0x88ccff });
    const windows = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1, 14), winMat);
    windows.position.set(DECK_W / 2 - 0.4, DECK_Y + DECK_H / 2 + 4.5, -8);
    add(windows);
    // Mast
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 7, 6), stdMat(0x22334c));
    mast.position.set(DECK_W / 2 - 2.5, DECK_Y + DECK_H / 2 + 8.5, -8);
    add(mast);

    // ── Stern hangar mouth ────────────────────────────────────────────────
    const hangarGeo = new THREE.BoxGeometry(6, 3.5, 1.5);
    const hangarMat = new THREE.MeshStandardMaterial({
      color: 0x000000, emissive: 0x001133, emissiveIntensity: 1,
    });
    const hangar = new THREE.Mesh(hangarGeo, hangarMat);
    hangar.position.set(CARRIER.HANGAR_X, DECK_Y - 1, CARRIER.STERN_Z + 0.5);
    add(hangar);
    const hangarGlow = new THREE.PointLight(0x0044ff, 6, 45);
    hangarGlow.position.set(CARRIER.HANGAR_X, DECK_Y - 1, CARRIER.STERN_Z);
    add(hangarGlow);

    // ── Ambient lighting ──────────────────────────────────────────────────
    const ambientLight = new THREE.PointLight(0x334455, 3, 200);
    ambientLight.position.set(0, 20, 0);
    add(ambientLight);
  }

  /**
   * Spawn a refinery building on the next available pad slot.
   * Called by UpgradeSystem when 'refinery_efficiency' is purchased.
   */
  /**
   * Spawn a refinery building on the next available pad slot.
   * Called by Game.ts on init (first building) and by UpgradeSystem on purchase.
   */
  addRefineryBuilding(): void {
    const slotIndex = this.refineryBuildings.length;
    if (slotIndex >= CommandMode.MAX_REFINERIES) return;

    const slot   = CommandMode.REFINERY_SLOTS[slotIndex]!;
    const DECK_Y = 5;
    const DECK_H = 1.4;
    const baseY  = DECK_Y + DECK_H / 2;
    const group  = new THREE.Group();

    const stdMat = (color: number, rough = 0.55, metal = 0.85) =>
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

    // Main processing vessel (squat cylinder)
    const vessel = new THREE.Mesh(
      new THREE.CylinderGeometry(1.6, 1.8, 2.2, 10),
      stdMat(0x2a3f55, 0.5, 0.9),
    );
    vessel.position.set(0, 1.1, 0);
    vessel.castShadow = true;
    group.add(vessel);

    // Dome cap
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1.62, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2),
      stdMat(0x1e3048, 0.4, 0.95),
    );
    dome.position.set(0, 2.2, 0);
    group.add(dome);

    // Exhaust stack
    const stack = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.28, 1.8, 6),
      stdMat(0x111e2e, 0.35, 1.0),
    );
    stack.position.set(0.9, 3.1, 0.4);
    group.add(stack);

    // Goop pipe running to the side
    const pipeGeo = new THREE.CylinderGeometry(0.18, 0.18, 2.8, 6);
    pipeGeo.rotateZ(Math.PI / 2);
    const pipe = new THREE.Mesh(pipeGeo, stdMat(0x334455, 0.4, 1.0));
    pipe.position.set(1.0, 0.5, -0.6);
    group.add(pipe);

    // Emissive window band (colour driven by active state)
    const windowMat = new THREE.MeshBasicMaterial({
      color: 0x112233, side: THREE.DoubleSide, transparent: true, opacity: 0.4,
    });
    const windowBand = new THREE.Mesh(
      new THREE.CylinderGeometry(1.62, 1.62, 0.3, 10, 1, true),
      windowMat,
    );
    windowBand.position.set(0, 1.6, 0);
    group.add(windowBand);

    // Glow light — off by default, lit when active
    const glow = new THREE.PointLight(0xffaa33, 0, 22);
    glow.position.set(0, 2.6, 0);
    group.add(glow);

    // ── Smoke particles emitted from stack tip ──────────────────────────
    const SMOKE_COUNT = 24;
    const smokePos  = new Float32Array(SMOKE_COUNT * 3);
    const smokeVels = new Float32Array(SMOKE_COUNT * 3);  // per-particle velocity
    // Start all particles at the stack tip, velocities randomised upward
    const stackTipY = 4.1;  // approximate world-local Y of stack tip
    for (let i = 0; i < SMOKE_COUNT; i++) {
      smokePos[i * 3 + 0] = 0.9;
      smokePos[i * 3 + 1] = stackTipY + Math.random() * 2;  // stagger initial heights
      smokePos[i * 3 + 2] = 0.4;
      smokeVels[i * 3 + 0] = (Math.random() - 0.5) * 0.3;
      smokeVels[i * 3 + 1] = 0.8 + Math.random() * 0.6;
      smokeVels[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
    }
    const smokeGeo = new THREE.BufferGeometry();
    smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));
    const smokeMat = new THREE.PointsMaterial({
      color: 0x556677, size: 0.55, sizeAttenuation: true,
      transparent: true, opacity: 0,   // hidden when idle
      depthWrite: false,
    });
    const smokeParts = new THREE.Points(smokeGeo, smokeMat);
    group.add(smokeParts);

    group.position.set(slot.x, baseY, slot.z);
    this.game.scene.add('command', group);

    this.refineryBuildings.push({
      group, glow, windowMat, smokeParts, smokeVels, active: false, progress: 0,
    });
  }

  /** Project a refinery building to screen space and show a floating "+N goop" label. */
  private spawnRefineryPopup(index: number, goopGained: number): void {
    const b = this.refineryBuildings[index];
    if (!b) return;

    // World position: top of the dome (~3.8 units above group base)
    const worldPos = new THREE.Vector3();
    b.group.getWorldPosition(worldPos);
    worldPos.y += 3.8;

    // Only show when visible from camera side (dot product check)
    const toCamera = this.camera.position.clone().sub(worldPos);
    if (toCamera.length() > 600) return;

    // Project to NDC then to CSS pixels
    const ndc = worldPos.clone().project(this.camera);
    if (ndc.z > 1) return;   // behind camera
    const x = ( ndc.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-ndc.y * 0.5 + 0.5) * window.innerHeight;

    // Inject keyframe CSS once
    if (!document.getElementById('refinery-popup-style')) {
      const s = document.createElement('style');
      s.id = 'refinery-popup-style';
      s.textContent = `
        .refinery-popup {
          position: fixed;
          font-family: 'Courier New', monospace;
          font-size: 12px;
          font-weight: bold;
          letter-spacing: 0.12em;
          color: #ffcc44;
          text-shadow: 0 0 8px #ff880088;
          pointer-events: none;
          white-space: nowrap;
          z-index: 5000;
          transform: translateX(-50%);
          animation: refineryPopup 1.4s ease-out forwards;
        }
        @keyframes refineryPopup {
          0%   { opacity: 0;   translate: 0 0px;  }
          15%  { opacity: 1;   }
          80%  { opacity: 0.9; translate: 0 -28px; }
          100% { opacity: 0;   translate: 0 -40px; }
        }
      `;
      document.head.appendChild(s);
    }

    const el = document.createElement('div');
    el.className = 'refinery-popup';
    el.textContent = `+${goopGained} GOOP`;
    el.style.left = `${x}px`;
    el.style.top  = `${y}px`;
    document.body.appendChild(el);
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }

  private spawnRefineryUpgradePopup(index: number, level: number): void {
    const b = this.refineryBuildings[index];
    if (!b) return;
    const worldPos = new THREE.Vector3();
    b.group.getWorldPosition(worldPos);
    worldPos.y += 4.5;
    const ndc = worldPos.clone().project(this.camera);
    if (ndc.z > 1) return;
    const x = ( ndc.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-ndc.y * 0.5 + 0.5) * window.innerHeight;

    const el = document.createElement('div');
    el.className = 'refinery-popup';
    el.style.color = '#00ddff';
    el.style.textShadow = '0 0 8px #00ddff88';
    el.textContent = `REFINERY LVL ${level}`;
    el.style.left = `${x}px`;
    el.style.top  = `${y}px`;
    document.body.appendChild(el);
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }

  /**
   * Visually upgrade a refinery building at the given index.
   * Adds an extra glowing ring around the vessel to indicate the new level.
   * Called by UpgradeSystem when refinery_efficiency is purchased at build cap.
   */
  upgradeRefineryBuilding(index: number): void {
    const b = this.refineryBuildings[index];
    if (!b) return;

    // Count existing upgrade rings to offset the next one slightly higher
    const upgradeRings = b.group.children.filter(c => c.userData['upgradeRing']).length;
    const ringY = 1.0 + upgradeRings * 0.55;

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.95 + upgradeRings * 0.18, 0.08, 6, 20),
      new THREE.MeshBasicMaterial({ color: 0x00ddff, transparent: true, opacity: 0.75 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, ringY, 0);
    ring.userData['upgradeRing'] = true;
    b.group.add(ring);

    // Brief flash on the glow to acknowledge the upgrade
    b.glow.intensity = 10;
  }

  /** Animate all refinery buildings each frame. Called from update(). */
  private updateRefineries(delta: number): void {
    const SMOKE_COUNT  = 24;
    const STACK_TIP_Y  = 4.1;
    const SMOKE_RISE   = 3.5;   // height above stack before particle resets

    for (const b of this.refineryBuildings) {
      if (b.active) {
        b.progress = Math.min(1, b.progress + delta);

        // Glow pulses between 2 and 6 intensity using a sine wave
        const pulse = 0.5 + 0.5 * Math.sin(b.progress * Math.PI * 4);
        b.glow.intensity = 2 + pulse * 4;

        // Window band shifts orange → bright yellow at the halfway mark
        const t = b.progress;
        const r = Math.round(0xff);
        const g = Math.round(0x66 + t * (0xff - 0x66));
        b.windowMat.color.setRGB(r / 255, g / 255, 0);
        b.windowMat.opacity = 0.55 + pulse * 0.3;

        // Smoke rises and drifts
        const pos = b.smokeParts.geometry.attributes['position'] as THREE.BufferAttribute;
        (b.smokeParts.material as THREE.PointsMaterial).opacity = 0.35 + pulse * 0.25;
        for (let i = 0; i < SMOKE_COUNT; i++) {
          let py = pos.getY(i);
          py += b.smokeVels[i * 3 + 1]! * delta;
          let px = pos.getX(i) + b.smokeVels[i * 3 + 0]! * delta;
          let pz = pos.getZ(i) + b.smokeVels[i * 3 + 2]! * delta;
          // Reset particle back to stack tip when it escapes
          if (py > STACK_TIP_Y + SMOKE_RISE) {
            px = 0.9; py = STACK_TIP_Y; pz = 0.4;
          }
          pos.setXYZ(i, px, py, pz);
        }
        pos.needsUpdate = true;

      } else {
        // Idle — fade out glow and smoke
        b.glow.intensity    = Math.max(0, b.glow.intensity - delta * 6);
        b.windowMat.opacity = Math.max(0.1, b.windowMat.opacity - delta * 2);
        b.windowMat.color.lerp(new THREE.Color(0x112233), delta * 3);
        const smokeMat = b.smokeParts.material as THREE.PointsMaterial;
        smokeMat.opacity = Math.max(0, smokeMat.opacity - delta * 2);
      }
    }
  }

  /** @deprecated replaced by buildUragaCarrier */
  private buildToblerone(): void {
    const { R, HL, BOW_Z, STERN_Z, RUNWAY_L_X, RUNWAY_L_Y, RUNWAY_R_X, RUNWAY_R_Y } = CARRIER;

    // ── Hull (equilateral triangular prism extruded along Z) ──────────────
    const tri = new THREE.Shape();
    tri.moveTo(0,  R);                              // top vertex
    tri.lineTo( R * Math.sqrt(3) / 2, -R / 2);     // bottom-right
    tri.lineTo(-R * Math.sqrt(3) / 2, -R / 2);     // bottom-left
    tri.closePath();

    const extrudeSettings: THREE.ExtrudeGeometryOptions = {
      depth: HL * 2,
      bevelEnabled: false,
    };
    const hullGeo = new THREE.ExtrudeGeometry(tri, extrudeSettings);
    // Extruded along +Z by default; center it at Z=0
    hullGeo.translate(0, 0, -HL);

    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x1e2f42, roughness: 0.6, metalness: 0.85, emissive: 0x050e1a,
    });
    const hull = new THREE.Mesh(hullGeo, hullMat);
    hull.castShadow = true;
    this.game.scene.add('command', hull);

    // ── Bow detail (wedge nose cap) ───────────────────────────────────────
    const noseTri = new THREE.Shape();
    noseTri.moveTo(0, R * 0.6);
    noseTri.lineTo( R * Math.sqrt(3) / 2 * 0.6, -R * 0.3);
    noseTri.lineTo(-R * Math.sqrt(3) / 2 * 0.6, -R * 0.3);
    noseTri.closePath();
    const noseGeo = new THREE.ExtrudeGeometry(noseTri, { depth: 10, bevelEnabled: false });
    noseGeo.translate(0, 0, BOW_Z - 10);
    const noseMesh = new THREE.Mesh(noseGeo, new THREE.MeshStandardMaterial({
      color: 0x0a1622, roughness: 0.4, metalness: 1.0, emissive: 0x030a11,
    }));
    this.game.scene.add('command', noseMesh);

    // ── Runway strips on the two upper angled faces ───────────────────────
    const runwayDefs = [
      { x: RUNWAY_L_X, y: RUNWAY_L_Y, tilt: CARRIER.RUNWAY_L_TILT },
      { x: RUNWAY_R_X, y: RUNWAY_R_Y, tilt: CARRIER.RUNWAY_R_TILT },
    ];
    for (const rw of runwayDefs) {
      // Long dark strip
      const stripGeo = new THREE.PlaneGeometry(1.6, HL * 1.6);
      const stripMat = new THREE.MeshStandardMaterial({
        color: 0x0a1824, roughness: 0.9, emissive: 0x010509,
      });
      const strip = new THREE.Mesh(stripGeo, stripMat);
      strip.rotation.x = -Math.PI / 2;
      strip.rotation.z = rw.tilt;
      strip.position.set(rw.x, rw.y + 0.05, 0);
      this.game.scene.add('command', strip);

      // Dashed centre-line lights
      for (let z = BOW_Z + 6; z < STERN_Z; z += 10) {
        const lGeo = new THREE.PlaneGeometry(0.25, 3);
        const lMat = new THREE.MeshBasicMaterial({ color: 0xfff0aa });
        const dash = new THREE.Mesh(lGeo, lMat);
        dash.rotation.x = -Math.PI / 2;
        dash.rotation.z = rw.tilt;
        dash.position.set(rw.x, rw.y + 0.08, z);
        this.game.scene.add('command', dash);
      }

      // Edge point lights (blue-white)
      for (let z = BOW_Z + 4; z < STERN_Z; z += 18) {
        const pl = new THREE.PointLight(0x88ccff, 1.2, 22);
        pl.position.set(rw.x, rw.y + 0.5, z);
        this.game.scene.add('command', pl);
      }
    }

    // ── Stern hangar mouth ────────────────────────────────────────────────
    const hangarGeo = new THREE.CylinderGeometry(2.2, 2.2, 1.5, 3);
    hangarGeo.rotateX(Math.PI / 2);
    const hangarMat = new THREE.MeshStandardMaterial({
      color: 0x000000, emissive: 0x001122, emissiveIntensity: 1,
    });
    const hangar = new THREE.Mesh(hangarGeo, hangarMat);
    hangar.position.set(CARRIER.HANGAR_X, CARRIER.HANGAR_Y, STERN_Z + 0.5);
    this.game.scene.add('command', hangar);

    // Hangar glow
    const hangarGlow = new THREE.PointLight(0x0044ff, 5, 40);
    hangarGlow.position.set(CARRIER.HANGAR_X, CARRIER.HANGAR_Y, STERN_Z);
    this.game.scene.add('command', hangarGlow);

    // ── Engine exhausts (bow, three vents) ───────────────────────────────
    const exhaustPositions = [
      new THREE.Vector3(0, R * 0.8, BOW_Z + 2),
      new THREE.Vector3( R * 0.55, -R * 0.3, BOW_Z + 2),
      new THREE.Vector3(-R * 0.55, -R * 0.3, BOW_Z + 2),
    ];
    for (const ep of exhaustPositions) {
      const eg = new THREE.PointLight(0x4488ff, 6, 55);
      eg.position.copy(ep);
      this.game.scene.add('command', eg);
    }

    // ── Hull edge accent lights ───────────────────────────────────────────
    for (let z = -30; z <= 30; z += 20) {
      const al = new THREE.PointLight(0x223344, 0.8, 30);
      al.position.set(0, R + 1, z);
      this.game.scene.add('command', al);
    }
  }

  private spawnAsteroidField(): void {
    for (let i = 0; i < 120; i++) this.spawnSingleAsteroid();
    this.game.drones.asteroids = this.asteroids;
  }

  /** Spawn one asteroid at a random belt position (called on init and on depletion). */
  private spawnSingleAsteroid(): void {
    const angle  = Math.random() * Math.PI * 2;
    const radius = 200 + Math.random() * 500;
    const pos = new THREE.Vector3(
      Math.cos(angle) * radius,
      (Math.random() - 0.5) * 80,
      Math.sin(angle) * radius,
    );

    // Distribution: 55% normal, 30% rich (2× ore), 15% dense (hard, blue)
    const rng = Math.random();
    let type: AsteroidType, scale: number, richness: number;
    if (rng < 0.30) {
      type = 'rich';  scale = 4 + Math.random() * 8;   richness = 0.7 + Math.random() * 0.3;
    } else if (rng < 0.45) {
      type = 'dense'; scale = 2 + Math.random() * 5;   richness = 0.8 + Math.random() * 0.2;
    } else {
      type = 'normal'; scale = 3 + Math.random() * 12; richness = 0.3 + Math.random() * 0.7;
    }

    const a = new Asteroid(pos, scale, richness, type);
    this.asteroids.push(a);
    this.game.scene.add('command', a.mesh);
    this.game.addEntity(a);
  }

  // ── HUD ───────────────────────────────────────────────────────────────

  private buildCommandHUD(): void {
    document.getElementById('cmd-hud')?.remove();

    const el = document.createElement('div');
    el.id = 'cmd-hud';
    el.style.display = 'none';
    el.innerHTML = `
      <div id="cmd-target-info">CLICK AN ASTEROID TO TARGET</div>

      <div id="cmd-top-right">
        <div id="cmd-resources">
          <div class="cmd-res-title">RESOURCES</div>
          <canvas id="cmd-stat-chart" width="224" height="52"></canvas>
          <div class="cmd-res-rows">
            <div class="cmd-res-row">
              <span class="cmd-res-dot ore">◆</span>
              <span class="cmd-res-name">ORE</span>
              <span class="cmd-res-val" id="cmd-res-val-ore">0</span>
              <span class="cmd-res-rate" id="cmd-res-rate-ore"></span>
            </div>
            <div class="cmd-res-row">
              <span class="cmd-res-dot goop">◆</span>
              <span class="cmd-res-name">GOOP</span>
              <span class="cmd-res-val" id="cmd-res-val-goop">0</span>
              <span class="cmd-res-rate" id="cmd-res-rate-goop"></span>
            </div>
          </div>
        </div>
        <div id="cmd-minimap">
          <div id="cmd-minimap-title">TACTICAL — TOP VIEW</div>
          <canvas id="cmd-minimap-canvas" width="220" height="220"></canvas>
        </div>
      </div>

      <div id="cmd-controls">
        <span>RMB <em>orbit</em></span>
        <span>SCROLL <em>zoom</em></span>
        <span class="hi">E <em>launch</em></span>
        <span class="hi">F <em>focus</em></span>
        <span class="hi">H <em>home</em></span>
        <span class="hi">TAB <em>upgrades</em></span>
        <span class="hi">ESC <em>menu</em></span>
      </div>
    `;
    document.getElementById('ui-root')!.appendChild(el);
    this.cmdHUDEl = el;

    // Fleet panel — lives directly on document.body so its fixed height is never
    // constrained by pointer-events:none or flex parents.
    document.getElementById('cmd-fleet-section')?.remove();
    const fp = document.createElement('div');
    fp.id = 'cmd-fleet-section';
    // All layout is inline — no stylesheet dependency for the scroll constraint.
    fp.style.cssText = "position:fixed;top:14px;left:14px;width:480px;display:none;flex-direction:column;background:rgba(0,6,14,0.96);border:1px solid #0d4040;border-radius:6px;box-sizing:border-box;pointer-events:all;font-family:'Courier New',monospace;color:#7efff5;font-size:13px;z-index:200;overflow:hidden";

    // Header — fixed height, never shrinks
    const header = document.createElement('div');
    header.id = 'cmd-fleet-header';
    header.style.cssText = 'flex-shrink:0;padding:10px 12px 8px;border-bottom:1px solid #0a2e2e;display:flex;align-items:center;justify-content:space-between';
    header.innerHTML = `
      <div id="cmd-fleet-title" style="display:flex;align-items:center;gap:8px;font-size:11px;letter-spacing:0.25em;color:#3a8080">
        <span id="cmd-fleet-icon" style="color:#00ffcc;font-size:1.1em">◈</span>
        DRONE FLEET
        <span id="cmd-fleet-count" style="color:#1a5050;font-size:0.85em;background:rgba(0,255,204,0.05);border:1px solid #0a3535;border-radius:3px;padding:1px 6px"></span>
      </div>
      <div style="display:flex;align-items:center;gap:6px">
        <div id="cmd-fleet-ops" style="font-size:10px;color:#1a5a5a;text-align:right;line-height:1.5"></div>
        <button id="cmd-fleet-compact-btn" title="Hide drone list" style="background:rgba(0,255,204,0.06);border:1px solid #0d3535;color:#1a5a5a;border-radius:3px;padding:2px 6px;font-family:'Courier New',monospace;font-size:12px;cursor:pointer;pointer-events:all;line-height:1">▲</button>
      </div>`;

    // Activity bar — fixed 4px strip
    const barRow = document.createElement('div');
    barRow.id = 'cmd-fleet-bar-row';
    barRow.style.cssText = 'flex-shrink:0;display:flex;height:4px;gap:1px;background:#030d12';
    barRow.innerHTML = `
      <div class="fbar-seg" id="fbar-standby"   title="STANDBY"   style="height:100%;flex:0;background:#1a4040"></div>
      <div class="fbar-seg" id="fbar-launching"  title="LAUNCHING" style="height:100%;flex:0;background:#ff8800"></div>
      <div class="fbar-seg" id="fbar-outbound"   title="OUTBOUND"  style="height:100%;flex:0;background:#00cc88"></div>
      <div class="fbar-seg" id="fbar-mining"     title="MINING"    style="height:100%;flex:0;background:#ffaa00"></div>
      <div class="fbar-seg" id="fbar-returning"  title="RETURNING" style="height:100%;flex:0;background:#0088cc"></div>`;

    // Summary pills — fixed height
    const summary = document.createElement('div');
    summary.id = 'cmd-fleet-summary';
    summary.style.cssText = 'flex-shrink:0;display:flex;flex-wrap:wrap;gap:4px;padding:6px 10px;border-bottom:1px solid #071c1c;min-height:30px;align-items:center';
    summary.innerHTML = `
      <span class="fleet-pill p-standby"  id="fp-standby" ><span class="pill-ct" id="fp-ct-standby">0</span> STANDBY</span>
      <span class="fleet-pill p-launch"   id="fp-launch"  ><span class="pill-ct" id="fp-ct-launch" >0</span> LAUNCH</span>
      <span class="fleet-pill p-active"   id="fp-active"  ><span class="pill-ct" id="fp-ct-active" >0</span> OUTBOUND</span>
      <span class="fleet-pill p-mining"   id="fp-mining"  ><span class="pill-ct" id="fp-ct-mining" >0</span> MINING</span>
      <span class="fleet-pill p-return"   id="fp-return"  ><span class="pill-ct" id="fp-ct-return" >0</span> RETURN</span>`;

    // Fleet grid — takes ALL remaining space, scrolls vertically
    const grid = document.createElement('div');
    grid.id = 'cmd-fleet';
    grid.dataset['tier'] = 'small';
    grid.style.cssText = 'overflow-y:auto;overflow-x:hidden;display:grid;padding:8px 10px 10px;align-content:start;box-sizing:border-box';

    fp.appendChild(header);
    fp.appendChild(barRow);
    fp.appendChild(summary);
    fp.appendChild(grid);
    document.body.appendChild(fp);
    this.fleetPanelEl = fp;

    // Fleet collapse toggle — hides only the drone grid; bar + pills always visible
    const compactBtn = fp.querySelector<HTMLButtonElement>('#cmd-fleet-compact-btn');
    if (compactBtn) {
      compactBtn.addEventListener('click', () => {
        this.compactFleet = !this.compactFleet;
        const g = document.getElementById('cmd-fleet');
        if (g) g.style.display = this.compactFleet ? 'none' : 'grid';
        if (this.compactFleet) fp.style.height = 'auto';
        compactBtn.textContent = this.compactFleet ? '▼' : '▲';
        compactBtn.title = this.compactFleet ? 'Show drone list' : 'Hide drone list';
        compactBtn.style.color = this.compactFleet ? '#00ffcc' : '#1a5a5a';
      });
    }

    // Grab sparkline canvas context
    const chart = el.querySelector<HTMLCanvasElement>('#cmd-stat-chart');
    if (chart) this.statCtx = chart.getContext('2d');

    // Grab minimap canvas context
    const minimap = el.querySelector<HTMLCanvasElement>('#cmd-minimap-canvas');
    if (minimap) this.minimapCtx = minimap.getContext('2d');

    const style = document.createElement('style');
    style.textContent = `
      #cmd-hud { position:fixed; inset:0; pointer-events:none;
        font-family:'Courier New',monospace; color:#7efff5; font-size:clamp(12px,0.9vw,18px); }

      /* ── Target info ── */
      #cmd-target-info {
        position:absolute; bottom:24px; left:50%;
        transform:translateX(-50%);
        font-size:clamp(11px,0.85vw,16px); letter-spacing:0.13em; color:#00ffcc;
        text-shadow:0 0 10px #00ffcc66; text-align:center;
        background:rgba(0,8,20,0.72); padding:clamp(4px,0.5vh,8px) clamp(14px,1.4vw,26px); border-radius:4px;
        pointer-events:none; white-space:nowrap;
        border:1px solid #003a2a;
      }
      #cmd-target-info .hint { color:#2a8070; }

      /* ── Fleet section — rendered as direct body child, styled inline ── */

      /* Header */
      #cmd-fleet-header {
        padding:clamp(8px,0.7vh,14px) clamp(10px,0.9vw,18px) clamp(6px,0.5vh,10px);
        border-bottom:1px solid #0a2e2e;
        display:flex; align-items:center; justify-content:space-between;
        flex-shrink:0;
      }
      #cmd-fleet-title {
        font-size:clamp(10px,0.75vw,14px); letter-spacing:0.25em; color:#3a8080;
        display:flex; align-items:center; gap:8px;
      }
      #cmd-fleet-icon {
        color:#00ffcc; font-size:1.1em;
        animation: iconSpin 6s linear infinite;
      }
      @keyframes iconSpin { 0%{opacity:1} 48%{opacity:1} 50%{opacity:0.3} 52%{opacity:1} 100%{opacity:1} }
      #cmd-fleet-count {
        color:#1a5050; letter-spacing:0.05em; font-size:0.85em;
        background:rgba(0,255,204,0.05); border:1px solid #0a3535;
        border-radius:3px; padding:1px 6px;
      }
      #cmd-fleet-ops {
        font-size:clamp(9px,0.65vw,12px); letter-spacing:0.08em;
        color:#1a5a5a; text-align:right; line-height:1.5;
      }
      #cmd-fleet-compact-btn {
        background:rgba(0,255,204,0.06); border:1px solid #0d3535;
        color:#1a5a5a; border-radius:3px; padding:2px 6px;
        font-family:'Courier New',monospace; font-size:12px;
        cursor:pointer; pointer-events:all; line-height:1;
        transition:color 0.15s, border-color 0.15s, background 0.15s;
      }
      #cmd-fleet-compact-btn:hover { color:#00ffcc; border-color:#1a5050; background:rgba(0,255,204,0.12); }
      #cmd-fleet-compact-btn.active { color:#00ffcc; border-color:#00ffcc44; background:rgba(0,255,204,0.1); }

      /* Activity bar */
      #cmd-fleet-bar-row {
        display:flex; height:4px; flex-shrink:0;
        gap:1px; background:#030d12;
      }
      .fbar-seg { height:100%; transition:flex 0.4s ease; flex:0; }
      #fbar-standby  { background:#1a4040; }
      #fbar-launching { background:#ff8800; box-shadow:0 0 6px #ff8800aa; }
      #fbar-outbound { background:#00cc88; }
      #fbar-mining   { background:#ffaa00; box-shadow:0 0 4px #ffaa0066; }
      #fbar-returning { background:#0088cc; }

      /* Summary row */
      #cmd-fleet-summary {
        display:flex; flex-wrap:wrap; gap:4px;
        padding:6px 10px;
        border-bottom:1px solid #071c1c;
        flex-shrink:0; min-height:30px; align-items:center;
      }
      .fleet-pill {
        border-radius:3px; padding:2px 8px;
        font-size:9px; letter-spacing:0.12em; white-space:nowrap;
        display:flex; align-items:center; gap:4px;
        transition:opacity 0.2s;
      }
      .fleet-pill.hidden { opacity:0.18; }
      .fleet-pill .pill-ct {
        font-size:1.15em; font-weight:bold; letter-spacing:0;
      }
      .fleet-pill.p-standby  { background:rgba(0,30,30,0.7);  border:1px solid #0d3535; color:#2a6060; }
      .fleet-pill.p-launch   { background:rgba(30,12,0,0.8);  border:1px solid #603000; color:#ff8800;
                                 animation:pillFlash 0.7s ease-in-out infinite alternate; }
      .fleet-pill.p-active   { background:rgba(0,28,18,0.8);  border:1px solid #004428; color:#00dd99; }
      .fleet-pill.p-mining   { background:rgba(28,14,0,0.8);  border:1px solid #4a2800; color:#ffaa22; }
      .fleet-pill.p-return   { background:rgba(0,14,30,0.8);  border:1px solid #003060; color:#0099dd; }
      @keyframes pillFlash { from{box-shadow:none} to{box-shadow:0 0 8px #ff660055} }

      /* Scrollable fleet grid */
      #cmd-fleet {
        display:grid;
        gap:4px;
        overflow-y:auto;
        overflow-x:hidden;
        flex:1 1 0;
        min-height:0;
        padding:8px 10px 10px;
        align-content:start;
      }
      #cmd-fleet::-webkit-scrollbar { width:5px; }
      #cmd-fleet::-webkit-scrollbar-track { background:rgba(0,4,10,0.7); }
      #cmd-fleet::-webkit-scrollbar-thumb { background:#0d3a3a; border-radius:3px; }
      #cmd-fleet::-webkit-scrollbar-thumb:hover { background:#1a5050; }

      /* ── Tier layouts ── */
      #cmd-fleet[data-tier="small"]  { grid-template-columns:repeat(2, 1fr); gap:6px; }
      #cmd-fleet[data-tier="medium"] { grid-template-columns:repeat(4, 1fr); gap:4px; }
      #cmd-fleet[data-tier="large"]  { grid-template-columns:repeat(6, 1fr); gap:3px; }

      /* ── Drone badge base ── */
      .dbadge {
        padding:5px 7px;
        border:1px solid #0c2424; border-radius:4px;
        background:rgba(0,8,16,0.90);
        display:flex; flex-direction:column; gap:2px;
        cursor:pointer; min-width:0;
        box-sizing:border-box; flex-shrink:0;
        transition:border-color 0.12s, background 0.12s, box-shadow 0.12s;
        overflow:hidden; position:relative;
      }
      .dbadge:hover { border-color:#1a5050; background:rgba(0,14,24,0.96); box-shadow:0 0 10px #00ffcc11; }

      /* ── Tier: small — tall cards, all info ── */
      #cmd-fleet[data-tier="small"] .dbadge { height:72px; padding:7px 9px; gap:3px; }
      #cmd-fleet[data-tier="small"] .d-name  { font-size:10px; letter-spacing:0.14em; }
      #cmd-fleet[data-tier="small"] .d-state { font-size:13px; }
      #cmd-fleet[data-tier="small"] .d-cargo { font-size:9px; }
      #cmd-fleet[data-tier="small"] .d-bar-track { height:4px; }

      /* ── Tier: medium — current default ── */
      #cmd-fleet[data-tier="medium"] .dbadge { height:52px; }

      /* ── Tier: large — compact, callsign abbrev only ── */
      #cmd-fleet[data-tier="large"] .dbadge  { height:36px; padding:3px 5px; gap:1px; }
      #cmd-fleet[data-tier="large"] .d-name  { font-size:8px; letter-spacing:0.08em; }
      #cmd-fleet[data-tier="large"] .d-state { font-size:9px; letter-spacing:0.04em; }
      #cmd-fleet[data-tier="large"] .d-bar-track { height:2px; margin-top:0; }
      #cmd-fleet[data-tier="large"] .d-cargo { display:none; }

      /* compact variant — just state dot + callsign abbrev */

      /* Callsign */
      .d-name {
        font-size:9px; letter-spacing:0.14em;
        color:#2a6a6a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
      }
      /* State label */
      .d-state {
        font-size:11px; font-weight:bold;
        letter-spacing:0.06em; white-space:nowrap;
        overflow:hidden; text-overflow:ellipsis;
      }
      /* Cargo bar track */
      .d-bar-track {
        height:3px; background:rgba(255,255,255,0.06); border-radius:2px; overflow:hidden;
        margin-top:1px;
      }
      .d-bar-fill {
        height:100%; border-radius:2px;
        transition:width 0.3s ease;
        background:#00ffcc;
      }
      /* Ore count */
      .d-cargo {
        font-size:8px; color:#1a4a4a;
        white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
        letter-spacing:0.02em;
      }

      /* ── State colour themes ── */
      .dbadge.docked   { border-color:#0a1e1e; }
      .dbadge.docked   .d-name  { color:#1e4a4a; }
      .dbadge.docked   .d-state { color:#1e5050; }
      .dbadge.docked   .d-bar-fill { background:#0d3535; }

      .dbadge.launch {
        border-color:#4a2800;
        background:rgba(18,7,0,0.94);
        animation:launchPulse 0.55s ease-in-out infinite alternate;
      }
      .dbadge.launch .d-name  { color:#7a4a00; }
      .dbadge.launch .d-state { color:#ff8800; text-shadow:0 0 8px #ff880088; }
      .dbadge.launch .d-bar-fill { background:#ff8800; }
      .dbadge.launch .d-cargo { color:#5a3200; }
      @keyframes launchPulse {
        from { box-shadow:0 0 0px transparent; }
        to   { box-shadow:0 0 14px #ff660044, inset 0 0 12px #ff440011; }
      }

      .dbadge.active {
        border-color:#004a30;
        background:rgba(0,14,10,0.94);
      }
      .dbadge.active .d-name  { color:#00aa77; }
      .dbadge.active .d-state { color:#00ffcc; text-shadow:0 0 6px #00ffcc55; }
      .dbadge.active .d-bar-fill { background:#00ffcc; }
      .dbadge.active .d-cargo { color:#006644; }

      .dbadge.mining {
        border-color:#4a2a00;
        background:rgba(16,7,0,0.94);
        animation:minePulse 1.2s ease-in-out infinite alternate;
      }
      .dbadge.mining .d-name  { color:#7a5000; }
      .dbadge.mining .d-state { color:#ffaa00; text-shadow:0 0 8px #ffaa0066; }
      .dbadge.mining .d-bar-fill { background:linear-gradient(90deg,#ff8800,#ffdd00); }
      .dbadge.mining .d-cargo { color:#5a3800; }
      @keyframes minePulse {
        from { box-shadow:none; }
        to   { box-shadow:0 0 10px #ffaa0033, inset 0 0 8px #ff880011; }
      }

      .dbadge.returning {
        border-color:#003a5a;
        background:rgba(0,8,20,0.94);
      }
      .dbadge.returning .d-name  { color:#007aaa; }
      .dbadge.returning .d-state { color:#00aadd; text-shadow:0 0 6px #00aadd44; }
      .dbadge.returning .d-bar-fill { background:#00aadd; }
      .dbadge.returning .d-cargo { color:#004a6a; }

      .dbadge.followed {
        border-color:#aaaa00 !important;
        box-shadow:0 0 16px #aaaa0044 !important;
      }
      .dbadge.followed .d-name  { color:#cccc00 !important; }
      .dbadge.followed .d-state { color:#ffff44 !important; text-shadow:0 0 8px #ffff4466 !important; }

      /* ── Top-right column: resources + minimap ── */
      #cmd-top-right {
        position:absolute;
        top:clamp(10px,1.2vh,20px); right:clamp(10px,1vw,20px);
        display:flex; flex-direction:column; gap:8px;
        pointer-events:none;
        width:clamp(220px,18vw,280px);
      }

      /* ── Resources ── */
      #cmd-resources {
        background:rgba(0,8,18,0.90);
        border:1px solid #0a3535; border-radius:6px;
        padding:10px 14px;
      }
      .cmd-res-title {
        font-size:10px; letter-spacing:0.22em; color:#2a6a6a;
        margin-bottom:8px; padding-bottom:6px;
        border-bottom:1px solid #0a2828;
      }
      #cmd-stat-chart { display:block; margin-bottom:8px; border-radius:3px; width:100%; height:auto; }
      .cmd-res-rows { display:flex; flex-direction:column; gap:6px; }
      .cmd-res-row {
        display:grid; grid-template-columns:12px 46px 1fr auto;
        gap:6px; align-items:center; font-size:12px;
      }
      .cmd-res-dot { font-size:7px; line-height:1; }
      .cmd-res-dot.ore  { color:#00ffcc; }
      .cmd-res-dot.goop { color:#ffaa44; }
      .cmd-res-name { color:#5aafaf; font-size:10px; letter-spacing:0.1em; }
      .cmd-res-val  { color:#7efff5; font-weight:bold; text-align:right; }
      .cmd-res-rate { color:#3a7a6a; font-size:10px; text-align:right; white-space:nowrap; }

      /* ── Minimap ── */
      #cmd-minimap {
        background:rgba(0,6,14,0.92);
        border:1px solid #0a3535; border-radius:6px;
        padding:8px 10px 10px;
        display:flex; flex-direction:column; gap:6px;
      }
      #cmd-minimap-title {
        font-size:9px; letter-spacing:0.2em; color:#1e5a5a;
        text-align:center;
      }
      #cmd-minimap-canvas {
        display:block; width:100%; height:auto;
        border-radius:4px; border:1px solid #071a1a;
      }

      /* ── Controls — bottom right ── */
      #cmd-controls {
        position:absolute; bottom:clamp(14px,1.8vh,28px); right:clamp(14px,1.4vw,28px);
        display:flex; flex-direction:column; gap:clamp(3px,0.3vh,6px);
        font-size:clamp(10px,0.75vw,14px); color:#112828; letter-spacing:0.06em;
        text-align:right; pointer-events:none;
      }
      #cmd-controls em { font-style:normal; margin-left:4px; color:#152e2e; }
      #cmd-controls .hi { color:#1e4040; }
      #cmd-controls .hi em { color:#256060; }
    `;
    document.getElementById('cmd-hud-style')?.remove();
    style.id = 'cmd-hud-style';
    document.head.appendChild(style);
  }

  // ── Enter / Exit ──────────────────────────────────────────────────────

  enter(): void {
    this.cmdHUDEl.style.display = 'block';
    this.fleetPanelEl.style.display = 'flex';
    this.syncCamera();
  }

  exit(): void {
    this.cmdHUDEl.style.display = 'none';
    this.fleetPanelEl.style.display = 'none';
    this.targetRing.visible = false;
    this.ghostRoute.visible = false;
  }

  // ── Update ────────────────────────────────────────────────────────────

  update(delta: number): void {
    this.updateOrbit(delta);
    this.updateGhostRoute();
    this.updateLaunch(delta);
    this.updateRefineries(delta);
    // Throttle fleet HUD to ~15 fps — DOM manipulation is expensive, no need every frame
    this.hudThrottleTimer += delta;
    if (this.hudThrottleTimer >= 0.066) {
      this.hudThrottleTimer = 0;
      this.updateFleetHUD();
    }
    this.updateTargetInfoHUD();
    this.updateStatsHUD(delta);

    // Smooth pivot interpolation
    // Priority: following drone > focused asteroid > carrier home
    if (this.followedDrone) {
      // Track if the drone has ever left the carrier
      if (this.followedDrone.state !== 'DOCKED') {
        this.followedDroneWasAirborne = true;
      }
      // Auto-release only after it launched and then docked again
      if (this.followedDroneWasAirborne && this.followedDrone.state === 'DOCKED') {
        this.stopFollowingDrone();
      } else {
        this.targetPivot.copy(this.followedDrone.position);
      }
    } else if (this.focusMode === 'asteroid' && this.focusedAsteroid?.alive) {
      this.targetPivot.copy(this.focusedAsteroid.mesh.position);
    }
    this.pivot.lerp(this.targetPivot, Math.min(1, delta * 5));
    this.syncCamera(); // always sync camera after pivot has moved

    // Ring follows selected asteroid
    if (this.targeted?.alive) {
      this.targetRing.visible = true;
      this.targetRing.position.copy(this.targeted.mesh.position);
      this.targetRing.lookAt(this.camera.position);
      this.targetRing.rotation.z += delta * 0.6;
      const s = (this.targeted.mesh as THREE.Mesh).geometry.boundingSphere?.radius ?? 8;
      this.targetRing.scale.setScalar(Math.max(s * 1.5, 5));
    } else {
      this.targetRing.visible = false;
    }

    // Tab → toggle upgrade panel (skip if panel already handled it this frame)
    if (this.game.input.keys.tab) {
      this.game.input.keys.tab = false;
      this.game.upgradePanel.toggle();
      return;
    }
    // F → focus on selected asteroid
    if (this.game.input.keys.focus) {
      this.game.input.keys.focus = false;
      this.focusOnTarget();
    }
    // H → return camera home
    if (this.game.input.keys.home) {
      this.game.input.keys.home = false;
      this.focusHome();
    }
    if (this.game.input.keys.escape) {
      this.game.input.keys.escape = false;
      this.game.pauseMenu.toggle();
    }
  }

  // ── Orbit ─────────────────────────────────────────────────────────────

  private updateOrbit(delta: number): void {
    const keys = this.game.input.keys;
    if (keys.left)  this.orbitAngle -= ORBIT_SPEED * delta;
    if (keys.right) this.orbitAngle += ORBIT_SPEED * delta;
    // syncCamera() is called at the end of update() after pivot is lerped
  }

  // Track which asteroid the camera is currently orbiting
  private focusedAsteroid: Asteroid | null = null;
  // Track which drone camera is following
  private followedDrone: Drone | null = null;
  private followedDroneIndex = -1;
  private followedDroneWasAirborne = false; // auto-release only after it has launched

  // AI Core auto-launch
  public aiCoreActive  = false;
  // AI Auto-Targeting — spread drones evenly across the asteroid belt
  public aiTargetActive = false;
  private aiTargetTimer = 0;

  /** F key: focus on selected asteroid, or home if already focused on it. */
  focusOnTarget(): void {
    if (!this.targeted?.alive) {
      // Nothing targeted — go home
      this.focusHome();
      return;
    }
    if (this.focusMode === 'asteroid' && this.focusedAsteroid === this.targeted) {
      // Already orbiting this asteroid — F acts as H
      this.focusHome();
      return;
    }
    // Focus the new asteroid
    this.focusMode      = 'asteroid';
    this.focusedAsteroid = this.targeted;
    this.targetPivot.copy(this.targeted.mesh.position);
    this.pivot.copy(this.targetPivot); // snap pivot immediately
    this.orbitRadius = Math.max(MIN_ZOOM * 0.4,
      ((this.targeted.mesh as THREE.Mesh).geometry.boundingSphere?.radius ?? 8) * 4 + 30);
    this.syncCamera();
    this.showFocusHint('FOCUSED · [F] or [H] to go home');
  }

  /** H key: always return camera to carrier. */
  focusHome(): void {
    this.focusMode       = 'carrier';
    this.focusedAsteroid = null;
    this.followedDrone   = null;
    this.followedDroneIndex = -1;
    this.followedDroneWasAirborne = false;
    this.targetPivot.set(0, 0, 0);
    this.pivot.set(0, 0, 0); // snap pivot immediately
    this.orbitRadius = 140;
    this.orbitPitch  = 0.35;
    this.syncCamera();
    this.showFocusHint('HOME VIEW');
  }

  /** Follow a specific drone. Click badge again to stop. */
  followDrone(drone: Drone, index: number): void {
    if (this.followedDrone === drone) {
      // Click same drone again → stop following
      this.stopFollowingDrone();
      return;
    }
    this.followedDrone      = drone;
    this.followedDroneIndex = index;
    this.followedDroneWasAirborne = false; // reset — will be set true once it launches
    this.focusMode          = 'carrier'; // don't conflict with asteroid focus
    this.focusedAsteroid    = null;
    // Zoom in close for a dramatic chase view
    this.orbitRadius = 25;
    this.orbitPitch  = 0.25;
    // Snap targetPivot and pivot immediately so the camera jumps to the drone
    this.targetPivot.copy(drone.position);
    this.pivot.copy(drone.position);
    this.syncCamera();
    this.showFocusHint(`TRACKING DRONE ${index + 1} · CLICK AGAIN TO RELEASE`);
  }

  private stopFollowingDrone(): void {
    this.followedDrone            = null;
    this.followedDroneIndex       = -1;
    this.followedDroneWasAirborne = false;
    this.showFocusHint('DRONE DOCKED — RELEASED');
  }

  /**
   * AI Auto-Targeting spread pass.
   *
   * Strategy: divide the alive asteroid set into equal angular sectors
   * (one sector per asteroid). For each sector pick the richest alive
   * asteroid. Then distribute all docked drones evenly across those
   * asteroids — each gets floor(dockedCount / asteroidCount) drones,
   * with the remainder going to the richest asteroids first.
   *
   * This guarantees even spread on every pass regardless of how many
   * drones are docked or how many asteroids remain.
   */
  private runAutoTargetSpread(): void {
    const drones = this.game.drones;
    const dockedCount = drones.allDrones.filter(d => d.state === 'DOCKED').length;
    if (dockedCount === 0) return;

    const aliveAsteroids = this.asteroids.filter(a => a.alive);
    if (aliveAsteroids.length === 0) return;

    // Build one "best per sector" asteroid list — always divide 360° by asteroid count
    // so the sector map is stable regardless of docked drone count.
    const sectors    = aliveAsteroids.length;
    const sectorSize = (Math.PI * 2) / sectors;

    const sectorBest = new Map<number, Asteroid>();
    for (const asteroid of aliveAsteroids) {
      const p    = asteroid.mesh.position;
      const ang  = Math.atan2(p.x, p.z);
      const norm = ((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const sec  = Math.floor(norm / sectorSize);
      const existing = sectorBest.get(sec);
      if (!existing || asteroid.health > existing.health) {
        sectorBest.set(sec, asteroid);
      }
    }

    // Sorted by health descending — richest targets get extra drones
    const targets = [...sectorBest.values()]
      .sort((a, b) => b.health - a.health);

    if (targets.length === 0) return;

    // Distribute drones evenly across targets
    const base  = Math.floor(dockedCount / targets.length);
    const extra = dockedCount % targets.length; // first `extra` targets get one more

    let queued = 0;
    for (let i = 0; i < targets.length && queued < dockedCount; i++) {
      const target = targets[i]!;
      const alloc  = base + (i < extra ? 1 : 0);
      for (let j = 0; j < alloc && queued < dockedCount; j++) {
        if (drones.queueLaunch(target)) queued++;
        else break; // queue full
      }
    }
  }

  private showFocusHint(msg: string): void {
    let hint = document.getElementById('cmd-focus-hint');
    if (!hint) {
      hint = document.createElement('div');
      hint.id = 'cmd-focus-hint';
      hint.style.cssText = `
        position:fixed; bottom:80px; left:50%; transform:translateX(-50%);
        font-family:'Courier New',monospace; font-size:13px; letter-spacing:0.2em;
        color:#00ffcc; text-shadow:0 0 12px #00ffcc; pointer-events:none;
        opacity:1; transition:opacity 1.5s; z-index:100;
      `;
      document.body.appendChild(hint);
    }
    hint.textContent = msg;
    hint.style.opacity = '1';
    clearTimeout((hint as HTMLElement & { _t?: ReturnType<typeof setTimeout> })._t);
    (hint as HTMLElement & { _t?: ReturnType<typeof setTimeout> })._t =
      setTimeout(() => { hint!.style.opacity = '0'; }, 1200);
  }

  private syncCamera(): void {
    // True spherical orbit — pitch is elevation angle in radians
    // Positive pitch = camera above pivot, negative = below
    const cosP = Math.cos(this.orbitPitch);
    const sinP = Math.sin(this.orbitPitch);
    const x = cosP * Math.sin(this.orbitAngle) * this.orbitRadius;
    const y = sinP                              * this.orbitRadius;
    const z = cosP * Math.cos(this.orbitAngle) * this.orbitRadius;
    this.camera.position.set(
      this.pivot.x + x,
      this.pivot.y + y,
      this.pivot.z + z,
    );
    this.camera.lookAt(this.pivot);
  }

  // ── Click-to-select ───────────────────────────────────────────────────

  private selectAsteroidAtMouse(): void {
    this.raycaster.setFromCamera(this.mouseNDC, this.camera);
    const alive   = this.asteroids.filter(a => a.alive);
    const meshes  = alive.map(a => a.mesh as THREE.Mesh);
    const hits    = this.raycaster.intersectObjects(meshes, false);
    this.targeted = hits.length > 0
      ? (alive.find(a => a.mesh === hits[0]!.object) ?? null)
      : null;
    this.lastGhostTarget = null; // force ghost route rebuild
    this.updateTargetInfoHUD();
  }

  private updateTargetInfoHUD(): void {
    const infoEl = document.getElementById('cmd-target-info');
    if (!infoEl) return;
    if (this.targeted?.alive) {
      const dist = Math.round(this.camera.position.distanceTo(this.targeted.mesh.position));
      const hp   = Math.round(this.targeted.health);
      const max  = Math.round(this.targeted.maxHealth);
      const typeTag = this.targeted.asteroidType === 'rich'
        ? ' &nbsp;<span style="color:#ffaa44;font-size:10px">◆ RICH ×2</span>'
        : this.targeted.asteroidType === 'dense'
        ? ' &nbsp;<span style="color:#6677ff;font-size:10px">◆ DENSE</span>'
        : '';
      infoEl.innerHTML =
        `▶ ASTEROID${typeTag} &nbsp;·&nbsp; ORE ${hp}/${max} &nbsp;·&nbsp; DIST ${dist}m` +
        `&nbsp;&nbsp;<span class="hint">[E] LAUNCH DRONE</span>`;
    } else {
      infoEl.textContent = 'CLICK AN ASTEROID TO TARGET';
    }
  }

  // ── Ghost route ───────────────────────────────────────────────────────

  private updateGhostRoute(): void {
    if (!this.targeted?.alive) {
      this.ghostRoute.visible = false;
      this.lastGhostTarget = null;
      return;
    }
    if (this.targeted === this.lastGhostTarget) return;
    this.lastGhostTarget = this.targeted;

    const p0 = new THREE.Vector3(CARRIER.RUNWAY_L_X, CARRIER.RUNWAY_L_Y, CARRIER.BOW_Z);
    const p3 = this.targeted.mesh.position.clone();
    const d  = p0.distanceTo(p3);
    const p1 = p0.clone().add(new THREE.Vector3(0, d * 0.28, -d * 0.35));
    const p2 = p3.clone().add(new THREE.Vector3(0, d * 0.15,  d * 0.05));

    const curve  = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
    const points = curve.getPoints(79);
    const pos    = this.ghostRoute.geometry.attributes['position'] as THREE.BufferAttribute;
    for (let i = 0; i < points.length; i++) {
      pos.setXYZ(i, points[i]!.x, points[i]!.y, points[i]!.z);
    }
    pos.needsUpdate = true;
    this.ghostRoute.geometry.computeBoundingSphere();
    this.ghostRoute.visible = true;
  }

  // ── Launch ────────────────────────────────────────────────────────────

  private updateLaunch(delta: number): void {
    const held = this.game.input.keys.interact;
    const justPressed = held && !this.prevLaunchKey;
    this.prevLaunchKey = held;

    if (this.targeted?.alive) {
      if (justPressed) {
        // First press — queue one drone immediately
        this.launchHoldTimer = 0;
        const ok = this.game.drones.queueLaunch(this.targeted);
        if (ok) {
          const infoEl = document.getElementById('cmd-target-info');
          if (infoEl) infoEl.textContent += '  →  QUEUED';
        }
      } else if (held) {
        // Hold — queue another drone at the same rate as the gun fires
        const barrels = this.game.drones.stationCount;
        const interval = shotIntervalForBarrels(barrels);
        this.launchHoldTimer += delta;
        if (this.launchHoldTimer >= interval) {
          this.launchHoldTimer -= interval;
          this.game.drones.queueLaunch(this.targeted);
        }
      } else {
        this.launchHoldTimer = 0;
      }
    } else {
      this.launchHoldTimer = 0;
    }

    // AI Core: automatically dispatch every DOCKED drone at the targeted asteroid
    if (this.aiCoreActive && this.targeted?.alive) {
      const docked = this.game.drones.allDrones.filter(d => d.state === 'DOCKED').length;
      for (let i = 0; i < docked; i++) {
        if (!this.game.drones.queueLaunch(this.targeted)) break;
      }
    }

    // AI Auto-Targeting: spread drones evenly around the belt — dispatch one wave per second
    if (this.aiTargetActive) {
      this.aiTargetTimer += delta;
      if (this.aiTargetTimer >= 1.0) {
        this.aiTargetTimer = 0;
        this.runAutoTargetSpread();
      }
    }
  }

  // ── Stats / sparklines ───────────────────────────────────────────────

  private updateStatsHUD(delta: number): void {
    this.statsTimer += delta;
    if (this.statsTimer < 0.5) return;
    this.statsTimer = 0;

    const now = performance.now();
    const cutoff = now - 60_000;

    // Prune old events
    let i = 0;
    while (i < this.oreEvents.length  && this.oreEvents[i]!.t  < cutoff) i++;
    if (i) this.oreEvents.splice(0, i);
    i = 0;
    while (i < this.goopEvents.length && this.goopEvents[i]!.t < cutoff) i++;
    if (i) this.goopEvents.splice(0, i);

    const orePerMin  = this.ratePerMin(this.oreEvents);
    const goopPerMin = this.ratePerMin(this.goopEvents);

    const ore  = this.game.resources.get('rawOre');
    const goop = this.game.resources.get('goop');

    const oreValEl   = document.getElementById('cmd-res-val-ore');
    const goopValEl  = document.getElementById('cmd-res-val-goop');
    const oreRateEl  = document.getElementById('cmd-res-rate-ore');
    const goopRateEl = document.getElementById('cmd-res-rate-goop');

    if (oreValEl)   oreValEl.textContent  = Math.floor(ore).toLocaleString();
    if (goopValEl)  goopValEl.textContent = Math.floor(goop).toLocaleString();
    if (oreRateEl)  oreRateEl.textContent  = orePerMin  > 0 ? `+${orePerMin}/min`  : '—';
    if (goopRateEl) goopRateEl.textContent = goopPerMin > 0 ? `+${goopPerMin}/min` : '—';

    this.drawSparklines();
    this.drawMinimap();
  }

  private ratePerMin(events: { t: number; v: number }[]): number {
    if (events.length < 2) return 0;
    const now     = performance.now();
    const elapsed = (now - events[0]!.t) / 1000;
    if (elapsed < 3) return 0;
    const sum = events.reduce((a, e) => a + e.v, 0);
    return Math.round((sum / elapsed) * 60);
  }

  private drawSparklines(): void {
    const ctx = this.statCtx;
    if (!ctx) return;
    const W = 224, H = 52, BUCKETS = 30, BW = 2000;
    const now = performance.now();

    ctx.clearRect(0, 0, W, H);

    const drawLine = (
      events: { t: number; v: number }[],
      color: string,
      yTop: number,
      height: number,
    ) => {
      const buckets = new Array<number>(BUCKETS).fill(0);
      for (const e of events) {
        const idx = Math.floor((now - e.t) / BW);
        if (idx >= 0 && idx < BUCKETS) buckets[BUCKETS - 1 - idx]! += e.v;
      }
      const maxV = Math.max(1, ...buckets);
      const bw = W / BUCKETS;

      // Filled area
      ctx.beginPath();
      ctx.moveTo(0, yTop + height);
      for (let b = 0; b < BUCKETS; b++) {
        const x = b * bw;
        const h = (buckets[b]! / maxV) * height;
        ctx.lineTo(x, yTop + height - h);
        ctx.lineTo(x + bw, yTop + height - h);
      }
      ctx.lineTo(W, yTop + height);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, yTop, 0, yTop + height);
      grad.addColorStop(0, color + 'bb');
      grad.addColorStop(1, color + '11');
      ctx.fillStyle = grad;
      ctx.fill();

      // Top edge line
      ctx.beginPath();
      for (let b = 0; b < BUCKETS; b++) {
        const x = b * bw;
        const h = (buckets[b]! / maxV) * height;
        if (b === 0) ctx.moveTo(x, yTop + height - h);
        else ctx.lineTo(x, yTop + height - h);
        ctx.lineTo(x + bw, yTop + height - h);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    drawLine(this.oreEvents,  '#00ffcc', 1,        H / 2 - 3);
    drawLine(this.goopEvents, '#ffaa44', H / 2 + 2, H / 2 - 3);

    // Divider
    ctx.strokeStyle = 'rgba(10,40,40,0.6)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();
  }

  private drawMinimap(): void {
    const ctx = this.minimapCtx;
    if (!ctx) return;

    const W = 220, H = 220, CX = W / 2, CY = H / 2;
    const BELT_R = 1200; // matches CONFIG.asteroidBeltRadius
    const VIEW_R = BELT_R * 1.25; // world-units visible from centre to edge
    const scale  = CX / VIEW_R;

    ctx.clearRect(0, 0, W, H);

    // Background
    ctx.fillStyle = 'rgba(0,6,14,1)';
    ctx.fillRect(0, 0, W, H);

    // Belt ring guide
    const beltPx = BELT_R * scale;
    ctx.beginPath();
    ctx.arc(CX, CY, beltPx, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,80,60,0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Concentric range rings
    for (const r of [0.33, 0.66, 1.0]) {
      ctx.beginPath();
      ctx.arc(CX, CY, CX * r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0,60,50,0.10)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }

    // Dead asteroids (dim)
    for (const a of this.asteroids) {
      const px = CX + a.mesh.position.x * scale;
      const py = CY + a.mesh.position.z * scale;
      if (px < 0 || px > W || py < 0 || py > H) continue;
      ctx.fillStyle = a.alive ? 'rgba(80,50,20,0.55)' : 'rgba(30,20,10,0.25)';
      const r = a.alive ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Targeted asteroid highlight
    if (this.targeted?.alive) {
      const px = CX + this.targeted.mesh.position.x * scale;
      const py = CY + this.targeted.mesh.position.z * scale;
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#00ffcc';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Drones
    const allDrones = this.game.drones.allDrones;
    for (const d of allDrones) {
      if (!d.visible) continue;
      const px = CX + d.position.x * scale;
      const py = CY + d.position.z * scale;
      if (px < -4 || px > W + 4 || py < -4 || py > H + 4) continue;

      const isMining    = d.state === 'MINING';
      const isLaunch    = d.state === 'ELEVATING' || d.state === 'WARMUP' || d.state === 'LAUNCHING';
      const isActive    = d.state === 'FLYING_OUT';
      const isReturning = d.state === 'RETURNING' || d.state === 'LANDING' || d.state === 'UNLOADING';

      let dotColor = 'rgba(30,60,60,0.7)'; // docked
      if (isLaunch)    dotColor = '#ff8800';
      if (isActive)    dotColor = '#00ffcc';
      if (isMining)    dotColor = '#ffaa00';
      if (isReturning) dotColor = '#0099dd';

      // Glow
      const grd = ctx.createRadialGradient(px, py, 0, px, py, 4);
      grd.addColorStop(0, dotColor);
      grd.addColorStop(1, 'transparent');
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fillStyle = grd;
      ctx.fill();

      // Dot
      ctx.beginPath();
      ctx.arc(px, py, 1.5, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
    }

    // Carrier / ship — centre dot
    ctx.beginPath();
    ctx.arc(CX, CY, 4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,255,204,0.15)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(CX, CY, 2, 0, Math.PI * 2);
    ctx.fillStyle = '#00ffcc';
    ctx.fill();

    // Border vignette
    const vig = ctx.createRadialGradient(CX, CY, CX * 0.6, CX, CY, CX * 1.05);
    vig.addColorStop(0, 'transparent');
    vig.addColorStop(1, 'rgba(0,4,10,0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  }

  // ── Fleet HUD ─────────────────────────────────────────────────────────

  private updateFleetHUD(): void {
    const fleetEl   = document.getElementById('cmd-fleet');
    const summaryEl = document.getElementById('cmd-fleet-summary');
    const countEl   = document.getElementById('cmd-fleet-count');
    const opsEl     = document.getElementById('cmd-fleet-ops');
    if (!fleetEl) return;

    const allDrones = this.game.drones.allDrones;
    if (!allDrones) return;

    const total = allDrones.length;

    // ── Tally states ──────────────────────────────────────────────────────
    let standby = 0, launching = 0, flying = 0, mining = 0, returning = 0;
    for (const d of allDrones) {
      if      (d.state === 'DOCKED')                                              standby++;
      else if (d.state === 'ELEVATING' || d.state === 'WARMUP'
            || d.state === 'LAUNCHING')                                           launching++;
      else if (d.state === 'FLYING_OUT')                                          flying++;
      else if (d.state === 'MINING')                                              mining++;
      else if (d.state === 'RETURNING' || d.state === 'LANDING'
            || d.state === 'UNLOADING')                                           returning++;
    }
    const airborne = flying + mining + returning + launching;

    // ── Tier + panel height ───────────────────────────────────────────────
    // Fixed chrome: header(45) + activity bar(4) + summary pills(38) + grid padding(18)
    const CHROME_H = 45 + 4 + 38 + 18;
    const tier = total < 10 ? 'small' : total < 50 ? 'medium' : 'large';
    const TIER_COLS:  Record<string, number> = { small: 2, medium: 4, large: 6 };
    const TIER_ROW_H: Record<string, number> = { small: 78, medium: 58, large: 40 };
    const cols   = TIER_COLS[tier]  ?? 2;
    const rowH   = TIER_ROW_H[tier] ?? 78;
    const rows   = Math.ceil(Math.max(total, 1) / cols);
    const gridH  = rows * rowH;
    const maxH   = window.innerHeight - 28;
    const panelH = Math.min(CHROME_H + gridH, maxH);
    const fp     = document.getElementById('cmd-fleet-section');
    if (fp && !this.compactFleet) fp.style.height = `${panelH}px`;

    // ── Activity bar ──────────────────────────────────────────────────────
    // Standby gets at least 1 so the bar is never completely blank
    const setBar = (id: string, n: number) => {
      const el = document.getElementById(id);
      if (el) el.style.flex = String(n);
    };
    setBar('fbar-standby',   Math.max(standby, total > 0 ? 0.5 : 0));
    setBar('fbar-launching',  launching);
    setBar('fbar-outbound',   flying);
    setBar('fbar-mining',     mining);
    setBar('fbar-returning',  returning);

    // ── Header ────────────────────────────────────────────────────────────
    if (countEl) countEl.textContent = `${total}`;
    if (opsEl) {
      const pending = this.game.drones.pendingCount;
      const parts: string[] = [];
      if (airborne > 0) parts.push(`${airborne} AIRBORNE`);
      if (pending  > 0) parts.push(`${pending} QUEUED`);
      if (standby  > 0 && airborne === 0) parts.push(`${standby} STANDBY`);
      opsEl.textContent = parts.join('  ·  ');
    }

    // ── Summary pills ─────────────────────────────────────────────────────
    const setPill = (id: string, ctId: string, n: number) => {
      const pill = document.getElementById(id);
      const ct   = document.getElementById(ctId);
      if (pill) pill.classList.toggle('hidden', n === 0);
      if (ct)   ct.textContent = String(n);
    };
    setPill('fp-standby', 'fp-ct-standby', standby);
    setPill('fp-launch',  'fp-ct-launch',  launching);
    setPill('fp-active',  'fp-ct-active',  flying);
    setPill('fp-mining',  'fp-ct-mining',  mining);
    setPill('fp-return',  'fp-ct-return',  returning);

    // ── Tier switch ───────────────────────────────────────────────────────
    const prevTier = fleetEl.dataset['tier'];
    if (prevTier !== tier) fleetEl.dataset['tier'] = tier;

    // ── Rebuild DOM when count or tier changes ────────────────────────────
    const currentBadges = fleetEl.querySelectorAll('.dbadge');
    if (currentBadges.length !== total || prevTier !== tier) {
      fleetEl.innerHTML = '';
      allDrones.forEach((d, i) => {
        const badge = document.createElement('div');
        badge.className = 'dbadge';
        badge.dataset['idx'] = String(i);
        badge.innerHTML = `
          <div class="d-name">${d.callsign}</div>
          <div class="d-state"></div>
          <div class="d-bar-track"><div class="d-bar-fill" style="width:0%"></div></div>
          <div class="d-cargo"></div>
        `;
        badge.addEventListener('click', () => this.followDrone(d, i));
        fleetEl.appendChild(badge);
      });
    }

    // ── Update badge content each frame ───────────────────────────────────
    const badges = fleetEl.querySelectorAll<HTMLElement>('.dbadge');
    allDrones.forEach((d, i) => {
      const badge = badges[i];
      if (!badge) return;

      const isMining    = d.state === 'MINING';
      const isLaunch    = d.state === 'ELEVATING' || d.state === 'WARMUP' || d.state === 'LAUNCHING';
      const isActive    = d.state === 'FLYING_OUT';
      const isReturning = d.state === 'RETURNING' || d.state === 'LANDING' || d.state === 'UNLOADING';
      const isDocked    = d.state === 'DOCKED';
      const isFollowed  = this.followedDroneIndex === i;

      badge.className = 'dbadge'
        + (isDocked    ? ' docked'    : '')
        + (isMining    ? ' mining'    : '')
        + (isLaunch    ? ' launch'    : '')
        + (isActive    ? ' active'    : '')
        + (isReturning ? ' returning' : '')
        + (isFollowed  ? ' followed'  : '');

      const cap = Math.round(d.stats.capacity);
      const ore = Math.floor(d.oreAmount);
      const pct = cap > 0 ? Math.round((ore / cap) * 100) : 0;

      const stateLabel: Record<string, string> = {
        DOCKED: 'DOCKED', ELEVATING: 'ELEV', WARMUP: 'WARM',
        LAUNCHING: 'BOOST', FLYING_OUT: 'OUTBOUND',
        MINING: 'MINING', RETURNING: 'RTN', LANDING: 'LAND', UNLOADING: 'UNLOD',
      };

      const nameDisplay = tier === 'large' ? d.callsign.slice(0, 5) : d.callsign;
      badge.querySelector('.d-name')!.textContent  = isFollowed ? `* ${nameDisplay}` : nameDisplay;
      badge.querySelector('.d-state')!.textContent = stateLabel[d.state] ?? d.state;
      (badge.querySelector('.d-bar-fill') as HTMLElement).style.width = `${pct}%`;
      badge.querySelector('.d-cargo')!.textContent = ore > 0 ? `${ore}/${cap}` : '';
    });
  }
}
