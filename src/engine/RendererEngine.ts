import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getScenePresetConfig } from '../config/catalog';
import type { ScenePresetId } from '../types';

export interface ActiveRenderer {
  domElement: HTMLCanvasElement;
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  setSize(width: number, height: number): void;
  setPixelRatio(ratio: number): void;
  toneMapping: THREE.ToneMapping;
  toneMappingExposure: number;
  shadowMap?: { enabled: boolean; type?: THREE.ShadowMapType };
  dispose(): void;
}

/**
 * Manages WebGPURenderer initialization (via three/webgpu) with seamless fallback
 * to WebGL2, PMREM physical IBL, and the 3 scene lighting presets.
 */
export class RendererEngine {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public renderer!: ActiveRenderer;
  public controls: OrbitControls | null = null;
  public backend: 'WebGPU' | 'WebGL2' = 'WebGL2';

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private pmremGenerator: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private currentPreset: ScenePresetId = 'sunny_coast';
  private container: HTMLElement | null = null;

  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 1400);
    this.camera.position.set(0, 4.2, -8.5);

    this.hemiLight = new THREE.HemisphereLight(0x90d5ff, 0x8d7b68, 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff3d6, 3.1);
    this.sunLight.position.set(70, 95, 45);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 360;
    const d = 110;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0x66ccff, 0.85);
    this.rimLight.position.set(-60, 40, -80);
    this.scene.add(this.rimLight);
  }

  public async init(container: HTMLElement): Promise<'WebGPU' | 'WebGL2'> {
    this.container = container;
    const width = Math.max(container.clientWidth || window.innerWidth || 1280, 320);
    const height = Math.max(container.clientHeight || window.innerHeight || 720, 240);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator;

    if (hasWebGPU) {
      try {
        const webgpuMod = (await import('three/webgpu')) as unknown as {
          WebGPURenderer: new (params: { antialias?: boolean }) => ActiveRenderer & {
            init(): Promise<void>;
          };
        };
        const gpuRenderer = new webgpuMod.WebGPURenderer({ antialias: true });
        await gpuRenderer.init();
        this.renderer = gpuRenderer;
        this.backend = 'WebGPU';
      } catch {
        this.initWebGLFallback();
      }
    } else {
      this.initWebGLFallback();
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    if (this.renderer.shadowMap) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 32;
    this.controls.maxPolarAngle = Math.PI * 0.485;

    this.applyScenePreset(this.currentPreset);
    window.addEventListener('resize', this.handleResize);
    return this.backend;
  }

  private initWebGLFallback(): void {
    const glRenderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer = glRenderer;
    this.backend = 'WebGL2';

    try {
      this.pmremGenerator = new THREE.PMREMGenerator(glRenderer);
      this.envRT = this.pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
      this.scene.environment = this.envRT.texture;
    } catch {
      // Headless / software environments without full PMREM support remain safe
    }
  }

  public applyScenePreset(presetId: ScenePresetId): void {
    this.currentPreset = presetId;
    const cfg = getScenePresetConfig(presetId);

    this.scene.background = new THREE.Color(cfg.skyBottomColor);
    this.scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);

    this.sunLight.color.setHex(cfg.sunColor);
    this.sunLight.intensity = cfg.sunIntensity;
    this.sunLight.position.set(...cfg.sunPosition);

    this.hemiLight.color.setHex(cfg.hemiSkyColor);
    this.hemiLight.groundColor.setHex(cfg.hemiGroundColor);
    this.hemiLight.intensity = cfg.hemiIntensity;

    this.rimLight.intensity = presetId === 'neon_cyber' ? 1.8 : 0.75;
    this.rimLight.color.setHex(presetId === 'neon_cyber' ? 0xb5179e : 0x66ccff);

    if (this.renderer) {
      this.renderer.toneMappingExposure = cfg.exposure;
    }

    // Boost neon emissive materials in Neon Cyber preset
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
      if (mat && mat.userData?.isNeonEmissive) {
        mat.emissiveIntensity = (mat.userData.baseEmissiveIntensity ?? 1.4) * cfg.emissiveBoost;
      }
      if (mesh.name === 'CoastalOcean' && mat && 'color' in mat) {
        mat.color.setHex(cfg.oceanColor);
      }
    });
  }

  public getCurrentPreset(): ScenePresetId {
    return this.currentPreset;
  }

  public render(): void {
    if (!this.renderer) return;
    this.renderer.render(this.scene, this.camera);
  }

  private readonly handleResize = (): void => {
    if (!this.container || !this.renderer) return;
    const width = Math.max(this.container.clientWidth || window.innerWidth, 320);
    const height = Math.max(this.container.clientHeight || window.innerHeight, 240);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  public dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.controls?.dispose();
    this.envRT?.dispose();
    this.pmremGenerator?.dispose();
    this.renderer?.dispose();
  }
}
