/**
 * PhysicsWorld — cannon-es wrapper.
 * PERFORMANCE: Fixed 60 Hz step; bodies disabled when not needed.
 */
import * as CANNON from 'cannon-es';

export class PhysicsWorld {
  public readonly world: CANNON.World;
  private readonly fixedStep = 1 / 60;
  private accumulator = 0;
  private readonly maxSubSteps = 3;

  constructor() {
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, 0, 0) });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = true;
    this.world.defaultContactMaterial.friction = 0.3;
    this.world.defaultContactMaterial.restitution = 0.1;
  }

  /** Call with raw delta (seconds) every frame */
  step(delta: number): void {
    this.accumulator += delta;
    let steps = 0;
    while (this.accumulator >= this.fixedStep && steps < this.maxSubSteps) {
      this.world.step(this.fixedStep);
      this.accumulator -= this.fixedStep;
      steps++;
    }
  }

  createSphereBody(radius: number, mass: number, pos: CANNON.Vec3): CANNON.Body {
    const body = new CANNON.Body({
      mass,
      shape: new CANNON.Sphere(radius),
      position: pos,
    });
    this.world.addBody(body);
    return body;
  }

  createBoxBody(half: CANNON.Vec3, mass: number, pos: CANNON.Vec3): CANNON.Body {
    const body = new CANNON.Body({
      mass,
      shape: new CANNON.Box(half),
      position: pos,
    });
    this.world.addBody(body);
    return body;
  }

  createCapsuleBody(radius: number, height: number, mass: number, pos: CANNON.Vec3): CANNON.Body {
    const body = new CANNON.Body({ mass, position: pos });
    // Approximate capsule with sphere + cylinder via two spheres
    body.addShape(new CANNON.Sphere(radius), new CANNON.Vec3(0, height / 2, 0));
    body.addShape(new CANNON.Sphere(radius), new CANNON.Vec3(0, -height / 2, 0));
    body.linearDamping = 0.99;
    body.angularDamping = 1.0; // prevent tipping
    this.world.addBody(body);
    return body;
  }

  removeBody(body: CANNON.Body): void {
    this.world.removeBody(body);
  }

  dispose(): void {
    this.world.bodies.forEach(b => this.world.removeBody(b));
  }
}
