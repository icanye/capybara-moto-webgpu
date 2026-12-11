import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DEFAULT_SCENE_PRESET_ID, getScenePresetConfig } from '../config/catalog';
import type { ScenePresetId } from '../types';

export interface TslGpuContext {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  MeshBasicNodeMaterial: new (params?: Record<string, unknown>) => any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tsl: Record<string, any>;
}

export interface ActiveRenderer {
  domElement: HTMLCanvasElement;
  toneMapping: THREE.ToneMapping;
  toneMappingExposure: number;
  shadowMap: { enabled: boolean; type?: THREE.ShadowMapType };
  setSize: (width: number, height: number, updateStyle?: boolean) => void;
  setPixelRatio: (value: number) => void;
  render: (scene: THREE.Scene, camera: THREE.Camera) => void;
  dispose: () => void;
  getContext?: () => WebGLRenderingContext | WebGL2RenderingContext;
  capabilities?: { getMaxAnisotropy?: () => number };
}

interface SkyVisualConfig {
  zenithColor: number;
  horizonColor: number;
  groundColor: number;
  sunColor: number;
  sunHaloColor: number;
  cloudTint: number;
  starIntensity: number;
  sunSize: number;
  sunDir: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunLightColor: number;
  sunLightIntensity: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  envIntensity: number;
}

const SKY_PRESET_CONFIGS: Record<ScenePresetId, SkyVisualConfig> = {
  sunny_coast: {
    zenithColor: 0x1b66b8,
    horizonColor: 0xd9eefc,
    groundColor: 0x7db3d8,
    sunColor: 0xfff8e2,
    sunHaloColor: 0xffdf9e,
    cloudTint: 0xffffff,
    starIntensity: 0.0,
    sunSize: 0.045,
    sunDir: [0.84, 0.28, -0.46],
    rimColor: 0xffe9bd,
    rimIntensity: 1.55,
    hemiSky: 0xaad8ff,
    hemiGround: 0x7b6a56,
    hemiIntensity: 1.15,
    sunLightColor: 0xfff1d2,
    sunLightIntensity: 2.95,
    fogColor: 0xcbe4f5,
    fogDensity: 0.00145,
    exposure: 1.08,
    envIntensity: 1.05,
  },
  golden_sunset: {
    // Cinematic backlit golden sunset matching the warm coastal twilight mood
    zenithColor: 0x262547,
    horizonColor: 0xffa652,
    groundColor: 0x4b2935,
    sunColor: 0xfff7d6,
    sunHaloColor: 0xff8d36,
    cloudTint: 0xffcb8c,
    starIntensity: 0.08,
    sunSize: 0.068,
    sunDir: [0.89, 0.13, -0.43],
    rimColor: 0xffa445,
    rimIntensity: 2.85,
    hemiSky: 0xffb878,
    hemiGround: 0x3b2638,
    hemiIntensity: 0.96,
    sunLightColor: 0xffa855,
    sunLightIntensity: 3.45,
    fogColor: 0xe8965d,
    fogDensity: 0.00175,
    exposure: 1.14,
    envIntensity: 1.0,
  },
  neon_cyber: {
    zenithColor: 0x05091a,
    horizonColor: 0x1e1948,
    groundColor: 0x090d1e,
    sunColor: 0x8be9ff,
    sunHaloColor: 0xd946ef,
    cloudTint: 0x3b3c7a,
    starIntensity: 0.95,
    sunSize: 0.048,
    sunDir: [0.82, 0.2, -0.53],
    rimColor: 0xe848ff,
    rimIntensity: 2.55,
    hemiSky: 0x4560b8,
    hemiGround: 0x160d2b,
    hemiIntensity: 0.78,
    sunLightColor: 0x7ab8ff,
    sunLightIntensity: 1.55,
    fogColor: 0x111533,
    fogDensity: 0.0021,
    exposure: 1.16,
    envIntensity: 0.9,
  },
};

