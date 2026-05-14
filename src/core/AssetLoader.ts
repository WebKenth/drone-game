/**
 * AssetLoader — GLTF/DRACO models + textures + audio manifest.
 * Emits progress events for the loading screen.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface AssetManifest {
  models: Record<string, string>;
  textures: Record<string, string>;
  cubeTextures?: Record<string, string[]>;
}

export class AssetLoader {
  private readonly gltfLoader: GLTFLoader;
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly cubeLoader = new THREE.CubeTextureLoader();

  public models   = new Map<string, GLTF>();
  public textures = new Map<string, THREE.Texture>();
  public cubeTextures = new Map<string, THREE.CubeTexture>();

  onProgress?: (loaded: number, total: number, item: string) => void;

  constructor() {
    const draco = new DRACOLoader();
    draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(draco);
  }

  async loadManifest(manifest: AssetManifest): Promise<void> {
    const tasks: Array<Promise<void>> = [];
    const modelKeys   = Object.keys(manifest.models);
    const textureKeys = Object.keys(manifest.textures);
    const cubeKeys    = Object.keys(manifest.cubeTextures ?? {});
    const total = modelKeys.length + textureKeys.length + cubeKeys.length;
    let loaded = 0;

    const tick = (name: string) => {
      loaded++;
      this.onProgress?.(loaded, total, name);
    };

    for (const key of modelKeys) {
      tasks.push(
        this.loadGLTF(manifest.models[key]!).then(gltf => {
          this.models.set(key, gltf);
          tick(key);
        })
      );
    }

    for (const key of textureKeys) {
      tasks.push(
        this.loadTexture(manifest.textures[key]!).then(tex => {
          this.textures.set(key, tex);
          tick(key);
        })
      );
    }

    if (manifest.cubeTextures) {
      for (const key of cubeKeys) {
        tasks.push(
          this.loadCubeTexture(manifest.cubeTextures[key]!).then(tex => {
            this.cubeTextures.set(key, tex);
            tick(key);
          })
        );
      }
    }

    await Promise.all(tasks);
  }

  private loadGLTF(url: string): Promise<GLTF> {
    return new Promise((resolve, reject) => {
      this.gltfLoader.load(url, resolve, undefined, reject);
    });
  }

  private loadTexture(url: string): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => {
      this.textureLoader.load(url, resolve, undefined, reject);
    });
  }

  private loadCubeTexture(urls: string[]): Promise<THREE.CubeTexture> {
    return new Promise((resolve, reject) => {
      this.cubeLoader.load(urls, resolve, undefined, reject);
    });
  }
}
