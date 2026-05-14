/**
 * SteeringBehaviors.ts — Autonomous drone movement helpers.
 * Craig Reynolds-style seek, arrive, avoid.
 * PERFORMANCE: Returns a pre-allocated force vector (no allocation per call).
 */
import * as THREE from 'three';

const _desired = new THREE.Vector3();
const _steer   = new THREE.Vector3();

export const SteeringBehaviors = {
  /**
   * Seek — steer toward target at full speed.
   * Returns a steering force (acceleration) vector.
   */
  seek(
    position:   THREE.Vector3,
    target:     THREE.Vector3,
    velocity:   THREE.Vector3,
    maxSpeed:   number,
  ): THREE.Vector3 {
    _desired.subVectors(target, position).normalize().multiplyScalar(maxSpeed);
    return _steer.subVectors(_desired, velocity);
  },

  /**
   * Arrive — slow down as agent nears the target.
   */
  arrive(
    position:    THREE.Vector3,
    target:      THREE.Vector3,
    velocity:    THREE.Vector3,
    maxSpeed:    number,
    slowRadius:  number,
  ): THREE.Vector3 {
    const toTarget = _desired.subVectors(target, position);
    const dist     = toTarget.length();
    const speed    = dist < slowRadius ? maxSpeed * (dist / slowRadius) : maxSpeed;
    _desired.normalize().multiplyScalar(speed);
    return _steer.subVectors(_desired, velocity);
  },

  /**
   * Avoid — lateral steer away from a list of obstacle positions.
   * aheadDist: how far to project the "threat zone" in front of agent.
   */
  avoid(
    position:  THREE.Vector3,
    velocity:  THREE.Vector3,
    obstacles: THREE.Vector3[],
    aheadDist: number,
    radius:    number,
  ): THREE.Vector3 {
    _steer.set(0, 0, 0);
    if (velocity.lengthSq() < 0.001) return _steer;

    const ahead = position.clone().addScaledVector(
      velocity.clone().normalize(), aheadDist
    );

    let mostThreatening: THREE.Vector3 | null = null;
    let minDist = Infinity;

    for (const obs of obstacles) {
      const d = ahead.distanceTo(obs);
      if (d < radius && d < minDist) {
        minDist = d;
        mostThreatening = obs;
      }
    }

    if (mostThreatening) {
      _steer.subVectors(ahead, mostThreatening).normalize().multiplyScalar(radius * 2);
    }
    return _steer;
  },
} as const;
