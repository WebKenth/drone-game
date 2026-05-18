/**
 * InstancedDroneRenderer.ts — Renders the entire drone fleet.
 *
 * Draw calls:
 *   • ONE InstancedMesh — drone bodies
 *   • ONE Points        — engine trail dots (ring-buffer, additive)
 *   • ONE Line pool     — mining lasers (max MAX_LASERS)
 *
 * Engine plume cones are NOT rendered here — they live on LaunchStation
 * as muzzle-flash meshes so they look like guns firing.
 *
 * No PointLights. No per-drone scene objects. No glow spheres.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SceneManager } from '@/core/SceneManager';
import type { Drone }        from '@/entities/Drone';

const MAX_DRONES = 2048;
const MAX_LASERS = 64;
const TRAIL_LEN  = 12;   // position history steps per drone
const TRAIL_FADE = 0.7;  // brightest trail opacity (decays toward 0 at oldest)

/** Body tint per state. */
const STATE_TINT: Record<string, number> = {
  DOCKED:     0x0d1e2e,
  ELEVATING:  0x1a3a88,
  WARMUP:     0x884400,
  LAUNCHING:  0x2255aa,
  FLYING_OUT: 0x2a5a88,
  MINING:     0xaa4400,
  RETURNING:  0x1a5a44,
  LANDING:    0x223355,
  UNLOADING:  0x0d1e1e,
};

/** Trail colour per state — only for airborne drones. */
const TRAIL_COLOR: Record<string, number> = {
  ELEVATING:  0x4466ff,
  WARMUP:     0xff6600,
  LAUNCHING:  0x88ccff,
  FLYING_OUT: 0x00ffcc,
  MINING:     0xffaa00,
  RETURNING:  0x0099dd,
  LANDING:    0x2266aa,
  UNLOADING:  0x00ffcc,
};

// Scratch — zero per-frame allocation
const _dummy  = new THREE.Object3D();
const _color  = new THREE.Color();
const _nozzle = new THREE.Vector3(); // world-space nozzle position

export class InstancedDroneRenderer {
  private readonly bodyMesh:   THREE.InstancedMesh;
  private readonly laserPool:  THREE.Line[];

  // Trail — single Points object, ring-buffer per drone
  private readonly trailPoints: THREE.Points;
  private readonly trailPos:    Float32Array; // x,y,z per point
  private readonly trailCol:    Float32Array; // r,g,b per point (brightness encodes alpha)
  private readonly trailHead:   Int32Array;   // ring-buffer write head per drone
  private readonly trailBuf:    Float32Array; // MAX_DRONES × TRAIL_LEN × 3

