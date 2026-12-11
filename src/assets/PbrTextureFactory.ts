import * as THREE from 'three';
import type { PbrChannel, PbrChannelMap, PbrMaterialPreset } from '../types';

/** Deterministic pseudo-random hash for procedural PBR synthesis */
function hash2D(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2D(xi, yi, seed);
  const b = hash2D(xi + 1, yi, seed);
  const c = hash2D(xi, yi + 1, seed);
  const d = hash2D(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number, seed: number, octaves = 3): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise(x * freq, y * freq, seed + i * 19);
    freq *= 2;
    amp *= 0.5;
  }
  return value;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function makeTexture(
  data: Uint8Array<ArrayBuffer>,
  size: number,
  isColor: boolean,
  repeatX = 2,
  repeatY = 2
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural 6-channel PBR Texture Factory + external texture loader:
 * Generates Albedo, Sobel Tangent-Space Normal, Roughness, Metalness, AO, and Emissive maps,
 * calibrated for both WebGPURenderer and WebGL2 without dark metallic/aoMap artifacts.
 */
export class PbrTextureFactory {
  private readonly cache = new Map<string, PbrChannelMap>();
  private readonly externalCache = new Map<string, THREE.Texture>();
  private readonly loader = new THREE.TextureLoader();
  private readonly defaultSize: number;

  constructor(defaultSize = 128) {
    this.defaultSize = defaultSize;
  }

  /**
   * Loads an external high-resolution texture (e.g. from public/textures/*.jpg) in browser
   * environments, returning null safely in headless Node/jsdom tests.
   */
  public loadExternalTexture(
    url: string,
    options: {
      repeatX?: number;
      repeatY?: number;
      isColor?: boolean;
      equirectangular?: boolean;
      anisotropy?: number;
    } = {}
  ): THREE.Texture | null {
    if (typeof window === 'undefined' || typeof Image === 'undefined') {
      return null;
    }
    // Skip network/image loading under jsdom test runner
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      return null;
    }

    const cacheKey = `${url}:${options.repeatX ?? 1}:${options.repeatY ?? 1}:${options.equirectangular ? 'eq' : 'uv'}`;
    const existing = this.externalCache.get(cacheKey);
    if (existing) return existing;

    const tex = this.loader.load(url);
    tex.colorSpace = options.isColor === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    if (options.equirectangular) {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
    } else {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
    }
    if (options.anisotropy) {
      tex.anisotropy = options.anisotropy;
    }
    tex.needsUpdate = true;
    this.externalCache.set(cacheKey, tex);
    return tex;
  }

  public getBundle(
    preset: PbrMaterialPreset,
    baseColorHex?: number,
    size = this.defaultSize
  ): PbrChannelMap {
    const cacheKey = `${preset}:${baseColorHex ?? 'default'}:${size}`;
    const existing = this.cache.get(cacheKey);
    if (existing) {
      return existing;
    }

    const total = size * size;
    const heightField = new Float32Array(total);
    const albedoData = new Uint8Array(total * 4);
    const normalData = new Uint8Array(total * 4);
    const roughnessData = new Uint8Array(total * 4);
    const metalnessData = new Uint8Array(total * 4);
    const aoData = new Uint8Array(total * 4);
    const emissiveData = new Uint8Array(total * 4);

    const baseColor = new THREE.Color(baseColorHex ?? this.defaultBaseHex(preset));
    const baseR = baseColor.r * 255;
    const baseG = baseColor.g * 255;
    const baseB = baseColor.b * 255;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        const p = idx * 4;
        const u = x / size;
        const v = y / size;

        let h = 0.5;
        let r = baseR;
        let g = baseG;
        let b = baseB;
        let rough = 0.65;
        let metal = 0.0;
        let ao = 0.94;
        let emR = 0;
        let emG = 0;
        let emB = 0;

        switch (preset) {
          case 'fur_capybara':
          case 'fur_koala':
          case 'fur_bear': {
            const strand = fbm(u * 36, v * 9, preset === 'fur_bear' ? 7 : 3, 3);
            const fine = hash2D(x, Math.floor(y / 2), 11);
            h = strand * 0.72 + fine * 0.28;
            const shade = 0.82 + h * 0.36;
            r = baseR * shade;
            g = baseG * shade;
            b = baseB * shade;
            rough = preset === 'fur_koala' ? 0.9 : 0.82;
            metal = 0.0;
            ao = 0.76 + h * 0.24;
            break;
          }
          case 'feathers_pelican': {
            const tileX = (u * 12) % 1;
            const tileY = (v * 8 + Math.floor(u * 12) * 0.5) % 1;
            const dx = tileX - 0.5;
            const dy = tileY - 0.5;
            const feather = Math.max(0, 1 - (dx * dx * 3.2 + dy * dy * 1.4));
            const barb = Math.sin((u * 120 + v * 15) * Math.PI) * 0.08;
            h = feather * 0.85 + barb + 0.1;
            const tint = 0.88 + feather * 0.16;
            r = baseR * tint;
            g = baseG * tint;
            b = baseB * tint;
            rough = 0.68 - feather * 0.12;
            metal = 0.0;
            ao = 0.8 + feather * 0.2;
            break;
          }
          case 'brocade_kasaya': {
            const weave = (Math.sin(u * Math.PI * 32) * Math.cos(v * Math.PI * 32) + 1) * 0.5;
            const goldBand =
              Math.abs(((u * 4) % 1) - 0.5) < 0.09 || Math.abs(((v * 4) % 1) - 0.5) < 0.09;
            h = weave * 0.6 + (goldBand ? 0.35 : 0.0);
            if (goldBand) {
              r = 236;
              g = 186;
              b = 64;
              rough = 0.32;
              metal = 0.55;
            } else {
              r = baseR * (0.88 + weave * 0.24);
              g = baseG * (0.88 + weave * 0.24);
              b = baseB * (0.88 + weave * 0.24);
              rough = 0.65;
              metal = 0.05;
            }
            ao = 0.82 + weave * 0.18;
            break;
          }
          case 'denim_overalls': {
            const twill = ((x + y) % 4) / 4;
            const warp = fbm(u * 28, v * 28, 21, 2);
            h = twill * 0.5 + warp * 0.5;
            const shade = 0.84 + h * 0.3;
            r = baseR * shade;
            g = baseG * shade;
            b = baseB * shade;
            rough = 0.84;
            metal = 0.0;
            ao = 0.8 + h * 0.2;
            break;
          }
          case 'car_paint': {
            const flake = hash2D(x, y, 42);
            h = 0.5 + (flake - 0.5) * 0.04;
            const sparkle = flake > 0.94 ? 20 : 0;
            r = baseR + sparkle;
            g = baseG + sparkle;
            b = baseB + sparkle;
            rough = 0.2 + flake * 0.06;
            metal = 0.32;
            ao = 0.98;
            break;
          }
          case 'brushed_metal': {
            const streak = fbm(u * 4, v * 64, 55, 2);
            h = streak;
            const lum = 0.86 + streak * 0.24;
            r = baseR * lum;
            g = baseG * lum;
            b = baseB * lum;
            rough = 0.26 + (1 - streak) * 0.16;
            metal = 0.78;
            ao = 0.9 + streak * 0.1;
            break;
          }
          case 'carbon_fiber': {
            const cellX = Math.floor(u * 24);
            const cellY = Math.floor(v * 24);
            const diag = (cellX + cellY) % 2 === 0;
            const sub = diag ? (u * 24) % 1 : (v * 24) % 1;
            const weave = Math.sin(sub * Math.PI);
            h = 0.25 + weave * 0.65;
            const tone = 42 + weave * 46;
            r = tone;
            g = tone + 3;
            b = tone + 8;
            rough = 0.32 + (1 - weave) * 0.16;
            metal = 0.22;
            ao = 0.75 + weave * 0.25;
            break;
          }
          case 'rubber_tire': {
            const tread = Math.sin(v * Math.PI * 18 + Math.abs(u - 0.5) * 14) > 0 ? 1 : 0;
            const grain = hash2D(x, y, 81) * 0.15;
            h = tread * 0.7 + grain;
            const tone = 38 + h * 24;
            r = tone;
            g = tone;
            b = tone + 3;
            rough = 0.86;
            metal = 0.0;
            ao = 0.68 + tread * 0.32;
            break;
          }
          case 'asphalt_road': {
            const gravel = fbm(u * 32, v * 32, 99, 3);
            const speckle = hash2D(x, y, 101);
            h = gravel * 0.65 + speckle * 0.35;
            const tone = 72 + h * 40;
            r = tone;
            g = tone + 2;
            b = tone + 5;
            rough = 0.84 + (1 - h) * 0.12;
            metal = 0.0;
            ao = 0.82 + gravel * 0.18;
            break;
          }
          case 'neon_panel': {
            const grid =
              Math.abs(((u * 8) % 1) - 0.5) > 0.44 || Math.abs(((v * 8) % 1) - 0.5) > 0.44;
            h = grid ? 0.9 : 0.3;
            r = grid ? baseR : 38;
            g = grid ? baseG : 44;
            b = grid ? baseB : 66;
            rough = grid ? 0.2 : 0.42;
            metal = grid ? 0.1 : 0.45;
            ao = grid ? 1.0 : 0.84;
            if (grid) {
              emR = baseR;
              emG = baseG;
              emB = baseB;
            }
            break;
          }
        }

        heightField[idx] = h;
        albedoData[p] = clampByte(r);
        albedoData[p + 1] = clampByte(g);
        albedoData[p + 2] = clampByte(b);
        albedoData[p + 3] = 255;

        const roughByte = clampByte(rough * 255);
        roughnessData[p] = roughByte;
        roughnessData[p + 1] = roughByte;
        roughnessData[p + 2] = roughByte;
        roughnessData[p + 3] = 255;

        const metalByte = clampByte(metal * 255);
        metalnessData[p] = metalByte;
        metalnessData[p + 1] = metalByte;
        metalnessData[p + 2] = metalByte;
        metalnessData[p + 3] = 255;

        const aoByte = clampByte(ao * 255);
        aoData[p] = aoByte;
        aoData[p + 1] = aoByte;
        aoData[p + 2] = aoByte;
        aoData[p + 3] = 255;

        emissiveData[p] = clampByte(emR);
        emissiveData[p + 1] = clampByte(emG);
        emissiveData[p + 2] = clampByte(emB);
        emissiveData[p + 3] = 255;
      }
    }

    // Sobel filter for tangent-space Normal map
    const normalStrength = preset === 'car_paint' ? 0.5 : 2.4;
    const sampleH = (sx: number, sy: number): number => {
      const wx = ((sx % size) + size) % size;
      const wy = ((sy % size) + size) % size;
      return heightField[wy * size + wx];
    };

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const tl = sampleH(x - 1, y - 1);
        const t = sampleH(x, y - 1);
        const tr = sampleH(x + 1, y - 1);
        const l = sampleH(x - 1, y);
        const r = sampleH(x + 1, y);
        const bl = sampleH(x - 1, y + 1);
        const b = sampleH(x, y + 1);
        const br = sampleH(x + 1, y + 1);

        const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * normalStrength;
        const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * normalStrength;
        const dZ = 1.0;
        const invLen = 1 / Math.sqrt(dX * dX + dY * dY + dZ * dZ);

        const p = (y * size + x) * 4;
        normalData[p] = clampByte((-dX * invLen * 0.5 + 0.5) * 255);
        normalData[p + 1] = clampByte((-dY * invLen * 0.5 + 0.5) * 255);
        normalData[p + 2] = clampByte((dZ * invLen * 0.5 + 0.5) * 255);
        normalData[p + 3] = 255;
      }
    }

    const repeat = preset === 'asphalt_road' ? 12 : 2;
    const bundle: PbrChannelMap = {
      albedo: makeTexture(albedoData, size, true, repeat, repeat),
      normal: makeTexture(normalData, size, false, repeat, repeat),
      roughness: makeTexture(roughnessData, size, false, repeat, repeat),
      metalness: makeTexture(metalnessData, size, false, repeat, repeat),
      ao: makeTexture(aoData, size, false, repeat, repeat),
      emissive: makeTexture(emissiveData, size, true, repeat, repeat),
    };

    this.cache.set(cacheKey, bundle);
    return bundle;
  }

  public createPhysicalMaterial(
    preset: PbrMaterialPreset,
    options: {
      name: string;
      colorHex?: number;
      clearcoat?: number;
      clearcoatRoughness?: number;
      emissiveIntensity?: number;
      externalAlbedoUrl?: string;
      repeatX?: number;
      repeatY?: number;
    }
  ): THREE.MeshPhysicalMaterial {
    const bundle = this.getBundle(preset, options.colorHex);
    const externalAlbedo = options.externalAlbedoUrl
      ? this.loadExternalTexture(options.externalAlbedoUrl, {
          repeatX: options.repeatX ?? 1,
          repeatY: options.repeatY ?? 1,
          isColor: true,
          anisotropy: 8,
        })
      : null;

    const isMetallic =
      preset === 'brushed_metal' ||
      preset === 'car_paint' ||
      preset === 'brocade_kasaya' ||
      preset === 'carbon_fiber';

    const mat = new THREE.MeshPhysicalMaterial({
      name: options.name,
      map: externalAlbedo ?? bundle.albedo,
      normalMap: bundle.normal,
      roughnessMap: bundle.roughness,
      metalnessMap: bundle.metalness,
      aoMap: bundle.ao,
      aoMapIntensity: 0.0, // Prevents WebGPU uv1-missing blackout while preserving 6-channel studio slot
      emissiveMap: bundle.emissive,
      emissive:
        preset === 'neon_panel'
          ? new THREE.Color(options.colorHex ?? 0x00f0ff)
          : new THREE.Color(0x000000),
      emissiveIntensity: options.emissiveIntensity ?? (preset === 'neon_panel' ? 1.8 : 0.0),
      roughness: 1.0,
      metalness: isMetallic ? (preset === 'brushed_metal' ? 0.85 : 0.35) : 0.0,
      clearcoat: options.clearcoat ?? (preset === 'car_paint' ? 0.95 : 0.0),
      clearcoatRoughness: options.clearcoatRoughness ?? 0.08,
    });
    mat.userData.defaultBundle = bundle;
    mat.userData.preset = preset;
    return mat;
  }

  public static applyChannelTexture(
    material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
    channel: PbrChannel,
    texture: THREE.Texture | null
  ): void {
    switch (channel) {
      case 'albedo':
        material.map = texture;
        break;
      case 'normal':
        material.normalMap = texture;
        break;
      case 'roughness':
        material.roughnessMap = texture;
        break;
      case 'metalness':
        material.metalnessMap = texture;
        break;
      case 'ao':
        material.aoMap = texture;
        material.aoMapIntensity = texture ? 0.65 : 0.0;
        break;
      case 'emissive':
        material.emissiveMap = texture;
        if (texture && material.emissive.getHex() === 0x000000) {
          material.emissive.setHex(0xffffff);
          material.emissiveIntensity = Math.max(material.emissiveIntensity, 1.0);
        }
        break;
    }
    material.needsUpdate = true;
  }

  public static getChannelTexture(
    material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
    channel: PbrChannel
  ): THREE.Texture | null {
    switch (channel) {
      case 'albedo':
        return material.map;
      case 'normal':
        return material.normalMap;
      case 'roughness':
        return material.roughnessMap;
      case 'metalness':
        return material.metalnessMap;
      case 'ao':
        return material.aoMap;
      case 'emissive':
        return material.emissiveMap;
    }
  }

  private defaultBaseHex(preset: PbrMaterialPreset): number {
    switch (preset) {
      case 'fur_capybara':
        return 0x9b704e;
      case 'feathers_pelican':
        return 0xf7f3eb;
      case 'fur_koala':
        return 0x9ca4ad;
      case 'fur_bear':
        return 0x262930;
      case 'brocade_kasaya':
        return 0xb81d22;
      case 'denim_overalls':
        return 0x356299;
      case 'car_paint':
        return 0xe6243d;
      case 'brushed_metal':
        return 0xd6dde6;
      case 'carbon_fiber':
        return 0x343942;
      case 'rubber_tire':
        return 0x2a2d33;
      case 'asphalt_road':
        return 0x555b66;
      case 'neon_panel':
        return 0x00e5ff;
    }
  }

  public dispose(): void {
    for (const bundle of this.cache.values()) {
      bundle.albedo.dispose();
      bundle.normal.dispose();
      bundle.roughness.dispose();
      bundle.metalness.dispose();
      bundle.ao.dispose();
      bundle.emissive.dispose();
    }
    this.cache.clear();
    for (const tex of this.externalCache.values()) {
      tex.dispose();
    }
    this.externalCache.clear();
  }
}
