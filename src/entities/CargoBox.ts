/**
 * CargoBox.ts — Visual cargo containers that pile up outside the refinery.
 * PERFORMANCE: InstancedMesh with up to 64 boxes; indices recycled.
 */
import * as THREE from 'three';
import { Entity } from './Entity';
import type { SceneManager } from '@/core/SceneManager';

const MAX_BOXES = 64;

export class CargoBox extends Entity {
  private readonly instanced: THREE.InstancedMesh;
  private count = 0;
  private readonly dummy = new THREE.Object3D();

  constructor(scene: SceneManager, anchor: THREE.Vector3) {
    super('cargo');
    const geo = new THREE.BoxGeometry(1.2, 0.8, 1.8);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x8a6a2a, roughness: 0.9, metalness: 0.3,
    });
    this.instanced = new THREE.InstancedMesh(geo, mat, MAX_BOXES);
    this.instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instanced.castShadow    = true;
    this.instanced.receiveShadow = true;
    this.instanced.count         = 0;
    this.instanced.position.copy(anchor);
    this.mesh = this.instanced;

    scene.add('command', this.instanced);
  }

  addBox(): void {
    if (this.count >= MAX_BOXES) {
      // Recycle oldest (shift left) — simple ring buffer alternative
      this.count = MAX_BOXES - 1;
    }
    const row = Math.floor(this.count / 8);
    const col = this.count % 8;
    this.dummy.position.set(col * 1.4 - 5.6, row * 0.85, 0);
    this.dummy.rotation.y = (Math.random() - 0.5) * 0.3;
    this.dummy.updateMatrix();
    this.instanced.setMatrixAt(this.count, this.dummy.matrix);
    this.count++;
    this.instanced.count = this.count;
    this.instanced.instanceMatrix.needsUpdate = true;
  }

  clearAll(): void {
    this.count = 0;
    this.instanced.count = 0;
    this.instanced.instanceMatrix.needsUpdate = true;
  }

  update(_delta: number): void { /* static */ }
  onRemove(): void { this.instanced.removeFromParent(); }
}
