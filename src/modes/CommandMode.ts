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

  // Scene visuals
  private targetRing!:     THREE.Mesh;
  private ghostRoute!:     THREE.Line;
  private cmdHUDEl!:       HTMLElement;
  private lastGhostTarget: Asteroid | null = null;

  public readonly asteroids: Asteroid[] = [];

  // Stats tracking for sparkline
  private oreEvents:  { t: number; v: number }[] = [];
  private goopEvents: { t: number; v: number }[] = [];
  private statsTimer  = 0;
  private statCtx:    CanvasRenderingContext2D | null = null;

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
      if (this.game.upgradePanel?.visible) return;
      this.selectAsteroidAtMouse();
    });

    // Scroll to zoom
    window.addEventListener('wheel', (e) => {
      if (this.game.scene.key !== 'command') return;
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

    // ── Deck runway markings ──────────────────────────────────────────────
    // Centre stripe
    for (let z = -42; z <= 42; z += 10) {
      const dash = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 0.05, 5),
        new THREE.MeshBasicMaterial({ color: 0xfffacc }),
      );
      dash.position.set(0, DECK_Y + DECK_H / 2 + 0.01, z);
      add(dash);
    }
    // Edge lights along both long sides
    for (let z = -44; z <= 44; z += 7) {
      for (const sx of [-DECK_W / 2 + 1, DECK_W / 2 - 1]) {
        const dot = new THREE.Mesh(
          new THREE.BoxGeometry(0.3, 0.05, 0.3),
          new THREE.MeshBasicMaterial({ color: 0xffffff }),
        );
        dot.position.set(sx, DECK_Y + DECK_H / 2 + 0.01, z);
        add(dot);
        if (z % 14 === 0) {
          const pl = new THREE.PointLight(0xaaddff, 1.2, 18);
          pl.position.set(sx, DECK_Y + 2, z);
          add(pl);
        }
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

      <div id="cmd-fleet-section">
        <div id="cmd-fleet-label">DRONE FLEET <span id="cmd-fleet-count"></span></div>
        <div id="cmd-fleet-summary"></div>
        <div id="cmd-fleet"></div>
      </div>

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

    // Grab sparkline canvas context
    const chart = el.querySelector<HTMLCanvasElement>('#cmd-stat-chart');
    if (chart) this.statCtx = chart.getContext('2d');

    const style = document.createElement('style');
    style.textContent = `
      #cmd-hud { position:fixed; inset:0; pointer-events:none;
        font-family:'Courier New',monospace; color:#7efff5; font-size:clamp(12px,0.9vw,18px); }

      /* ── Target info ── */
      #cmd-target-info {
        position:absolute; bottom:clamp(150px,18vh,260px); left:50%;
        transform:translateX(-50%);
        font-size:clamp(11px,0.85vw,16px); letter-spacing:0.13em; color:#00ffcc;
        text-shadow:0 0 10px #00ffcc66; text-align:center;
        background:rgba(0,8,20,0.72); padding:clamp(4px,0.5vh,8px) clamp(14px,1.4vw,26px); border-radius:4px;
        pointer-events:none; white-space:nowrap;
        border:1px solid #003a2a;
      }
      #cmd-target-info .hint { color:#2a8070; }

      /* ── Fleet section — TOP LEFT ── */
      #cmd-fleet-section {
        position:absolute;
        top:clamp(12px,1.5vh,28px); left:clamp(12px,1.2vw,28px);
        pointer-events:all;
        width:clamp(260px,22vw,480px);
        max-height:clamp(220px,58vh,680px);
        display:flex; flex-direction:column; gap:clamp(4px,0.4vh,8px);
        background:rgba(0,8,18,0.90);
        border:1px solid #0a3535; border-radius:6px;
        padding:clamp(8px,0.7vh,14px) clamp(8px,0.7vw,14px);
      }
      #cmd-fleet-label {
        font-size:clamp(9px,0.7vw,15px); letter-spacing:0.22em; color:#2a6a6a;
        flex-shrink:0;
      }
      #cmd-fleet-count { color:#1a4040; letter-spacing:0; font-size:0.9em; }

      /* State summary pills */
      #cmd-fleet-summary {
        display:flex; flex-wrap:wrap; gap:clamp(3px,0.3vw,6px);
        padding-bottom:clamp(4px,0.4vh,8px);
        border-bottom:1px solid #0a2828;
        flex-shrink:0; min-height:0;
      }
      .fleet-pill {
        background:rgba(0,12,22,0.8); border:1px solid #0a3535; border-radius:3px;
        padding:clamp(1px,0.15vh,3px) clamp(5px,0.4vw,9px);
        font-size:clamp(8px,0.65vw,13px); color:#5aafaf; white-space:nowrap;
      }
      .fleet-pill.p-active  { border-color:#003828; color:#00ffcc; }
      .fleet-pill.p-mining  { border-color:#3a2000; color:#ffaa00; }
      .fleet-pill.p-standby { border-color:#0a2828; color:#2a7070; }

      /* Scrollable fleet grid */
      #cmd-fleet {
        display:grid;
        grid-template-columns:repeat(auto-fill, minmax(clamp(68px,5.2vw,105px), 1fr));
        gap:clamp(2px,0.25vw,5px);
        overflow-y:auto; overflow-x:hidden;
        flex:1 1 auto; min-height:0;
        padding-right:3px;
      }
      #cmd-fleet::-webkit-scrollbar { width:3px; }
      #cmd-fleet::-webkit-scrollbar-track { background:transparent; }
      #cmd-fleet::-webkit-scrollbar-thumb { background:#0a3535; border-radius:2px; }

      .dbadge {
        padding:clamp(3px,0.3vh,6px) clamp(4px,0.35vw,7px);
        border:1px solid #0e2828; border-radius:4px;
        background:rgba(0,8,18,0.88); color:#2a6060;
        display:flex; flex-direction:column; gap:1px;
        cursor:pointer; transition:border-color 0.15s, background 0.15s;
        overflow:hidden;
      }
      .dbadge:hover { border-color:#1a4a4a; background:rgba(0,16,28,0.92); }
      .dbadge .d-name  { font-size:clamp(7px,0.52vw,10px); color:#2a6a6a; letter-spacing:0.1em; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .dbadge .d-state { font-size:clamp(7px,0.55vw,11px); font-weight:bold; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .dbadge .d-cargo { font-size:clamp(6px,0.48vw,9px); letter-spacing:-0.02em; color:#1a4040; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .dbadge .d-cap   { font-size:clamp(6px,0.46vw,9px); color:#1a5252; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .dbadge.mining   { border-color:#3a2000; background:rgba(14,6,0,0.92); }
      .dbadge.mining .d-state { color:#ffaa00; }
      .dbadge.mining .d-name  { color:#6a4000; }
      .dbadge.mining .d-cargo { color:#4a2a00; }
      .dbadge.mining .d-cap   { color:#3a1a00; }
      .dbadge.active   { border-color:#003828; background:rgba(0,12,10,0.92); }
      .dbadge.active .d-state { color:#00ffcc; }
      .dbadge.active .d-name  { color:#009977; }
      .dbadge.active .d-cargo { color:#006644; }
      .dbadge.active .d-cap   { color:#004433; }
      .dbadge.launch   { border-color:#332200; background:rgba(16,8,0,0.92); animation:launchPulse 0.6s ease-in-out infinite alternate; }
      .dbadge.launch .d-state { color:#ff8800; }
      .dbadge.launch .d-name  { color:#664400; }
      .dbadge.launch .d-cap   { color:#553300; }
      @keyframes launchPulse { from { box-shadow:0 0 4px #ff440022; } to { box-shadow:0 0 10px #ff880055; } }
      .fleet-pill.p-launch { border-color:#441100; color:#ff8800; }
      .dbadge.followed { border-color:#888800; box-shadow:0 0 8px #88880033; }
      .dbadge.followed .d-name  { color:#cccc00; }
      .dbadge.followed .d-state { color:#ffff44; }

      /* ── Resources — bottom left ── */
      #cmd-resources {
        position:absolute; bottom:clamp(14px,1.8vh,28px); left:clamp(12px,1.2vw,28px);
        background:rgba(0,8,18,0.88);
        border:1px solid #0a3535; border-radius:6px;
        padding:clamp(10px,0.9vh,18px) clamp(12px,1vw,20px);
        min-width:clamp(200px,18vw,300px);
        pointer-events:none;
      }
      .cmd-res-title {
        font-size:clamp(9px,0.7vw,14px); letter-spacing:0.22em; color:#2a6a6a;
        margin-bottom:clamp(6px,0.6vh,10px); padding-bottom:clamp(4px,0.4vh,8px);
        border-bottom:1px solid #0a2828;
      }
      #cmd-stat-chart { display:block; margin-bottom:clamp(6px,0.6vh,10px); border-radius:3px; width:100%; height:auto; }
      .cmd-res-rows { display:flex; flex-direction:column; gap:clamp(4px,0.4vh,8px); }
      .cmd-res-row {
        display:grid; grid-template-columns:clamp(10px,0.8vw,14px) clamp(38px,3.5vw,60px) 1fr auto;
        gap:clamp(4px,0.4vw,8px); align-items:center; font-size:clamp(11px,0.85vw,16px);
      }
      .cmd-res-dot { font-size:clamp(6px,0.5vw,9px); line-height:1; }
      .cmd-res-dot.ore  { color:#00ffcc; }
      .cmd-res-dot.goop { color:#ffaa44; }
      .cmd-res-name { color:#5aafaf; font-size:clamp(9px,0.7vw,13px); letter-spacing:0.1em; }
      .cmd-res-val  { color:#7efff5; font-weight:bold; text-align:right; }
      .cmd-res-rate { color:#3a7a6a; font-size:clamp(8px,0.65vw,12px); text-align:right; white-space:nowrap; min-width:clamp(46px,4vw,72px); }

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
    this.syncCamera();
  }

  exit(): void {
    this.cmdHUDEl.style.display = 'none';
    this.targetRing.visible = false;
    this.ghostRoute.visible = false;
  }

  // ── Update ────────────────────────────────────────────────────────────

  update(delta: number): void {
    this.updateOrbit(delta);
    this.updateGhostRoute();
    this.updateLaunch(delta);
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
      // If drone is docked/queued, stop following
      if (this.followedDrone.state === 'DOCKED') {
        this.stopFollowingDrone();
      } else {
        this.targetPivot.copy(this.followedDrone.mesh.position);
      }
    } else if (this.focusMode === 'asteroid' && this.focusedAsteroid?.alive) {
      this.targetPivot.copy(this.focusedAsteroid.mesh.position);
    }
    this.pivot.lerp(this.targetPivot, Math.min(1, delta * 5));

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
      if (!this.game.upgradePanel.visible) {
        this.game.upgradePanel.open();
      }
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
    this.syncCamera();
  }

  // Track which asteroid the camera is currently orbiting
  private focusedAsteroid: Asteroid | null = null;
  // Track which drone camera is following
  private followedDrone: Drone | null = null;
  private followedDroneIndex = -1;

  // AI Core auto-launch
  public aiCoreActive = false;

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
    this.targetPivot.set(0, 0, 0);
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
    this.focusMode          = 'carrier'; // don't conflict with asteroid focus
    this.focusedAsteroid    = null;
    // Zoom in close for a dramatic chase view
    this.orbitRadius = 25;
    this.orbitPitch  = 0.25;
    this.showFocusHint(`TRACKING DRONE ${index + 1} · CLICK AGAIN TO RELEASE`);
  }

  private stopFollowingDrone(): void {
    this.followedDrone      = null;
    this.followedDroneIndex = -1;
    this.showFocusHint('DRONE DOCKED — RELEASED');
  }

  private showFocusHint(msg: string): void {
    let hint = document.getElementById('cmd-focus-hint');
    if (!hint) {
      hint = document.createElement('div');
      hint.id = 'cmd-focus-hint';
      hint.style.cssText = `
        position:fixed; top:50%; left:50%; transform:translate(-50%,-50%);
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
        // Hold — queue another drone every 0.45 s
        this.launchHoldTimer += delta;
        if (this.launchHoldTimer >= 0.45) {
          this.launchHoldTimer -= 0.45;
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

  // ── Fleet HUD ─────────────────────────────────────────────────────────

  private updateFleetHUD(): void {
    const fleetEl   = document.getElementById('cmd-fleet');
    const summaryEl = document.getElementById('cmd-fleet-summary');
    const countEl   = document.getElementById('cmd-fleet-count');
    if (!fleetEl) return;

    const allDrones = this.game.drones.allDrones;
    if (!allDrones) return;

    const total = allDrones.length;

    // ── Summary pills ─────────────────────────────────────────────────────
    if (summaryEl) {
      let standby = 0, launching = 0, flying = 0, mining = 0, returning = 0;
      for (const d of allDrones) {
        if (d.state === 'DOCKED')                                              standby++;
        else if (d.state === 'ELEVATING' || d.state === 'WARMUP'
              || d.state === 'LAUNCHING')                                      launching++;
        else if (d.state === 'FLYING_OUT')                                     flying++;
        else if (d.state === 'MINING')                                         mining++;
        else if (d.state === 'RETURNING' || d.state === 'LANDING'
              || d.state === 'UNLOADING')                                      returning++;
      }
      const pending = this.game.drones.pendingCount;
      const pills: string[] = [];
      if (standby   > 0) pills.push(`<span class="fleet-pill p-standby">${standby} STANDBY</span>`);
      if (launching > 0) pills.push(`<span class="fleet-pill p-launch">${launching} LAUNCH</span>`);
      if (pending   > 0) pills.push(`<span class="fleet-pill p-standby">${pending} QUEUED</span>`);
      if (flying    > 0) pills.push(`<span class="fleet-pill p-active">${flying} OUTBOUND</span>`);
      if (mining    > 0) pills.push(`<span class="fleet-pill p-mining">${mining} MINING</span>`);
      if (returning > 0) pills.push(`<span class="fleet-pill p-active">${returning} RETURN</span>`);
      summaryEl.innerHTML = pills.join('');
    }
    if (countEl) countEl.textContent = `(${total})`;

    // ── Rebuild DOM only when count changes or follow state changes ───────
    const expectedCount = allDrones.length;
    const currentBadges = fleetEl.querySelectorAll('.dbadge');

    if (currentBadges.length !== expectedCount) {
      // Full rebuild — wire click listeners
      fleetEl.innerHTML = '';
      allDrones.forEach((d, i) => {
        const badge = document.createElement('div');
        badge.className = 'dbadge';
        badge.dataset['idx'] = String(i);
        badge.innerHTML = `
          <div class="d-name">${d.callsign}</div>
          <div class="d-state"></div>
          <div class="d-cargo"></div>
          <div class="d-cap"></div>
        `;
        badge.addEventListener('click', () => this.followDrone(d, i));
        fleetEl.appendChild(badge);
      });
    }

    // Update badge content and classes each frame
    const badges = fleetEl.querySelectorAll<HTMLElement>('.dbadge');
    allDrones.forEach((d, i) => {
      const badge = badges[i];
      if (!badge) return;

      const isMining   = d.state === 'MINING';
      const isLaunch   = d.state === 'ELEVATING' || d.state === 'WARMUP' || d.state === 'LAUNCHING';
      const isActive   = d.state === 'FLYING_OUT' || d.state === 'RETURNING'
                      || d.state === 'LANDING'    || d.state === 'UNLOADING';
      const isFollowed = this.followedDroneIndex === i;

      badge.className = 'dbadge'
        + (isMining   ? ' mining'   : '')
        + (isLaunch   ? ' launch'   : '')
        + (isActive   ? ' active'   : '')
        + (isFollowed ? ' followed' : '');

      const cap    = Math.round(d.stats.capacity);
      const ore    = Math.floor(d.oreAmount);
      const pct    = Math.round((ore / cap) * 100);
      // Compact bar: 8 chars when fleet is large, 10 otherwise
      const barLen = total > 30 ? 6 : total > 15 ? 8 : 10;
      const filled = Math.min(barLen, Math.max(0, Math.round((pct / 100) * barLen)));
      const bar    = '█'.repeat(filled) + '░'.repeat(barLen - filled);

      const stateLabel: Record<string, string> = {
        DOCKED: 'DOCKED', ELEVATING: 'ELEV↑', WARMUP: 'WARM', LAUNCHING: 'BOOST!',
        FLYING_OUT: 'OUT', MINING: 'MINE',
        RETURNING: 'RTN', LANDING: 'LND', UNLOADING: 'UNLOD',
      };

      badge.querySelector('.d-name')!.textContent  = isFollowed
        ? `◉ ${d.callsign}` : d.callsign;
      badge.querySelector('.d-state')!.textContent = stateLabel[d.state] ?? d.state;
      badge.querySelector('.d-cargo')!.textContent = `${bar} ${pct}%`;
      badge.querySelector('.d-cap')!.textContent   = `${ore}/${cap} ore`;
    });
  }
}
