/**
 * LaunchStation.ts — THE drone launcher. One massive gun under the carrier bow.
 *
 * Starts as a single fat barrel (mono-cannon). Each "Additional Launch Barrel"
 * upgrade calls addBarrel(), which rebuilds the barrel cluster geometry:
 *
 *   1 barrel → single cannon,    no spin
 *   2 barrels → dual (180° apart), spins slowly
 *   3 barrels → trigun (120°),    spins
 *   4 barrels → quadgun (90°),    spins faster
 *   5 barrels → pentgun (72°),    spins faster
 *   6 barrels → hexgun (60°),     spins fast
 *
 * The hub and mounting strut are permanent; only the spin group is rebuilt.
 * Muzzle glow: bright white→cyan sphere + expanding ring, ~0.3 s.
 */
import * as THREE from 'three';
import type { SceneManager } from '@/core/SceneManager';
import type { Drone }        from '@/entities/Drone';
import type { Asteroid }     from '@/entities/Asteroid';

// ── Geometry constants ────────────────────────────────────────────────────────

/**
 * Carrier geometry reference (from buildUragaCarrier):
 *   Deck:  BoxGeometry(32, 1.4, 100) at y=5  → deck bottom y = 4.3, spans z=-50..+50
 *   Hulls: at x=±10, y=-0.5, h=6            → open centre strip between them
 *   Cross-struts at z = -35, -10, 15, 40
 *   Bow end: z = -50
 *
 * Gun sits flush under the deck in the bow section, past the -35 strut.
 * Hub centre y = deck_bottom - hub_radius = 4.3 - 2.2 = 2.1
 * Gun z = -42 → hub body spans z = -42±5 = -37..-47, clear of strut at -35.
 * Barrels point toward bow (-Z), muzzle tips at z = -42 - BARREL_LEN/2 = -49,
 * just at the bow edge — visually sticking out of the front of the ship.
 */

/** Gun hub centre Y — low enough that barrel ring clears deck bottom (4.3) when spinning.
 *  Top of barrel ring = GUN_Y + BARREL_RING_R = 0.8 + 2.8 = 3.6, well under deck at 4.3. */
const GUN_Y         = 0.8;
/** Gun hub centre Z — bow section, past the -35 cross-strut. */
const GUN_Z         = -42;
/** Deck underside Y. */
const DECK_BOTTOM_Y = 4.3;

/** Hub (central shaft) radius — big and imposing. */
const HUB_R         = 2.2;
/** Hub length along Z. */
const HUB_LEN       = 10.0;

/** Barrel length — long cannon barrels. */
const BARREL_LEN    = 14.0;
/** Barrel ring radius — distance of barrel axes from hub centre. */
const BARREL_RING_R = 2.8;
/** Barrel outer radius. */
const BARREL_R      = 0.9;

/** Barrel spin speed (rad/s) — scales with barrel count. */
const BASE_SPIN     = 1.2;

/** How long the gun stays in FIRING (spinning fast) after each shot. */
const FIRING_SUSTAIN  = 1.2;
/** Cooldown after a launch before accepting the next drone (s). */
const COOLDOWN_DURATION = 0.25;
/** Muzzle flash duration (s). */
const MUZZLE_DURATION   = 0.35;

type StationState = 'IDLE' | 'FIRING' | 'COOLDOWN';

export class LaunchStation {
  /** Always 0 — there is exactly one LaunchStation in the game. */
  readonly index: number;

  /** How many barrels are currently on the gun (1–6). */
  barrelCount = 1;

  /** World-space muzzle tip of the active barrel — where drones spawn. */
  readonly padPos: THREE.Vector3;

  private state:        StationState = 'IDLE';
  private activeDrone:  Drone | null  = null;
  private cooldownTimer = 0;
  private firingTimer   = 0; // counts down after each shot — keeps spin going
  private spinAngle     = 0;
  private muzzleTimer   = 0;

  // ── Scene reference (needed to add/remove on barrel upgrade) ─────────────────
  private readonly scene: SceneManager;

  // ── Permanent geometry ────────────────────────────────────────────────────────
  private readonly gunCenter: THREE.Vector3;

  // ── Spin group (rebuilt on addBarrel) ────────────────────────────────────────
  private spinGroup!:  THREE.Group;
  private barrelMats:  THREE.MeshStandardMaterial[] = [];

  // ── Muzzle fx (permanent, repositioned on fire) ───────────────────────────────
  private readonly muzzleGlow:    THREE.Mesh;
  private readonly muzzleGlowMat: THREE.MeshBasicMaterial;
  private readonly muzzleRing:    THREE.Mesh;
  private readonly muzzleRingMat: THREE.MeshBasicMaterial;

