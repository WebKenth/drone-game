/**
 * Asteroid.ts — Individual interactive asteroid entity.
 * Types: normal (standard), rich (2× ore), dense (high health, blue-grey).
 */
import * as THREE from 'three';
import { Entity }      from './Entity';
import { globalEvents } from '@/core/EventSystem';

export type AsteroidType = 'normal' | 'rich' | 'dense';

export class Asteroid extends Entity {
  public readonly maxHealth:    number;
  public health:                number;
  public readonly oreMultiplier: number;
  public readonly asteroidType:  AsteroidType;

  constructor(
    position: THREE.Vector3,
    scale    = 1,
    richness = 0.5,
    type: AsteroidType = 'normal',
  ) {
    super('asteroid');
    this.asteroidType  = type;
    this.oreMultiplier = type === 'rich' ? 2 : 1;
    this.maxHealth = 200 * scale * richness;
    this.health    = this.maxHealth;

    // IcosahedronGeometry at detail 2 gives a good base polygon count for deformation
    const geo = new THREE.IcosahedronGeometry(scale, 2);
    const pos = geo.attributes['position'] as THREE.BufferAttribute;

    // Multi-frequency noise deformation for craggy, lumpy rock look
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const lump  = Math.sin(x * 1.3 + 0.7) * Math.cos(y * 1.1) * Math.sin(z * 1.5) * scale * 0.35;
      const bump  = Math.sin(x * 3.2 + y * 2.7) * Math.cos(z * 3.1) * scale * 0.15;
      const grit  = (Math.random() - 0.5) * scale * 0.08;
      const noise = lump + bump + grit;
      const len   = Math.sqrt(x*x + y*y + z*z);
      const s     = len > 0 ? (len + noise) / len : 1;
      pos.setXYZ(i, x * s, y * s, z * s);
    }
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    // Palette varies by type
    let hue: number, sat: number, lit: number, emissiveInt: number;
    if (type === 'rich') {
      hue = 0.08 + Math.random() * 0.04;   // warm amber-orange
      sat = 0.45 + Math.random() * 0.15;
      lit = 0.28 + richness * 0.18;
      emissiveInt = 0.18;
    } else if (type === 'dense') {
      hue = 0.62 + Math.random() * 0.06;   // blue-indigo
      sat = 0.18 + Math.random() * 0.12;
      lit = 0.10 + richness * 0.10;
      emissiveInt = 0.07;
    } else {
      hue = 0.05 + Math.random() * 0.08;   // rocky brown-grey
      sat = 0.05 + Math.random() * 0.15;
      lit = 0.18 + richness * 0.18;
      emissiveInt = 0.04;
    }
    const col  = new THREE.Color().setHSL(hue, sat, lit);
    const emCol = new THREE.Color().setHSL(hue + 0.02, sat * 0.5, lit * 0.4);

    const mat = new THREE.MeshStandardMaterial({
      color:             col,
      roughness:         0.95,
      metalness:         type === 'dense' ? 0.25 : 0.05,
      emissive:          emCol,
      emissiveIntensity: emissiveInt,
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.copy(position);
    this.mesh.castShadow    = true;
    this.mesh.receiveShadow = true;
    this.mesh.rotation.set(
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
    );

    // Rich asteroids emit a warm glow
    if (type === 'rich') {
      const glow = new THREE.PointLight(0xffaa22, 2.5, scale * 5 + 10);
      this.mesh.add(glow);
    }
  }

  mine(amount: number): number {
    const actual = Math.min(amount, this.health);
    this.health -= actual;
    if (this.health <= 0) {
      this.alive = false;
      globalEvents.emit('asteroid:depleted', { asteroidId: this.id });
    }
    return actual;
  }

  update(delta: number): void {
    // Very slow tumble — rocks in space
    this.mesh.rotation.y += delta * 0.018;
    this.mesh.rotation.x += delta * 0.007;
  }

  onRemove(): void {
    this.mesh.removeFromParent();
  }
}
