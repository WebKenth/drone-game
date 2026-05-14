/**
 * Entity.ts — Abstract base class for all game objects (ECS-light).
 * PERFORMANCE: Use InstancedMesh in subclasses for large populations.
 */
import * as THREE from 'three';
import * as CANNON from 'cannon-es';

export abstract class Entity {
  public mesh!: THREE.Mesh | THREE.Group;
  public body?: CANNON.Body;
  public alive = true;
  public readonly id: string;

  private static _counter = 0;

  constructor(prefix = 'entity') {
    this.id = `${prefix}_${++Entity._counter}`;
  }

  /** Called every frame by Game.update */
  abstract update(delta: number): void;

  /** Called before entity is removed from the scene */
  abstract onRemove(): void;

  /** Sync Three.js mesh to Cannon-es body position/rotation */
  protected syncMeshToBody(): void {
    if (!this.body || !this.mesh) return;
    this.mesh.position.copy(this.body.position as unknown as THREE.Vector3);
    this.mesh.quaternion.copy(this.body.quaternion as unknown as THREE.Quaternion);
  }
}