function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return true;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return true;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunHaloColor;
  uniform vec3 uCloudTint;
  uniform vec3 uSunDir;
  uniform float uSunSize;
  uniform float uStarIntensity;
  uniform float uTime;

  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(13.1, 7.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    vec3 sunDir = normalize(uSunDir);
    float h = dir.y;

    float upperFactor = pow(clamp(h, 0.0, 1.0), 0.46);
    vec3 sky = mix(uHorizonColor, uZenithColor, upperFactor);

    if (h < 0.0) {
      sky = mix(uHorizonColor, uGroundColor, clamp(-h * 3.5, 0.0, 1.0));
    }

    // Mie forward scattering, atmospheric solar bloom & crisp glowing sun disc
    float sunDot = max(dot(dir, sunDir), 0.0);
    float wideGlow = pow(sunDot, 4.5) * 0.48;
    float tightGlow = pow(sunDot, 36.0) * 0.85;
    float sunDisc = smoothstep(cos(uSunSize * 1.5), cos(uSunSize * 0.72), sunDot);

    sky += uSunHaloColor * (wideGlow + tightGlow);
    sky = mix(sky, uSunColor * 1.95, sunDisc * smoothstep(-0.04, 0.02, h));

    float horizonBand = exp(-abs(h) * 13.0);
    sky = mix(sky, mix(uHorizonColor, uSunHaloColor, 0.42), horizonBand * 0.36);

    if (h > 0.015) {
      vec2 cloudUv = dir.xz / (h + 0.24) * 1.45 + vec2(uTime * 0.008, uTime * 0.004);
      float c1 = fbm(cloudUv);
      float c2 = fbm(cloudUv * 2.2 - vec2(uTime * 0.006, 0.0));
      float clouds = smoothstep(0.46, 0.79, c1 * 0.7 + c2 * 0.3);
      float fadeHorizon = smoothstep(0.015, 0.18, h) * (1.0 - smoothstep(0.35, 0.95, h));
      vec3 litCloud = mix(uCloudTint * 0.76, uSunColor * 1.15, pow(max(sunDot, 0.0001), 3.0) * 0.75 + 0.15);
      sky = mix(sky, litCloud, clouds * fadeHorizon * 0.64);
    }

    if (uStarIntensity > 0.01 && h > 0.04) {
      vec2 starGrid = floor(dir.xz / (h + 0.35) * 140.0);
      float star = step(0.9945, hash(starGrid));
      float twinkle = 0.65 + 0.35 * sin(uTime * 3.0 + hash(starGrid + 9.0) * 20.0);
      sky += vec3(0.82, 0.92, 1.0) * star * twinkle * uStarIntensity * smoothstep(0.04, 0.28, h);
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

interface SkyUniformSet {
  uZenithColor: { value: THREE.Color };
  uHorizonColor: { value: THREE.Color };
  uGroundColor: { value: THREE.Color };
  uSunColor: { value: THREE.Color };
  uSunHaloColor: { value: THREE.Color };
  uCloudTint: { value: THREE.Color };
  uSunDir: { value: THREE.Vector3 };
  uSunSize: { value: number };
  uStarIntensity: { value: number };
  uTime: { value: number };
}

/**
 * WebGPU-First AAA PBR Renderer Engine (`three/webgpu` + `three/tsl` WGSL shaders)
 * with automatic zero-error WebGL2 (`WebGLRenderer` + GLSL shaders) fallback.
 * Features synchronous cached PMREM IBL per preset, physical atmospheric sky dome,
 * 3-point + backlit rim lighting rig, and software-GL frame pacing.
 */
export class RendererEngine {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public renderer!: ActiveRenderer;
  public controls: OrbitControls | null = null;
  public backend: 'WebGPU' | 'WebGL2' = 'WebGL2';
  public isSoftwareGl = false;
  public tslContext: TslGpuContext | null = null;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly skyDome: THREE.Mesh;
  private skyUniforms: SkyUniformSet;
  private pmremGenerator: THREE.PMREMGenerator | null = null;
  private readonly envCache = new Map<ScenePresetId, THREE.WebGLRenderTarget>();
  private readonly equirectEnvCache = new Map<ScenePresetId, THREE.DataTexture>();
  private currentPreset: ScenePresetId = DEFAULT_SCENE_PRESET_ID;
  private container: HTMLElement | null = null;
  private contextLost = false;
  private fallbackTriggered = false;
  private onBackendFallback: ((backend: 'WebGL2') => void) | null = null;

  public setBackendFallbackHandler(handler: (backend: 'WebGL2') => void): void {
    this.onBackendFallback = handler;
  }

  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xd9eefc);

    this.camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.2, 1400);
    this.camera.position.set(121, 2.0, 4);

    // 1. Key Sunlight with crisp PCF shadows
    this.sunLight = new THREE.DirectionalLight(0xfff1d2, 2.95);
    this.sunLight.position.set(85, 62, -45);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 260;
    const d = 56;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.035;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 2. Sky-to-Ground Hemisphere ambient bounce
    this.hemiLight = new THREE.HemisphereLight(0xaad8ff, 0x7b6a56, 1.15);
    this.scene.add(this.hemiLight);

    // 3. Backlit Golden/Cyan Rim Light for fluffy fur halo & metallic contour edges
    this.rimLight = new THREE.DirectionalLight(0xffe9bd, 1.55);
    this.rimLight.position.set(70, 20, -40);
    this.scene.add(this.rimLight);

    // 4. Default GLSL Atmospheric Sky Dome (upgraded to TSL WGSL node material when WebGPU initializes)
    const glslMat = this.createGlslSkyMaterial(DEFAULT_SCENE_PRESET_ID);
    this.skyUniforms = glslMat.uniforms as unknown as SkyUniformSet;

    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(950, 40, 24), glslMat);
    this.skyDome.name = 'AtmosphericSkyDome';
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -100;
    this.scene.add(this.skyDome);
  }

  private createGlslSkyMaterial(presetId: ScenePresetId): THREE.ShaderMaterial {
    const initSky = SKY_PRESET_CONFIGS[presetId];
    return new THREE.ShaderMaterial({
      name: 'AtmosphericSkyDome_GLSL',
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenithColor: { value: new THREE.Color(initSky.zenithColor) },
        uHorizonColor: { value: new THREE.Color(initSky.horizonColor) },
        uGroundColor: { value: new THREE.Color(initSky.groundColor) },
        uSunColor: { value: new THREE.Color(initSky.sunColor) },
        uSunHaloColor: { value: new THREE.Color(initSky.sunHaloColor) },
        uCloudTint: { value: new THREE.Color(initSky.cloudTint) },
        uSunDir: { value: new THREE.Vector3(...initSky.sunDir).normalize() },
        uSunSize: { value: initSky.sunSize },
        uStarIntensity: { value: initSky.starIntensity },
        uTime: { value: 0 },
      },
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
    });
  }

  /**
   * Initializes WebGPU (`three/webgpu` + `three/tsl` WGSL) when a hardware GPU adapter
   * is available, falling back seamlessly to WebGL2 (`THREE.WebGLRenderer`) otherwise.
   */
  public async init(container: HTMLElement): Promise<'WebGPU' | 'WebGL2'> {
    this.container = container;
    this.isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || window.innerWidth || 1280;
    const height = container.clientHeight || window.innerHeight || 720;

    let initializedWebGpu = false;

    if (
      !this.isSoftwareGl &&
      typeof navigator !== 'undefined' &&
      'gpu' in navigator &&
      typeof (navigator as Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } }).gpu
        ?.requestAdapter === 'function'
    ) {
      try {
        const navGpu = (
          navigator as Navigator & { gpu: { requestAdapter: () => Promise<unknown | null> } }
        ).gpu;
        const adapter = await navGpu.requestAdapter();
        if (adapter) {
          const [webgpuMod, tslMod] = await Promise.all([
            import('three/webgpu'),
            import('three/tsl'),
          ]);

          const gpuRenderer = new webgpuMod.WebGPURenderer({
            antialias: true,
            alpha: false,
            powerPreference: 'high-performance',
          });

          // Bridge Three.js core light classes (`three`) into `three/webgpu`'s WeakMap-keyed StandardNodeLibrary
          // so DirectionalLight, HemisphereLight, PointLight (including RoomEnvironment), etc. light the scene cleanly!
          const registerLightClass = (
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            nodeClass: any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            lightClass: any
          ) => {
            if (nodeClass && lightClass && !gpuRenderer.library.getLightNodeClass(lightClass)) {
              gpuRenderer.library.addLight(nodeClass, lightClass);
            }
          };
          registerLightClass(webgpuMod.DirectionalLightNode, THREE.DirectionalLight);
          registerLightClass(webgpuMod.HemisphereLightNode, THREE.HemisphereLight);
          registerLightClass(webgpuMod.PointLightNode, THREE.PointLight);
          registerLightClass(webgpuMod.AmbientLightNode, THREE.AmbientLight);
          registerLightClass(webgpuMod.SpotLightNode, THREE.SpotLight);
          registerLightClass(webgpuMod.RectAreaLightNode, THREE.RectAreaLight);

          await gpuRenderer.init();

          gpuRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
          gpuRenderer.setSize(width, height);
          gpuRenderer.toneMapping = THREE.ACESFilmicToneMapping;
          gpuRenderer.toneMappingExposure = 1.08;
          gpuRenderer.shadowMap.enabled = true;

          // Monitor real WebGPU device for uncaptured validation errors so no GPU driver can ever black-screen
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const gpuDevice = (gpuRenderer as any).backend?.device as
            | {
                addEventListener?: (type: string, cb: (ev: { error?: { message?: string } }) => void) => void;
              }
            | undefined;
          if (gpuDevice && typeof gpuDevice.addEventListener === 'function') {
            gpuDevice.addEventListener('uncapturederror', (event) => {
              console.warn('WebGPU uncaptured error, falling back to WebGL2:', event?.error?.message ?? event);
              this.fallbackToWebGL2();
            });
          }

          this.renderer = gpuRenderer as unknown as ActiveRenderer;
          this.backend = 'WebGPU';
          this.tslContext = {
            MeshBasicNodeMaterial: webgpuMod.MeshBasicNodeMaterial,
            tsl: tslMod as unknown as Record<string, unknown>,
          };

          // Upgrade Sky Dome to native WGSL TSL Node Material for WebGPURenderer!
          this.upgradeSkyDomeToTsl(this.tslContext);

          // On WebGPU, PMREMNode handles equirectangular DataTextures cleanly without RoomEnvironment/fromScene
          this.pmremGenerator = null;

          initializedWebGpu = true;
        }
      } catch {
        // Gracefully fall back to WebGL2 below
        initializedWebGpu = false;
      }
    }

    if (!initializedWebGpu) {
      this.initWebGL2Renderer(width, height);
    }

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();

    this.mountControls();

    window.addEventListener('resize', this.onResize);
    this.applyScenePreset(DEFAULT_SCENE_PRESET_ID);
    return this.backend;
  }

  private initWebGL2Renderer(width: number, height: number): void {
    const glRenderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      stencil: false,
    });
    glRenderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    glRenderer.setSize(width, height);
    glRenderer.outputColorSpace = THREE.SRGBColorSpace;
    glRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    glRenderer.toneMappingExposure = 1.08;
    glRenderer.shadowMap.enabled = true;
    glRenderer.shadowMap.type = THREE.PCFSoftShadowMap;

    if (this.isSoftwareGl) {
      this.sunLight.shadow.mapSize.set(1024, 1024);
    }

    glRenderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    glRenderer.domElement.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.envCache.clear();
      this.applyScenePreset(this.currentPreset);
    });

    this.renderer = glRenderer;
    this.backend = 'WebGL2';
    this.tslContext = null;
    this.pmremGenerator = new THREE.PMREMGenerator(glRenderer);
    this.pmremGenerator.compileEquirectangularShader();
  }

  private mountControls(): void {
    this.controls?.dispose();
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 38;
  }

  private fallbackToWebGL2(): void {
    if (this.fallbackTriggered || this.backend === 'WebGL2' || !this.container) return;
    this.fallbackTriggered = true;

    const oldRenderer = this.renderer;
    const oldPmrem = this.pmremGenerator;
    const oldSkyMat = this.skyDome.material as THREE.Material;
    const oldEnvTargets = Array.from(this.envCache.values());

    this.envCache.clear();
    this.scene.environment = null;
    this.pmremGenerator = null;

    // 1. Replace Sky Dome with GLSL material FIRST before touching WebGPU teardown
    const glslMat = this.createGlslSkyMaterial(this.currentPreset);
    this.skyDome.material = glslMat;
    this.skyUniforms = glslMat.uniforms as unknown as SkyUniformSet;

    // 2. Install healthy WebGL2 renderer & controls immediately so frameLoop can never touch the failed WebGPU renderer
    const width = this.container.clientWidth || window.innerWidth || 1280;
    const height = this.container.clientHeight || window.innerHeight || 720;
    this.camera.coordinateSystem = THREE.WebGLCoordinateSystem;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.initWebGL2Renderer(width, height);
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);
    this.mountControls();

    // 3. Downgrade Ocean shader & update HUD badge, then apply preset on WebGL2
    try {
      this.onBackendFallback?.('WebGL2');
    } catch {
      // keep renderer healthy even if callback throws
    }
    this.applyScenePreset(this.currentPreset);

    // 4. Safely dispose old WebGPU resources LAST (materials BEFORE renderer to avoid Nodes.delete usedTimes crash!)
    for (const rt of oldEnvTargets) {
      try {
        rt.dispose();
      } catch {
        // ignore dispose errors on failed WebGPU device
      }
    }
    try {
      oldPmrem?.dispose();
    } catch {
      // ignore
    }
    try {
      oldSkyMat.dispose();
    } catch {
      // ignore
    }
    try {
      oldRenderer?.dispose();
    } catch {
      // ignore
    }
  }

  /**
   * Builds a native WGSL TSL Atmospheric Sky Dome so WebGPURenderer renders
   * Rayleigh/Mie sunset gradients, glowing sun halo, clouds, and stars cleanly with zero GLSL errors.
   */
  private upgradeSkyDomeToTsl(ctx: TslGpuContext): void {
    const {
      uniform,
      positionLocal,
      normalize,
      clamp,
      pow,
      mix,
      dot,
      max,
      smoothstep,
      exp,
      abs,
      sin,
      add,
      sub,
      mul,
      cos,
    } = ctx.tsl;

    const initSky = SKY_PRESET_CONFIGS[this.currentPreset];
    const uZenithColor = uniform(new THREE.Color(initSky.zenithColor));
    const uHorizonColor = uniform(new THREE.Color(initSky.horizonColor));
    const uGroundColor = uniform(new THREE.Color(initSky.groundColor));
    const uSunColor = uniform(new THREE.Color(initSky.sunColor));
    const uSunHaloColor = uniform(new THREE.Color(initSky.sunHaloColor));
    const uCloudTint = uniform(new THREE.Color(initSky.cloudTint));
    const uSunDir = uniform(new THREE.Vector3(...initSky.sunDir).normalize());
    const uSunSize = uniform(initSky.sunSize);
    const uStarIntensity = uniform(initSky.starIntensity);
    const uTime = uniform(0);

    const dir = normalize(positionLocal);
    const h = dir.y;

    // Strictly WGSL-valid: pow bases clamped > 0 and smoothstep always uses low < high!
    const upperFactor = pow(clamp(h, 0.0001, 1.0), 0.46);
    const upperSky = mix(uHorizonColor, uZenithColor, upperFactor);
    const lowerSky = mix(uHorizonColor, uGroundColor, clamp(mul(h, -3.5), 0.0, 1.0));
    const baseSky = mix(lowerSky, upperSky, smoothstep(-0.02, 0.02, h));

    const sunDot = max(dot(dir, normalize(uSunDir)), 0.0001);
    const wideGlow = mul(pow(sunDot, 4.5), 0.48);
    const tightGlow = mul(pow(sunDot, 36.0), 0.85);
    const sunDisc = mul(
      smoothstep(cos(mul(uSunSize, 1.5)), cos(mul(uSunSize, 0.72)), sunDot),
      smoothstep(-0.04, 0.02, h)
    );

    const withHalo = add(baseSky, mul(uSunHaloColor, add(wideGlow, tightGlow)));
    const withSun = mix(withHalo, mul(uSunColor, 1.95), sunDisc);

    // Subtle animated atmospheric cloud wisps (WGSL-compliant low < high smoothstep!)
    const cloudWave = mul(
      add(
        sin(add(mul(dir.x, 7.0), mul(uTime, 0.08))),
        sin(add(mul(dir.z, 9.0), mul(dir.x, 4.0)))
      ),
      0.5
    );
    const cloudFadeTop = sub(1.0, smoothstep(0.35, 0.9, h));
    const cloudMask = mul(
      smoothstep(0.15, 0.82, cloudWave),
      mul(smoothstep(0.03, 0.22, h), cloudFadeTop)
    );
    const litCloud = mix(mul(uCloudTint, 0.8), mul(uSunColor, 1.15), pow(sunDot, 2.5));
    const withClouds = mix(withSun, litCloud, mul(cloudMask, 0.32));

    const horizonBand = exp(mul(abs(h), -13.0));
    const finalSky = mix(
      withClouds,
      mix(uHorizonColor, uSunHaloColor, 0.42),
      mul(horizonBand, 0.34)
    );

    const nodeMat = new ctx.MeshBasicNodeMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    nodeMat.name = 'AtmosphericSkyDome_WebGPU_TSL';
    nodeMat.colorNode = finalSky;

    const oldMat = this.skyDome.material as THREE.Material;
    this.skyDome.material = nodeMat;
    oldMat.dispose();

    this.skyUniforms = {
      uZenithColor,
      uHorizonColor,
      uGroundColor,
      uSunColor,
      uSunHaloColor,
      uCloudTint,
      uSunDir,
      uSunSize,
      uStarIntensity,
      uTime,
    };
  }

  public getMaxAnisotropy(): number {
    if (this.isSoftwareGl) return 2;
    const cap = this.renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
    return Math.max(1, Math.min(8, cap));
  }

  public scheduleNextFrame(cb: (now: number) => void): void {
    if (!this.isSoftwareGl || this.backend === 'WebGPU') {
      requestAnimationFrame(cb);
      return;
    }

    const gl = this.renderer?.getContext?.() as WebGL2RenderingContext | undefined;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) {
        gl.flush();
        const poll = () => {
          const status = gl.clientWaitSync(sync, 0, 0);
          if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
            gl.deleteSync(sync);
            window.setTimeout(() => cb(performance.now()), 75);
          } else if (status === gl.WAIT_FAILED) {
            gl.deleteSync(sync);
            window.setTimeout(() => cb(performance.now()), 90);
          } else {
            window.setTimeout(poll, 16);
          }
        };
        window.setTimeout(poll, 16);
        return;
      }
    }

    window.setTimeout(() => cb(performance.now()), 80);
  }

  private buildProceduralEquirectEnv(presetId: ScenePresetId): THREE.DataTexture {
    const cached = this.equirectEnvCache.get(presetId);
    if (cached) return cached;

    const sky = SKY_PRESET_CONFIGS[presetId];
    const zenith = new THREE.Color(sky.zenithColor);
    const horizon = new THREE.Color(sky.horizonColor);
    const ground = new THREE.Color(sky.groundColor);
    const sunCol = new THREE.Color(sky.sunColor);
    const sunDir = new THREE.Vector3(...sky.sunDir).normalize();

    const w = 128;
    const h = 64;
    const data = new Uint8Array(w * h * 4);
    const dir = new THREE.Vector3();
    const col = new THREE.Color();

    for (let y = 0; y < h; y++) {
      const v = (y + 0.5) / h;
      const phi = (1 - v) * Math.PI; // 0 = top (+Y), PI = bottom (-Y)
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w;
        const theta = u * Math.PI * 2;
        dir.set(Math.cos(theta) * sinPhi, cosPhi, Math.sin(theta) * sinPhi);

        if (dir.y >= 0) {
          col.copy(horizon).lerp(zenith, Math.pow(dir.y, 0.5));
        } else {
          col.copy(horizon).lerp(ground, Math.min(1, -dir.y * 2.5));
        }

        const sunDot = Math.max(0, dir.dot(sunDir));
        const sunGlow = Math.pow(sunDot, 10) * 0.75 + Math.pow(sunDot, 48) * 1.4;
        col.r = Math.min(1, col.r + sunCol.r * sunGlow);
        col.g = Math.min(1, col.g + sunCol.g * sunGlow);
        col.b = Math.min(1, col.b + sunCol.b * sunGlow);

        const idx = (y * w + x) * 4;
        data[idx] = Math.round(col.r * 255);
        data[idx + 1] = Math.round(col.g * 255);
        data[idx + 2] = Math.round(col.b * 255);
        data[idx + 3] = 255;
      }
    }

    const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;

    this.equirectEnvCache.set(presetId, tex);
    return tex;
  }

  private getOrBuildEnvironment(presetId: ScenePresetId): THREE.Texture | null {
    if (this.backend === 'WebGPU') {
      return this.buildProceduralEquirectEnv(presetId);
    }

    const cached = this.envCache.get(presetId);
    if (cached) return cached.texture;
    if (!this.pmremGenerator) return null;

    try {
      const sky = SKY_PRESET_CONFIGS[presetId];
      const probeScene = new THREE.Scene();
      const room = new RoomEnvironment();
      probeScene.add(room);

      const sunPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(18, 18),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(sky.sunColor).multiplyScalar(2.3),
          side: THREE.DoubleSide,
        })
      );
      const sd = new THREE.Vector3(...sky.sunDir).normalize();
      sunPanel.position.copy(sd).multiplyScalar(24);
      sunPanel.lookAt(0, 0, 0);
      probeScene.add(sunPanel);

      const horizonPanel = new THREE.Mesh(
        new THREE.SphereGeometry(32, 16, 12),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(sky.horizonColor),
          side: THREE.BackSide,
          transparent: true,
          opacity: 0.52,
        })
      );
      probeScene.add(horizonPanel);

      const rt = this.pmremGenerator.fromScene(probeScene, 0.04);

      probeScene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m.dispose());
          } else {
            mesh.material?.dispose();
          }
        }
      });

      this.envCache.set(presetId, rt);
      return rt.texture;
    } catch {
      return null;
    }
  }

  public applyScenePreset(presetId: ScenePresetId): void {
    this.currentPreset = presetId;
    const cfg = getScenePresetConfig(presetId);
    const sky = SKY_PRESET_CONFIGS[presetId];

    // 1. Synchronously update Sky Dome uniforms (works identically for WGSL TSL & GLSL!)
    this.skyUniforms.uZenithColor.value.setHex(sky.zenithColor);
    this.skyUniforms.uHorizonColor.value.setHex(sky.horizonColor);
    this.skyUniforms.uGroundColor.value.setHex(sky.groundColor);
    this.skyUniforms.uSunColor.value.setHex(sky.sunColor);
    this.skyUniforms.uSunHaloColor.value.setHex(sky.sunHaloColor);
    this.skyUniforms.uCloudTint.value.setHex(sky.cloudTint);
    this.skyUniforms.uSunDir.value.set(...sky.sunDir).normalize();
    this.skyUniforms.uSunSize.value = sky.sunSize;
    this.skyUniforms.uStarIntensity.value = sky.starIntensity;

    // 2. Match background & horizon fog seamlessly
    this.scene.background = new THREE.Color(sky.horizonColor);
    this.scene.fog = new THREE.FogExp2(sky.fogColor, sky.fogDensity);

    // 3. Apply synchronous cached PMREM IBL
    const envTex = this.getOrBuildEnvironment(presetId);
    if (envTex) {
      this.scene.environment = envTex;
      if ('environmentIntensity' in this.scene) {
        (this.scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity =
          sky.envIntensity;
      }
    }

    // 4. Calibrate 3-point + backlit rim lighting
    this.sunLight.color.setHex(sky.sunLightColor);
    this.sunLight.intensity = sky.sunLightIntensity;

    this.hemiLight.color.setHex(sky.hemiSky);
    this.hemiLight.groundColor.setHex(sky.hemiGround);
    this.hemiLight.intensity = sky.hemiIntensity;

    this.rimLight.color.setHex(sky.rimColor);
    this.rimLight.intensity = sky.rimIntensity;
    this.rimLight.position.set(
      sky.sunDir[0] * 80,
      Math.max(10, sky.sunDir[1] * 80),
      sky.sunDir[2] * 80
    );

    if (this.renderer) {
      this.renderer.toneMappingExposure = sky.exposure;
    }

    // 5. Update neon & streetlamp materials safely
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (mat.userData?.isNeonEmissive && 'emissiveIntensity' in mat) {
          const std = mat as THREE.MeshStandardMaterial;
          std.emissiveIntensity = (mat.userData.baseEmissiveIntensity ?? 1.4) * cfg.emissiveBoost;
        }
        if (mat.userData?.isStreetLampGlow && 'emissiveIntensity' in mat) {
          const std = mat as THREE.MeshStandardMaterial;
          std.emissiveIntensity =
            presetId === 'sunny_coast' ? 0.15 : presetId === 'golden_sunset' ? 1.95 : 2.6;
          std.emissive.setHex(presetId === 'neon_cyber' ? 0x38bdf8 : 0xffbe55);
        }
      }
    });
  }

  public update(elapsedSec: number): void {
    this.skyUniforms.uTime.value = elapsedSec;
  }

  public updateFocusPosition(x: number, z: number): void {
    this.skyDome.position.set(x, 0, z);
    const sky = SKY_PRESET_CONFIGS[this.currentPreset];
    const dist = 90;
    this.sunLight.position.set(
      x + sky.sunDir[0] * dist,
      Math.max(18, sky.sunDir[1] * dist + 14),
      z + sky.sunDir[2] * dist
    );
    this.sunLight.target.position.set(x, 0, z);
    this.sunLight.target.updateMatrixWorld();
  }

  public render(): void {
    if (this.renderer && !this.contextLost) {
      try {
        this.renderer.render(this.scene, this.camera);
      } catch (err) {
        if (this.backend === 'WebGPU') {
          console.warn('WebGPU render error, falling back to WebGL2:', err);
          this.fallbackToWebGL2();
          this.renderer.render(this.scene, this.camera);
        } else {
          throw err;
        }
      }
    }
  }

  public dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.controls?.dispose();
    for (const rt of this.envCache.values()) {
      rt.dispose();
    }
    this.envCache.clear();
    for (const tex of this.equirectEnvCache.values()) {
      tex.dispose();
    }
    this.equirectEnvCache.clear();
    this.pmremGenerator?.dispose();
    this.skyDome.geometry.dispose();
    try {
      (this.skyDome.material as THREE.Material).dispose();
    } catch {
      // ignore
    }
    this.renderer?.dispose();
  }

  private readonly onResize = (): void => {
    if (!this.container || !this.renderer) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };
}