  constructor(scene: SceneManager, index: number) {
    this.index  = index;
    this.scene  = scene;
    this.gunCenter = new THREE.Vector3(0, GUN_Y, GUN_Z);
    this.padPos    = new THREE.Vector3(0, GUN_Y, GUN_Z - BARREL_LEN / 2);

    const add = (o: THREE.Object3D) => scene.add('command', o);

    // ── Mounting plate — flush against the deck underside ────────────────────
    const plateMat = new THREE.MeshStandardMaterial({
      color: 0x0d1820, roughness: 0.4, metalness: 1.0,
    });
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(HUB_R * 2.6, 0.5, HUB_LEN + 2.0),
      plateMat,
    );
    plate.position.set(0, DECK_BOTTOM_Y - 0.25, GUN_Z);
    add(plate);

    // ── Gimbal ring — decorative ring where struts meet the gun ──────────────
    const gimbalGeo = new THREE.TorusGeometry(HUB_R + 0.6, 0.4, 10, 24);
    const gimbalMat = new THREE.MeshStandardMaterial({
      color: 0x1a3040, roughness: 0.3, metalness: 1.0,
    });
    const gimbal = new THREE.Mesh(gimbalGeo, gimbalMat);
    gimbal.position.copy(this.gunCenter);
    gimbal.position.z += HUB_LEN * 0.15; // slightly aft of muzzle
    gimbal.rotation.y = Math.PI / 2; // face along Z
    add(gimbal);

    // ── Hub (central cylinder — the spine of the gun) ─────────────────────────
    const hubMat = new THREE.MeshStandardMaterial({
      color: 0x131f2e, roughness: 0.25, metalness: 1.0,
      emissive: new THREE.Color(0x001a2a), emissiveIntensity: 0.3,
    });
    const hubGeo = new THREE.CylinderGeometry(HUB_R, HUB_R * 1.1, HUB_LEN, 16);
    const hub = new THREE.Mesh(hubGeo, hubMat);
    hub.position.copy(this.gunCenter);
    hub.rotation.x = Math.PI / 2;
    add(hub);

    // ── Breech block (boxy mass at the aft end of the hub) ───────────────────
    const breechMat = new THREE.MeshStandardMaterial({
      color: 0x0a1520, roughness: 0.4, metalness: 1.0,
    });
    const breech = new THREE.Mesh(
      new THREE.BoxGeometry(HUB_R * 2.4, HUB_R * 2.4, 4.0),
      breechMat,
    );
    breech.position.set(0, GUN_Y, GUN_Z + HUB_LEN / 2 + 1.8);
    add(breech);

