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

const SKY_TEXTURE_URLS: Record<ScenePresetId, string> = {
  sunny_coast: './textures/sky_sunny_coast.jpg',
  golden_sunset: './textures/sky_golden_sunset.jpg',
  neon_cyber: './textures/sky_neon_cyber.jpg',
};

/**
 * Manages WebGPURenderer initialization (via three/webgpu) with seamless fallback
 * to WebGL2, 360° panoramic equirectangular skyboxes, real IBL reflections, and 3 lighting presets.
 */
export class RendererEngine {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public renderer!: ActiveRenderer;
  public controls: OrbitControls | null = null;
  public backend: 'WebGPU' | 'WebGL2' = 'WebGL2';

  private readonly ambientLight: THREE.AmbientLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly skyDome: THREE.Mesh;
  private readonly skyMaterial: THREE.MeshBasicMaterial;
  private readonly skyTextureCache = new Map<ScenePresetId, THREE.Texture>();
  private readonly textureLoader = new THREE.TextureLoader();

  private pmremGenerator: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private currentPreset: ScenePresetId = 'sunny_coast';
  private container: HTMLElement | null = null;

  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 1800);
    this.camera.position.set(121, 3.2, -6.5);

    // Bright physical lighting rig calibrated for both WebGPURenderer and WebGL2
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.9);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight(0xbbe4ff, 0xc7b195, 1.45);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5de, 3.2);
    this.sunLight.position.set(70, 95, 45);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 360;
    const d = 120;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight(0x88d8ff, 1.0);
    this.rimLight.position.set(-60, 45, -80);
    this.scene.add(this.rimLight);

    // 360° Panoramic Sky Dome (guarantees crisp textured sky on both WebGPU and WebGL2)
    this.skyMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(750, 48, 32), this.skyMaterial);
    this.skyDome.name = 'PanoramicSkyDome';
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);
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
    this.renderer.toneMappingExposure = 1.15;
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
      // Headless / software environments remain safe
    }
  }

  private getSkyTexture(presetId: ScenePresetId): THREE.Texture | null {
    if (typeof window === 'undefined' || typeof Image === 'undefined') return null;
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return null;

    const cached = this.skyTextureCache.get(presetId);
    if (cached) return cached;

    const tex = this.textureLoader.load(SKY_TEXTURE_URLS[presetId]);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.skyTextureCache.set(presetId, tex);
    return tex;
  }

  public applyScenePreset(presetId: ScenePresetId): void {
    this.currentPreset = presetId;
    const cfg = getScenePresetConfig(presetId);

    // Apply panoramic equirectangular skybox to sky dome + environment IBL
    const skyTex = this.getSkyTexture(presetId);
    if (skyTex) {
      this.skyMaterial.map = skyTex;
      this.skyMaterial.color.setHex(0xffffff);
      this.skyMaterial.needsUpdate = true;
      this.scene.background = skyTex;
      this.scene.environment = skyTex;
    } else {
      this.scene.background = new THREE.Color(cfg.skyBottomColor);
    }

    // Subtle distance atmospheric haze (never hides the sky dome)
    this.scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity * 0.45);

    this.ambientLight.intensity =
      presetId === 'sunny_coast' ? 0.95 : presetId === 'golden_sunset' ? 0.72 : 0.48;
    this.ambientLight.color.setHex(
      presetId === 'golden_sunset' ? 0xffdfc2 : presetId === 'neon_cyber' ? 0x9ab8ff : 0xffffff
    );

    this.sunLight.color.setHex(cfg.sunColor);
    this.sunLight.intensity = cfg.sunIntensity;
    this.sunLight.position.set(...cfg.sunPosition);

    this.hemiLight.color.setHex(cfg.hemiSkyColor);
    this.hemiLight.groundColor.setHex(cfg.hemiGroundColor);
    this.hemiLight.intensity = cfg.hemiIntensity * 1.25;

    this.rimLight.intensity = presetId === 'neon_cyber' ? 2.0 : 0.95;
    this.rimLight.color.setHex(presetId === 'neon_cyber' ? 0xd946ef : 0x88d8ff);

    if (this.renderer) {
      this.renderer.toneMappingExposure = cfg.exposure * 1.06;
    }

    // Boost neon emissive materials & tint ocean surface per preset
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
      if (mat && mat.userData?.isNeonEmissive) {
        mat.emissiveIntensity = (mat.userData.baseEmissiveIntensity ?? 1.4) * cfg.emissiveBoost;
      }
      if (mesh.name === 'CoastalOcean' && mat && 'color' in mat) {
        const tint =
          presetId === 'sunny_coast'
            ? 0xffffff
            : presetId === 'golden_sunset'
              ? 0xffb38a
              : 0x3b6699;
        mat.color.setHex(tint);
      }
    });
  }

  public updateFocusPosition(x: number, z: number): void {
    // Keep sky dome centered on camera & directional shadow frustum following rider
    this.skyDome.position.set(x, 0, z);
    const cfg = getScenePresetConfig(this.currentPreset);
    this.sunLight.position.set(
      x + cfg.sunPosition[0],
      cfg.sunPosition[1],
      z + cfg.sunPosition[2]
    );
    this.sunLight.target.position.set(x, 0, z);
    this.sunLight.target.updateMatrixWorld();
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
    for (const tex of this.skyTextureCache.values()) {
      tex.dispose();
    }
    this.skyTextureCache.clear();
    this.renderer?.dispose();
  }
}