  constructor(scene: SceneManager) {
    // ── Bodies ────────────────────────────────────────────────────────────────
    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.9 });
    this.bodyMesh = new THREE.InstancedMesh(buildDroneGeo(), bodyMat, MAX_DRONES);
    this.bodyMesh.count = 0;
    this.bodyMesh.castShadow    = false;
    this.bodyMesh.receiveShadow = false;
    this.bodyMesh.frustumCulled = false;
    this.bodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add('command', this.bodyMesh);

    // ── Engine trail ──────────────────────────────────────────────────────────
    const totalPts   = MAX_DRONES * TRAIL_LEN;
    this.trailPos    = new Float32Array(totalPts * 3);
    this.trailCol    = new Float32Array(totalPts * 3);
    this.trailHead   = new Int32Array(MAX_DRONES).fill(0);
    this.trailBuf    = new Float32Array(MAX_DRONES * TRAIL_LEN * 3);

    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    trailGeo.setAttribute('color',    new THREE.BufferAttribute(this.trailCol, 3));

    this.trailPoints = new THREE.Points(trailGeo, new THREE.PointsMaterial({
      size:            2.8,
      sizeAttenuation: true,
      vertexColors:    true,
      blending:        THREE.AdditiveBlending,
      depthWrite:      false,
      transparent:     true,
    }));
    this.trailPoints.frustumCulled = false;
    scene.add('command', this.trailPoints);

    // ── Mining laser pool ─────────────────────────────────────────────────────
    this.laserPool = [];
    for (let i = 0; i < MAX_LASERS; i++) {
      const geo  = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(), new THREE.Vector3(),
      ]);
      const line = new THREE.Line(geo,
        new THREE.LineBasicMaterial({ color: 0x00ffff, transparent: true, opacity: 0.75 }),
      );
      line.visible       = false;
      line.frustumCulled = false;
      scene.add('command', line);
      this.laserPool.push(line);
    }
  }

  update(drones: Drone[]): void {
    const n = drones.length;
    this.bodyMesh.count = n;

    let laserIdx = 0;

    for (let i = 0; i < n; i++) {
      const d = drones[i]!;

      // ── Body ─────────────────────────────────────────────────────────────────
      if (d.visible) {
        _dummy.position.copy(d.position);
        _dummy.quaternion.copy(d.quaternion);
        _dummy.scale.setScalar(d.visualScale);
      } else {
        _dummy.position.set(0, -99999, 0);
        _dummy.quaternion.identity();
        _dummy.scale.setScalar(0.0001);
      }
      _dummy.updateMatrix();
      this.bodyMesh.setMatrixAt(i, _dummy.matrix);
      _color.setHex(STATE_TINT[d.state] ?? 0x223344);
      this.bodyMesh.setColorAt(i, _color);

      // ── Trail — record nozzle position ────────────────────────────────────────
      const isAirborne = d.visible && d.state !== 'DOCKED';
      if (isAirborne) {
        // Sample from nozzle so the trail flows out of the engine correctly
        _nozzle.set(0, 0, -1.2).applyQuaternion(d.quaternion).add(d.position);
        const head = this.trailHead[i]!;
        const base = (i * TRAIL_LEN + head) * 3;
        this.trailBuf[base]     = _nozzle.x;
        this.trailBuf[base + 1] = _nozzle.y;
        this.trailBuf[base + 2] = _nozzle.z;
        this.trailHead[i] = (head + 1) % TRAIL_LEN;
      }

      // ── Trail — write to Points buffer ────────────────────────────────────────
      _color.setHex(TRAIL_COLOR[d.state] ?? 0x00ffcc);
      const head = this.trailHead[i]!;
      for (let t = 0; t < TRAIL_LEN; t++) {
        // t=0 → newest sample (head-1 wrap), t=TRAIL_LEN-1 → oldest
        const slot    = (head - 1 - t + TRAIL_LEN * 2) % TRAIL_LEN;
        const bufBase = (i * TRAIL_LEN + slot) * 3;
        const ptBase  = (i * TRAIL_LEN + t)    * 3;

        // Quadratic fade: bright at nozzle, zero at tail
        const fade = isAirborne
          ? TRAIL_FADE * Math.pow(1 - t / TRAIL_LEN, 2)
          : 0;

        this.trailPos[ptBase]     = this.trailBuf[bufBase]!;
        this.trailPos[ptBase + 1] = this.trailBuf[bufBase + 1]!;
        this.trailPos[ptBase + 2] = this.trailBuf[bufBase + 2]!;
        this.trailCol[ptBase]     = _color.r * fade;
        this.trailCol[ptBase + 1] = _color.g * fade;
        this.trailCol[ptBase + 2] = _color.b * fade;
      }

      // ── Mining laser ──────────────────────────────────────────────────────────
      if (d.laserVisible && laserIdx < this.laserPool.length) {
        const line = this.laserPool[laserIdx++]!;
        line.visible = true;
        const pos = line.geometry.attributes['position'] as THREE.BufferAttribute;
        pos.setXYZ(0, d.position.x, d.position.y, d.position.z);
        pos.setXYZ(1, d.laserEnd.x,  d.laserEnd.y,  d.laserEnd.z);
        pos.needsUpdate = true;
      }
    }

    for (let i = laserIdx; i < this.laserPool.length; i++) {
      this.laserPool[i]!.visible = false;
    }

    this.bodyMesh.instanceMatrix.needsUpdate = true;
    if (this.bodyMesh.instanceColor) this.bodyMesh.instanceColor.needsUpdate = true;


    const trailGeo = this.trailPoints.geometry;
    (trailGeo.attributes['position'] as THREE.BufferAttribute).needsUpdate = true;
    (trailGeo.attributes['color']    as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.bodyMesh.geometry.dispose();
    this.trailPoints.geometry.dispose();
  }
}

function buildDroneGeo(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(1.0, 0.35, 2.4);

  const wing = new THREE.BoxGeometry(2.4, 0.08, 0.9);
  wing.applyMatrix4(new THREE.Matrix4().makeTranslation(0, -0.12, 0.3));

  const pod = new THREE.CylinderGeometry(0.18, 0.22, 0.5, 6);
  pod.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  pod.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, 1.15));

  return mergeGeometries([body, wing, pod]) ?? body;
}
