/**
 * InteriorMode.ts — Player walking inside the carrier.
 * Pointer-lock first/third person; raycast station interaction.
 * PERFORMANCE: Raycasts only every 100 ms.
 */
import * as THREE from 'three';
import { Player }      from '@/entities/Player';
import { Station }     from '@/entities/Station';
import { globalEvents } from '@/core/EventSystem';
import { STATION_IDS } from '@/constants';
import type { Game }   from '@/core/Game';

export class InteriorMode {
  private readonly game:    Game;
  public  readonly player:  Player;
  private readonly stations: Station[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private rayTimer  = 0;
  private readonly RAY_INTERVAL = 0.1;
  private lastHighlighted: Station | null = null;

  constructor(game: Game) {
    this.game   = game;
    // Player no longer needs a PhysicsWorld — direct position control
    this.player = new Player(game.input);
    this.buildInterior();
  }

  private buildInterior(): void {
    const scene = this.game.scene.scenes.interior;

    // Player rig + mesh
    scene.add(this.player.cameraRig);
    scene.add(this.player.mesh as THREE.Object3D);

    // ── Geometry ─────────────────────────────────────────────────────────
    // Floor
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x1e2d3e, roughness: 0.9, metalness: 0.4 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 48), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Ceiling
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 48),
      new THREE.MeshStandardMaterial({ color: 0x141c28, roughness: 1 }),
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = 3;
    scene.add(ceiling);

    // Side walls
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1c2e40, roughness: 0.85 });
    for (const x of [-9, 9]) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(48, 3), wallMat);
      wall.position.set(x, 1.5, 0);
      wall.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2;
      wall.receiveShadow = true;
      scene.add(wall);
    }
    // Fore/aft walls
    for (const z of [-24, 24]) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(18, 3), wallMat);
      wall.position.set(0, 1.5, z);
      wall.rotation.y = z < 0 ? 0 : Math.PI;
      scene.add(wall);
    }

    // ── Lighting — bright enough to actually see ──────────────────────────
    // Strong ambient so nothing is pitch black
    scene.add(new THREE.AmbientLight(0xffffff, 0.9));

    // Warm overhead key light
    const sun = new THREE.DirectionalLight(0xfff5e0, 1.2);
    sun.position.set(0, 8, 0);
    sun.castShadow = true;
    scene.add(sun);

    // Cyan corridor strip lights
    for (let z = -20; z <= 20; z += 8) {
      const strip = new THREE.PointLight(0x7efff5, 1.5, 18);
      strip.position.set(0, 2.7, z);
      strip.castShadow = false;
      scene.add(strip);
    }

    // ── Stations ─────────────────────────────────────────────────────────
    const stationDefs = [
      { id: STATION_IDS.CAPTAINS_CHAIR, pos: new THREE.Vector3(0, 0, -18),  label: "Captain's Chair" },
      { id: STATION_IDS.REFINERY,       pos: new THREE.Vector3(-6, 0, -5),  label: 'Refinery' },
      { id: STATION_IDS.FABRICATION,    pos: new THREE.Vector3( 6, 0, -5),  label: 'Fabrication' },
      { id: STATION_IDS.UPGRADE_BENCH,  pos: new THREE.Vector3( 0, 0,  5),  label: 'Upgrades' },
    ] as const;

    for (const def of stationDefs) {
      const station = new Station(def.id, def.pos, def.label);
      this.stations.push(station);
      scene.add(station.mesh);
    }
  }

  enter(): void {
    // Point SceneManager at the player's camera
    (this.game.scene.cameras as Record<string, THREE.Camera>)['interior'] = this.player.camera;

    // Show click-to-lock overlay if pointer not yet locked
    if (!this.game.input.isPointerLocked) {
      this.showLockOverlay();
    }
  }

  exit(): void {
    // Don't exit pointer lock here — CommandMode.enter() does it.
    // This prevents a race where exitPointerLock + requestPointerLock
    // in the same frame causes the browser to deny both.
  }

  /** Called by Game.update every frame — NOT via entity loop */
  update(delta: number): void {
    this.player.update(delta);

    // Escape key exits interior → command
    if (this.game.input.keys.escape && this.game.input.isPointerLocked) {
      this.game.input.exitPointerLock();
      return;
    }

    // Station raycast
    this.rayTimer += delta;
    if (this.rayTimer >= this.RAY_INTERVAL) {
      this.rayTimer = 0;
      this.doRaycast();
    }

    if (this.game.input.keys.interact && this.lastHighlighted) {
      this.lastHighlighted.interact();
      // Clear the key so CommandMode doesn't immediately consume it
      this.game.input.keys.interact = false;
    }
  }

  private doRaycast(): void {
    const cam = this.player.camera;
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), cam);
    this.raycaster.far = 4;

    const meshes = this.stations.map(s => s.mesh as THREE.Mesh);
    const hits   = this.raycaster.intersectObjects(meshes, true);

    const hitStation = hits.length > 0
      ? this.stations.find(s => s.mesh === hits[0]!.object || s.mesh === hits[0]!.object.parent)
      ?? null
      : null;

    if (this.lastHighlighted !== hitStation) {
      this.lastHighlighted?.highlight(false);
      hitStation?.highlight(true);
      this.lastHighlighted = hitStation;
    }
  }

  private showLockOverlay(): void {
    const existing = document.getElementById('lock-overlay');
    if (existing) { existing.style.display = 'flex'; return; }

    const overlay = document.createElement('div');
    overlay.id = 'lock-overlay';
    overlay.innerHTML = `
      <div class="lock-msg">CLICK TO ENTER CARRIER</div>
      <div class="lock-sub">WASD&nbsp;·&nbsp;MOVE &nbsp;|&nbsp; MOUSE&nbsp;·&nbsp;LOOK &nbsp;|&nbsp; E&nbsp;·&nbsp;INTERACT &nbsp;|&nbsp; V&nbsp;·&nbsp;TOGGLE VIEW</div>
    `;
    document.body.appendChild(overlay);

    const style = document.createElement('style');
    style.textContent = `
      #lock-overlay {
        position:fixed; inset:0; background:rgba(0,8,16,0.8);
        display:flex; flex-direction:column; align-items:center; justify-content:center;
        gap:16px; z-index:50; cursor:pointer; pointer-events:all;
        font-family:'Courier New',monospace;
      }
      .lock-msg { font-size:1.6rem; letter-spacing:0.3em; color:#7efff5; text-shadow:0 0 20px #7efff5; }
      .lock-sub { font-size:0.75rem; letter-spacing:0.15em; color:#3a8a8a; }
    `;
    document.head.appendChild(style);

    overlay.addEventListener('click', () => {
      this.game.input.requestPointerLock(this.game.canvas);
      overlay.style.display = 'none';
    });

    document.addEventListener('pointerlockchange', () => {
      overlay.style.display = document.pointerLockElement ? 'none' : 'flex';
    });
  }
}