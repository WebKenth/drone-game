/**
 * InstancedDroneRenderer.ts — Renders the entire drone fleet in 2 draw calls.
 *
 * Performance contract:
 *   • ONE InstancedMesh for all drone bodies      (pre-allocated MAX_DRONES)
 *   • ONE InstancedMesh for all afterburner cones (pre-allocated MAX_DRONES)
 *   • ONE pool of Line objects for mining lasers  (capped at MAX_LASERS)
 *   • ZERO PointLights — glow is additive-blended geometry only
 *
 * Call update(drones) once per frame from DroneFleetManager.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SceneManager } from '@/core/SceneManager';
import type { Drone }        from '@/entities/Drone';

const MAX_DRONES = 2048;
const MAX_LASERS = 64;   // max simultaneously visible mining lasers

/** Body tint per state — gives at-a-glance fleet status at any zoom level. */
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

// ── Module-level scratch objects — zero per-frame allocation ───────────────
const _dummy  = new THREE.Object3D();
const _color  = new THREE.Color();
const _offset = new THREE.Vector3();

export class InstancedDroneRenderer {
  private readonly bodyMesh: THREE.InstancedMesh;
  private readonly coneMesh: THREE.InstancedMesh;
  private readonly laserPool: THREE.Line[];

  constructor(scene: SceneManager) {
    // ── Drone bodies — merged geometry, one draw call for the whole fleet ──
    const bodyGeo = buildDroneGeo();
    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.9 });
    this.bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, MAX_DRONES);
    this.bodyMesh.count = 0;
    this.bodyMesh.castShadow    = false;
    this.bodyMesh.receiveShadow = false;
    this.bodyMesh.frustumCulled = false; // let our own visibility logic handle it
    this.bodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add('command', this.bodyMesh);

    // ── Afterburner cones — additive blending: black = invisible, bright = on ─
    const coneGeo = new THREE.ConeGeometry(0.52, 7.0, 6); // 6-sided = cheap
    coneGeo.rotateX(Math.PI / 2);
    const coneMat = new THREE.MeshBasicMaterial({
      color:    0xffffff,           // tint overridden per-instance via instanceColor
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    this.coneMesh = new THREE.InstancedMesh(coneGeo, coneMat, MAX_DRONES);
    this.coneMesh.count = 0;
    this.coneMesh.castShadow    = false;
    this.coneMesh.receiveShadow = false;
    this.coneMesh.frustumCulled = false;
    this.coneMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add('command', this.coneMesh);

    // ── Mining laser pool ──────────────────────────────────────────────────
    this.laserPool = [];
    for (let i = 0; i < MAX_LASERS; i++) {
      const geo  = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(), new THREE.Vector3(),
      ]);
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color: 0x00ffff, transparent: true, opacity: 0.75 }),
      );
      line.visible        = false;
      line.frustumCulled  = false;
      scene.add('command', line);
      this.laserPool.push(line);
    }
  }

  /** Called once per frame after all Drone.update() calls have run. */
  update(drones: Drone[]): void {
    const n = drones.length;
    this.bodyMesh.count = n;
    this.coneMesh.count = n;

    let laserIdx = 0;

    for (let i = 0; i < n; i++) {
      const d = drones[i]!;

      // ── Body ────────────────────────────────────────────────────────────
      if (d.visible) {
        _dummy.position.copy(d.position);
        _dummy.quaternion.copy(d.quaternion);
        _dummy.scale.setScalar(d.visualScale);
      } else {
        // Push off-screen; zero scale avoids any fragment work
        _dummy.position.set(0, -99999, 0);
        _dummy.quaternion.identity();
        _dummy.scale.setScalar(0.0001);
      }
      _dummy.updateMatrix();
      this.bodyMesh.setMatrixAt(i, _dummy.matrix);
      _color.setHex(STATE_TINT[d.state] ?? 0x223344);
      this.bodyMesh.setColorAt(i, _color);

      // ── Afterburner cone ─────────────────────────────────────────────────
      // With additive blending, colour (0,0,0) = invisible — no material swap needed.
      if (d.visible && d.afterburnerOpacity > 0.01) {
        // Offset the cone to the engine nozzle position in world space
        _offset.set(0, 0, 1.6).applyQuaternion(d.quaternion);
        _dummy.position.copy(d.position).add(_offset);
        _dummy.quaternion.copy(d.quaternion);
        _dummy.scale.set(d.afterburnerScaleXY, d.afterburnerScaleXY, d.afterburnerScaleZ);
        _dummy.updateMatrix();
        this.coneMesh.setMatrixAt(i, _dummy.matrix);
        _color.setHex(d.afterburnerColorHex);
        _color.multiplyScalar(d.afterburnerOpacity); // dim → fade
        this.coneMesh.setColorAt(i, _color);
      } else {
        _dummy.position.set(0, -99999, 0);
        _dummy.scale.setScalar(0.0001);
        _dummy.updateMatrix();
        this.coneMesh.setMatrixAt(i, _dummy.matrix);
        _color.set(0, 0, 0);
        this.coneMesh.setColorAt(i, _color);
      }

      // ── Mining laser ─────────────────────────────────────────────────────
      if (d.laserVisible && laserIdx < this.laserPool.length) {
        const line = this.laserPool[laserIdx++]!;
        line.visible = true;
        const pos = line.geometry.attributes['position'] as THREE.BufferAttribute;
        pos.setXYZ(0, d.position.x, d.position.y, d.position.z);
        pos.setXYZ(1, d.laserEnd.x,  d.laserEnd.y,  d.laserEnd.z);
        pos.needsUpdate = true;
      }
    }

    // Hide unused laser pool slots
    for (let i = laserIdx; i < this.laserPool.length; i++) {
      this.laserPool[i]!.visible = false;
    }

    this.bodyMesh.instanceMatrix.needsUpdate = true;
    if (this.bodyMesh.instanceColor) this.bodyMesh.instanceColor.needsUpdate = true;
    this.coneMesh.instanceMatrix.needsUpdate = true;
    if (this.coneMesh.instanceColor) this.coneMesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.bodyMesh.geometry.dispose();
    this.coneMesh.geometry.dispose();
  }
}

// ── Drone geometry helper ──────────────────────────────────────────────────

function buildDroneGeo(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(1.0, 0.35, 2.4);

  const wing = new THREE.BoxGeometry(2.4, 0.08, 0.9);
  wing.applyMatrix4(new THREE.Matrix4().makeTranslation(0, -0.12, 0.3));

  const pod = new THREE.CylinderGeometry(0.18, 0.22, 0.5, 6);
  pod.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  pod.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, 1.15));

  const merged = mergeGeometries([body, wing, pod]);
  return merged ?? body; // fallback to body-only if merge fails
}
