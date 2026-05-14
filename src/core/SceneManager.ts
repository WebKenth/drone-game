/**
 * SceneManager — owns the Three.js renderer, cameras, and scene graph.
 * Two scenes: INTERIOR (player walks ship) and COMMAND (top-down space).
 * PERFORMANCE: Single WebGL renderer shared; only active scene rendered.
 */
import * as THREE from 'three';
import { CONFIG } from '@/config';

export type SceneKey = 'interior' | 'command';

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scenes: Record<SceneKey, THREE.Scene>;
  public readonly cameras: Record<SceneKey, THREE.PerspectiveCamera | THREE.OrthographicCamera>;

  private activeKey: SceneKey = 'interior';
  private transitionAlpha = 0;
  private transitionTarget: SceneKey | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.LinearToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    // ── Interior scene ──────────────────────────────────────────────────────
    const interiorScene = new THREE.Scene();
    interiorScene.background = new THREE.Color(0x0a0c12);
    interiorScene.fog = new THREE.Fog(0x0a0c12, 20, 60);

    const interiorCam = new THREE.PerspectiveCamera(
      75, window.innerWidth / window.innerHeight, 0.05, 200
    );
    interiorCam.position.set(0, 1.7, 0);

    // Interior ambient — bright enough to always see
    const ambientIn = new THREE.AmbientLight(0xffffff, 1.2);
    const pointIn   = new THREE.PointLight(0x7efff5, 3, 30);
    pointIn.position.set(0, 3, 0);
    pointIn.castShadow = true;
    interiorScene.add(ambientIn, pointIn);

    // ── Command scene ────────────────────────────────────────────────────────
    const commandScene = new THREE.Scene();
    commandScene.background = new THREE.Color(0x000005);

    const commandCam = new THREE.PerspectiveCamera(
      60, window.innerWidth / window.innerHeight, 1, 50000
    );
    commandCam.position.set(0, 200, 400);
    commandCam.lookAt(0, 0, 0);

    const ambientCmd = new THREE.AmbientLight(0xffffff, 2.5);
    const sunCmd     = new THREE.DirectionalLight(0xfff5e0, 3.5);
    sunCmd.position.set(5000, 3000, 2000);
    const fillCmd    = new THREE.DirectionalLight(0xaac8ff, 1.5);
    fillCmd.position.set(-3000, 1000, -2000);
    commandScene.add(ambientCmd, sunCmd, fillCmd);

    this.scenes  = { interior: interiorScene, command: commandScene };
    this.cameras = { interior: interiorCam,   command: commandCam };

    window.addEventListener('resize', this.onResize);
  }

  get activeScene(): THREE.Scene       { return this.scenes[this.activeKey]; }
  get activeCamera(): THREE.Camera     { return this.cameras[this.activeKey]; }
  get key(): SceneKey                  { return this.activeKey; }

  beginTransition(to: SceneKey): void {
    this.activeKey        = to;          // switch scene immediately
    this.transitionTarget = to;
    this.transitionAlpha  = 0;
  }

  /** Returns true when the transition is fully complete */
  updateTransition(delta: number): boolean {
    if (!this.transitionTarget) return false;
    this.transitionAlpha += delta / CONFIG.modeTransitionDuration;
    if (this.transitionAlpha >= 1) {
      this.transitionTarget = null;
      return true;
    }
    return false;
  }

  render(): void {
    this.renderer.render(this.activeScene, this.activeCamera);
  }

  add(key: SceneKey, ...objects: THREE.Object3D[]): void {
    objects.forEach(o => this.scenes[key].add(o));
  }

  remove(key: SceneKey, ...objects: THREE.Object3D[]): void {
    objects.forEach(o => this.scenes[key].remove(o));
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
  }

  private onResize = (): void => {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    for (const cam of Object.values(this.cameras)) {
      if (cam instanceof THREE.PerspectiveCamera) {
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
      }
    }
  };
}
