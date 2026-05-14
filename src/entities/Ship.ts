/**
 * Ship.ts — The carrier ship entity (interior + exterior models).
 * PERFORMANCE: Collision mesh is simplified; visuals are full LOD.
 */
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Entity }       from './Entity';
import type { SceneManager } from '@/core/SceneManager';
import type { PhysicsWorld } from '@/core/PhysicsWorld';
import type { AssetLoader }  from '@/core/AssetLoader';

export class Ship extends Entity {
  private readonly sceneManager: SceneManager;
  private readonly physics: PhysicsWorld;
  private readonly assets: AssetLoader;

  // Drone spawn/dock points in world space
  public readonly dockingBays: THREE.Vector3[] = [];

  constructor(scene: SceneManager, physics: PhysicsWorld, assets: AssetLoader) {
    super('ship');
    this.sceneManager = scene;
    this.physics      = physics;
    this.assets       = assets;
  }

  init(): void {
    const gltf = this.assets.models.get('carrier');
    if (gltf) {
      this.mesh = gltf.scene;
      this.mesh.traverse(child => {
        if (child instanceof THREE.Mesh) {
          child.castShadow    = true;
          child.receiveShadow = true;
        }
      });
    } else {
      // Procedural fallback carrier box
      const geo = new THREE.BoxGeometry(20, 6, 50);
      const mat = new THREE.MeshStandardMaterial({
        color: 0x2a3a4a, roughness: 0.8, metalness: 0.6,
      });
      this.mesh = new THREE.Mesh(geo, mat);
    }

    // Static physics body for the carrier in command scene
    const halfExtents = new CANNON.Vec3(10, 3, 25);
    this.body = this.physics.createBoxBody(
      halfExtents, 0, new CANNON.Vec3(0, 0, 0)
    );
    this.body.type = CANNON.Body.STATIC;

    // Add to both scenes (interior scene has a separate interior mesh)
    this.sceneManager.add('command', this.mesh);

    // Dock points (bays along starboard side of ship)
    for (let i = 0; i < 4; i++) {
      this.dockingBays.push(new THREE.Vector3(-12, 2, -15 + i * 10));
    }

    // Interior collision walls (invisible, static bodies)
    this.buildInteriorCollision();
  }

  private buildInteriorCollision(): void {
    // Floor
    const floor = this.physics.createBoxBody(
      new CANNON.Vec3(9, 0.2, 24), 0, new CANNON.Vec3(0, -0.2, 0)
    );
    floor.type = CANNON.Body.STATIC;

    // Ceiling
    const ceiling = this.physics.createBoxBody(
      new CANNON.Vec3(9, 0.2, 24), 0, new CANNON.Vec3(0, 3.2, 0)
    );
    ceiling.type = CANNON.Body.STATIC;

    // Walls (port/starboard)
    [[-9.2, 1.5, 0], [9.2, 1.5, 0]].forEach(([x, y, z]) => {
      const w = this.physics.createBoxBody(
        new CANNON.Vec3(0.2, 1.5, 24), 0, new CANNON.Vec3(x!, y!, z!)
      );
      w.type = CANNON.Body.STATIC;
    });

    // Fore/aft walls
    [[0, 1.5, -24.2], [0, 1.5, 24.2]].forEach(([x, y, z]) => {
      const w = this.physics.createBoxBody(
        new CANNON.Vec3(9, 1.5, 0.2), 0, new CANNON.Vec3(x!, y!, z!)
      );
      w.type = CANNON.Body.STATIC;
    });
  }

  /** Returns the dock point for a given bay index */
  getDockPosition(index: number): THREE.Vector3 {
    return this.dockingBays[index % this.dockingBays.length]!.clone();
  }

  update(_delta: number): void {
    // Carrier is static — no update needed
  }

  onRemove(): void {
    this.sceneManager.remove('command', this.mesh);
    if (this.body) this.physics.removeBody(this.body);
  }
}
