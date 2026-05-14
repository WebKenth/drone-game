/**
 * Station.ts — Interactive stations inside the carrier (refinery, fab, chair).
 * Player raycast hits these to trigger UI panels.
 */
import * as THREE from 'three';
import { Entity }        from './Entity';
import { globalEvents }  from '@/core/EventSystem';
import { STATION_IDS }   from '@/constants';

type StationId = typeof STATION_IDS[keyof typeof STATION_IDS];

export class Station extends Entity {
  public readonly stationId: StationId;
  private isHighlighted = false;
  private readonly baseMat: THREE.MeshStandardMaterial;
  private readonly hlMat:   THREE.MeshStandardMaterial;

  constructor(stationId: StationId, position: THREE.Vector3, label: string) {
    super('station');
    this.stationId = stationId;

    const geo = new THREE.BoxGeometry(1.4, 1.2, 0.8);
    this.baseMat = new THREE.MeshStandardMaterial({
      color: 0x1a3a5a, roughness: 0.6, metalness: 0.7,
      emissive: 0x002244, emissiveIntensity: 0.3,
    });
    this.hlMat = new THREE.MeshStandardMaterial({
      color: 0x2a5a8a, roughness: 0.4, metalness: 0.8,
      emissive: 0x006699, emissiveIntensity: 0.8,
    });

    this.mesh = new THREE.Mesh(geo, this.baseMat);
    this.mesh.position.copy(position);
    this.mesh.castShadow    = true;
    this.mesh.receiveShadow = true;
    this.mesh.userData['stationId'] = stationId;

    // Label sprite
    const canvas = document.createElement('canvas');
    canvas.width  = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#7efff5';
    ctx.font = 'bold 28px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label.toUpperCase(), 128, 40);
    const tex = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(0, 1.2, 0);
    sprite.scale.set(2, 0.5, 1);
    this.mesh.add(sprite);
  }

  highlight(on: boolean): void {
    if (this.isHighlighted === on) return;
    this.isHighlighted = on;
    (this.mesh as THREE.Mesh).material = on ? this.hlMat : this.baseMat;
  }

  interact(): void {
    globalEvents.emit('player:interact', { stationId: this.stationId });
  }

  update(_delta: number): void { /* static station */ }
  onRemove(): void { this.mesh.removeFromParent(); }
}