    // ── Coolant pipes along the hub (decorative) ──────────────────────────────
    const pipeMat = new THREE.MeshStandardMaterial({
      color: 0x1a3a4a, roughness: 0.3, metalness: 1.0,
    });
    for (let i = 0; i < 4; i++) {
      const pa = (i / 4) * Math.PI * 2 + Math.PI / 8;
      const px = Math.cos(pa) * (HUB_R + 0.55);
      const py = Math.sin(pa) * (HUB_R + 0.55);
      const pipe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, HUB_LEN * 0.9, 6),
        pipeMat,
      );
      pipe.position.set(px, GUN_Y + py, GUN_Z);
      pipe.rotation.x = Math.PI / 2;
      add(pipe);
    }

    // ── Muzzle glow sphere ────────────────────────────────────────────────────
    this.muzzleGlowMat = new THREE.MeshBasicMaterial({
      color: 0x88ffff, blending: THREE.AdditiveBlending,
      depthWrite: false, transparent: true, opacity: 1.0,
    });
    this.muzzleGlow = new THREE.Mesh(
      new THREE.SphereGeometry(2.2, 10, 10),
      this.muzzleGlowMat,
    );
    this.muzzleGlow.visible = false;
    add(this.muzzleGlow);

    // ── Muzzle ring ───────────────────────────────────────────────────────────
    this.muzzleRingMat = new THREE.MeshBasicMaterial({
      color: 0x00ffee, blending: THREE.AdditiveBlending,
      depthWrite: false, transparent: true, opacity: 1.0,
      side: THREE.DoubleSide,
    });
    this.muzzleRing = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 2.2, 20),
      this.muzzleRingMat,
    );
    this.muzzleRing.rotation.y = Math.PI / 2;
    this.muzzleRing.visible = false;
    add(this.muzzleRing);

    // Build initial single-barrel geometry
    this._rebuildBarrels();
  }

  // ── Public API ───────────────────────────────────────────────────────────────

  get isIdle(): boolean { return this.state === 'IDLE'; }

  /** Add one barrel (call once per upgrade). Max 6. Returns false if already at 6. */
  addBarrel(): boolean {
    if (this.barrelCount >= 6) return false;
    this.barrelCount++;
    this._rebuildBarrels();
    return true;
  }

  assign(drone: Drone, target: Asteroid): void {
    this.state        = 'FIRING';
    this.activeDrone  = drone;
    this.firingTimer  = FIRING_SUSTAIN; // keep spinning for this long after the shot

    this.padPos.set(0, this.barrelCount === 1 ? GUN_Y : GUN_Y + BARREL_RING_R, GUN_Z - BARREL_LEN / 2);
    drone.fireDirect(target, this.padPos);

    this.muzzleTimer = MUZZLE_DURATION;
    this._triggerMuzzleFlash();
  }

  // ── Per-frame update ──────────────────────────────────────────────────────────

  update(delta: number): void {
    // Spin — only when barrelCount > 1
    if (this.barrelCount > 1) {
      const firing = this.firingTimer > 0;
      const speed  = firing ? BASE_SPIN * 18 : BASE_SPIN * 0.18;
      this.spinAngle += speed * delta;
      this.spinGroup.rotation.z = this.spinAngle;
    }

    // Tick firing sustain timer
    if (this.firingTimer > 0) {
      this.firingTimer = Math.max(0, this.firingTimer - delta);
      if (this.firingTimer <= 0 && this.state === 'FIRING') {
        this.state         = 'COOLDOWN';
        this.cooldownTimer = 0;
        this.activeDrone   = null;
      }
    }

    // Muzzle flash
    if (this.muzzleTimer > 0) {
      this.muzzleTimer = Math.max(0, this.muzzleTimer - delta);
      const f = this.muzzleTimer / MUZZLE_DURATION;
      this.muzzleGlow.visible = true;
      this.muzzleGlow.scale.setScalar(0.4 + f * 1.4);
      this.muzzleGlowMat.opacity = f;
      this.muzzleGlowMat.color.setHex(f > 0.55 ? 0xffffff : 0x44ddff);
      this.muzzleRing.visible = true;
      this.muzzleRing.scale.setScalar(1 + (1 - f) * 4);
      this.muzzleRingMat.opacity = f * 0.85;
    } else {
      this.muzzleGlow.visible = false;
      this.muzzleRing.visible = false;
    }

    // Barrel emissive pulse
    const pulse = 0.5 + 0.5 * Math.sin(Date.now() * 0.012);
    for (const mat of this.barrelMats) {
      if (this.state !== 'IDLE') {
        mat.emissive.setHex(0x003c6a);
        mat.emissiveIntensity = 0.25 + pulse * 0.35;
      } else {
        mat.emissiveIntensity = Math.max(0, mat.emissiveIntensity - delta * 2.5);
      }
    }

    // Cooldown → IDLE
    if (this.state === 'COOLDOWN') {
      this.cooldownTimer += delta;
      if (this.cooldownTimer >= COOLDOWN_DURATION) {
        this.cooldownTimer = 0;
        this.state = 'IDLE';
      }
    }
  }

  // ── Private helpers ───────────────────────────────────────────────────────────

  /**
   * Tear down and rebuild the spin group with the current barrelCount.
   * Called on construction and after each addBarrel().
   */
  private _rebuildBarrels(): void {
    // Remove old spin group if it exists
    if (this.spinGroup) {
      this.scene.remove('command', this.spinGroup);
      this.spinGroup.clear();
    }

    this.barrelMats = [];
    this.spinGroup  = new THREE.Group();
    this.spinGroup.position.copy(this.gunCenter);

    const n = this.barrelCount;

    if (n === 1) {
      // ── Single cannon — centred on the hub axis ───────────────────────────
      const mat = this._barrelMat();
      this.barrelMats.push(mat);

      // Main barrel tube
      const bGeo = new THREE.CylinderGeometry(BARREL_R * 1.5, BARREL_R * 1.7, BARREL_LEN, 12);
      const barrel = new THREE.Mesh(bGeo, mat);
      barrel.rotation.x = Math.PI / 2;
      this.spinGroup.add(barrel);

      // Muzzle brake rings (3 rings near tip)
      for (let r = 0; r < 3; r++) {
        const rz = -BARREL_LEN / 2 + 1.2 + r * 1.6;
        this.spinGroup.add(this._muzzleRingMesh(0, 0, rz, BARREL_R * 1.9));
      }
      // Breech flange
      this.spinGroup.add(this._flangeMesh(0, 0, BARREL_LEN / 2 - 1.0, BARREL_R * 2.4));

      this.padPos.set(0, GUN_Y, GUN_Z - BARREL_LEN / 2);

    } else {
      // ── Multi-barrel ring ────────────────────────────────────────────────
      for (let b = 0; b < n; b++) {
        const angle = (b / n) * Math.PI * 2;
        const bx = Math.cos(angle) * BARREL_RING_R;
        const by = Math.sin(angle) * BARREL_RING_R;

        const mat = this._barrelMat();
        this.barrelMats.push(mat);

        // Barrel cylinder
        const bGeo = new THREE.CylinderGeometry(BARREL_R, BARREL_R * 1.1, BARREL_LEN, 10);
        const barrel = new THREE.Mesh(bGeo, mat);
        barrel.position.set(bx, by, 0);
        barrel.rotation.x = Math.PI / 2;
        this.spinGroup.add(barrel);

        // Muzzle rings on each barrel
        for (let r = 0; r < 2; r++) {
          const rz = -BARREL_LEN / 2 + 0.8 + r * 1.4;
          this.spinGroup.add(this._muzzleRingMesh(bx, by, rz, BARREL_R * 1.5));
        }
      }

      // Central collar rings (visual — hold the barrels together)
      for (const rz of [-BARREL_LEN * 0.3, 0, BARREL_LEN * 0.3]) {
        const collar = new THREE.Mesh(
          new THREE.TorusGeometry(BARREL_RING_R + BARREL_R + 0.3, 0.35, 8, n * 4),
          new THREE.MeshStandardMaterial({ color: 0x1a3040, roughness: 0.2, metalness: 1.0 }),
        );
        collar.rotation.x = Math.PI / 2;
        collar.position.z = rz;
        this.spinGroup.add(collar);
      }

      // padPos = top barrel muzzle tip (barrel 0 snapped to top after first fire,
      // for now initialise at the top position)
      this.padPos.set(0, GUN_Y + BARREL_RING_R, GUN_Z - BARREL_LEN / 2);
    }

    this.scene.add('command', this.spinGroup);
  }

  /** Snap the spin group so barrel 0 is at the top (+Y), update padPos. */
  private _snapAndUpdateMuzzle(): void {
    if (this.barrelCount === 1) {
      // No ring — barrel is always on axis
      this.padPos.set(0, GUN_Y, GUN_Z - BARREL_LEN / 2);
      return;
    }
    const step    = (Math.PI * 2) / this.barrelCount;
    const topAngle = Math.PI / 2; // barrel 0 at +Y
    this.spinAngle = Math.round(this.spinAngle / step) * step + topAngle;
    this.spinGroup.rotation.z = this.spinAngle;
    this.padPos.set(0, GUN_Y + BARREL_RING_R, GUN_Z - BARREL_LEN / 2);
  }

  private _triggerMuzzleFlash(): void {
    this.muzzleGlow.position.copy(this.padPos);
    this.muzzleRing.position.copy(this.padPos);
    this.muzzleGlow.scale.setScalar(1.8);
    this.muzzleRing.scale.setScalar(1.0);
    this.muzzleGlowMat.opacity = 1.0;
    this.muzzleRingMat.opacity = 0.85;
    this.muzzleGlow.visible = true;
    this.muzzleRing.visible = true;
  }

  /** Create a standard barrel material. */
  private _barrelMat(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: 0x0c1a26, roughness: 0.2, metalness: 1.0,
      emissive: new THREE.Color(0x000000), emissiveIntensity: 0,
    });
  }

  /** Small torus ring at a local position within the spin group. */
  private _muzzleRingMesh(lx: number, ly: number, lz: number, r: number): THREE.Mesh {
    const geo = new THREE.TorusGeometry(r, 0.18, 6, 14);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x2a4a5a, roughness: 0.2, metalness: 1.0,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(lx, ly, lz);
    m.rotation.x = Math.PI / 2; // face along Z
    return m;
  }

  /** Breech flange disc. */
  private _flangeMesh(lx: number, ly: number, lz: number, r: number): THREE.Mesh {
    const geo = new THREE.CylinderGeometry(r, r, 0.6, 12);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x0a1520, roughness: 0.3, metalness: 1.0,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(lx, ly, lz);
    m.rotation.x = Math.PI / 2;
    return m;
  }
}
