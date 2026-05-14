/**
 * Player.ts — First/third-person player controller.
 * Uses direct position control (no physics) for reliable interior movement.
 * Mouse look gated behind pointer-lock; keyboard movement always active.
 */
import * as THREE from 'three';
import { Entity }        from './Entity';
import type { InputManager } from '@/core/InputManager';
import { CONFIG }        from '@/config';

export type ViewMode = 'first' | 'third';

const FLOOR_Y    = 0.0;   // world Y of the floor surface
const EYE_HEIGHT = 1.65;  // camera eye height above floor

export class Player extends Entity {
  public readonly camera: THREE.PerspectiveCamera;
  private readonly input:  InputManager;
  private viewMode: ViewMode = 'first';

  // Camera rig: yaw (left/right) → pitch (up/down) → camera
  private readonly yawObject   = new THREE.Object3D();
  private readonly pitchObject = new THREE.Object3D();

  // Position state (direct, no physics)
  private readonly pos   = new THREE.Vector3(0, FLOOR_Y, 0);
  private pitch          = 0;
  private readonly moveDir = new THREE.Vector3();

  // One-shot toggle tracking
  private prevToggleKey = false;

  constructor(input: InputManager) {
    super('player');
    this.input = input;

    this.camera = new THREE.PerspectiveCamera(
      75, window.innerWidth / window.innerHeight, 0.05, 200
    );
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    });

    // Yaw → pitch → camera hierarchy
    this.yawObject.add(this.pitchObject);
    this.pitchObject.add(this.camera);

    // Player body mesh (capsule, hidden in first-person)
    const geo = new THREE.CapsuleGeometry(
      CONFIG.playerCapsuleRadius, CONFIG.playerCapsuleHeight, 4, 8
    );
    this.mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x334455 }));
    (this.mesh as THREE.Mesh).castShadow = true;

    this.setViewMode('first');
    this.syncRig();
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode = mode;
    if (mode === 'first') {
      this.camera.position.set(0, 0, 0);
      (this.mesh as THREE.Mesh).visible = false;
    } else {
      this.camera.position.set(0, 0.4, -3.5);
      (this.mesh as THREE.Mesh).visible = true;
    }
  }

  update(delta: number): void {
    const keys  = this.input.keys;
    const speed = CONFIG.playerWalkSpeed *
                  (keys.sprint ? CONFIG.playerSprintMultiplier : 1);

    // ── Keyboard movement ──────────────────────────────────────────────────
    this.moveDir.set(0, 0, 0);
    if (keys.forward)  this.moveDir.z -= 1;
    if (keys.backward) this.moveDir.z += 1;
    if (keys.left)     this.moveDir.x -= 1;
    if (keys.right)    this.moveDir.x += 1;

    if (this.moveDir.lengthSq() > 0) {
      this.moveDir.normalize()
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yawObject.rotation.y);
      this.pos.x += this.moveDir.x * speed * delta;
      this.pos.z += this.moveDir.z * speed * delta;
    }

    // Simple corridor bounds (8 m half-width, 23 m half-length)
    this.pos.x = Math.max(-8, Math.min(8, this.pos.x));
    this.pos.z = Math.max(-23, Math.min(23, this.pos.z));
    this.pos.y = FLOOR_Y;

    // ── Mouse look (only when pointer-locked) ─────────────────────────────
    if (this.input.isPointerLocked) {
      const sens = CONFIG.mouseSensitivity;
      this.yawObject.rotation.y -= this.input.mouse.dx * sens;
      this.pitch = Math.max(-Math.PI / 2.2,
        Math.min(Math.PI / 2.2, this.pitch - this.input.mouse.dy * sens));
      this.pitchObject.rotation.x = this.pitch;
    }

    // ── View-mode toggle (one-shot on key-down) ────────────────────────────
    const toggleNow = keys.toggleView;
    if (toggleNow && !this.prevToggleKey) {
      this.setViewMode(this.viewMode === 'first' ? 'third' : 'first');
    }
    this.prevToggleKey = toggleNow;

    this.syncRig();
  }

  private syncRig(): void {
    // Move the mesh to feet position
    this.mesh.position.set(this.pos.x, this.pos.y + CONFIG.playerCapsuleHeight / 2 + CONFIG.playerCapsuleRadius, this.pos.z);
    // Camera rig sits at eye height
    this.yawObject.position.set(this.pos.x, this.pos.y + EYE_HEIGHT, this.pos.z);
  }

  get cameraRig(): THREE.Object3D { return this.yawObject; }

  onRemove(): void { /* no physics body to clean up */ }
}
