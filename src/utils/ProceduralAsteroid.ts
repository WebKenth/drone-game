/**
 * ProceduralAsteroid.ts — Generates the belt background InstancedMesh.
 * Each instance is randomly deformed at the shader level via vertex noise.
 * PERFORMANCE: Single draw call for all 200+ background asteroids via InstancedMesh.
 */
import * as THREE from 'three';
import { CONFIG }     from '@/config';
import { MathUtils }  from './MathUtils';
import { ORE_TYPES }  from '@/constants';

export class ProceduralAsteroid {
  private readonly dummy = new THREE.Object3D();

  /**
   * Creates an InstancedMesh asteroid belt and adds it to the given scene.
   * Returns the mesh so the caller can also add it.
   */
  createBelt(count: number, scene: THREE.Scene): THREE.InstancedMesh {
    // Base geometry — low-poly icosahedron
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const pos = geo.attributes['position']!;

    // Deform once, bake into geometry
    for (let i = 0; i < pos.count; i++) {
      const n = MathUtils.noise2d(pos.getX(i) * 4, pos.getZ(i) * 4);
      const r = 0.8 + n * 0.5;
      pos.setXYZ(i, pos.getX(i) * r, pos.getY(i) * r, pos.getZ(i) * r);
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color:     0x3a3a4a,
      roughness: 0.95,
      metalness: 0.05,
    });

    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.castShadow    = true;
    mesh.receiveShadow = true;

    const beltR = CONFIG.asteroidBeltRadius;
    const beltW = CONFIG.asteroidBeltWidth;

    for (let i = 0; i < count; i++) {
      const angle  = Math.random() * Math.PI * 2;
      const radius = beltR + (Math.random() - 0.5) * beltW;
      const y      = (Math.random() - 0.5) * beltW * 0.15;

      this.dummy.position.set(
        Math.cos(angle) * radius,
        y,
        Math.sin(angle) * radius,
      );

      const s = MathUtils.rand(CONFIG.asteroidMinScale, CONFIG.asteroidMaxScale);
      this.dummy.scale.set(s, s * MathUtils.rand(0.7, 1.3), s);
      this.dummy.rotation.set(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
      );
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);

      // Tint by ore type (approximate — full PBR per-instance needs custom shader)
      const oreIdx  = Math.floor(Math.random() * ORE_TYPES.length);
      const colors: number[] = [0x3a3a4a, 0x2a3a5a, 0x4a2a5a, 0x0a0a1a];
      mesh.setColorAt(i, new THREE.Color(colors[oreIdx] ?? 0x3a3a4a));
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    scene.add(mesh);
    return mesh;
  }
}
