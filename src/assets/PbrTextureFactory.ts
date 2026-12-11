import * as THREE from 'three';
import type { PbrChannel, PbrChannelMap, PbrMaterialPreset } from '../types';

/** Deterministic pseudo-random hash for procedural PBR synthesis */
function hash2D(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileableValueNoise(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number
): number {
  const x = u * periodX;
  const y = v * periodY;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf);
  const sy = yf * yf * (3 - 2 * yf);

  const x0 = ((xi % periodX) + periodX) % periodX;
  const x1 = (x0 + 1) % periodX;
  const y0 = ((yi % periodY) + periodY) % periodY;
  const y1 = (y0 + 1) % periodY;

  const a = hash2D(x0, y0, seed);
  const b = hash2D(x1, y0, seed);
  const c = hash2D(x0, y1, seed);
  const d = hash2D(x1, y1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function tileableFbm(
  u: number,
  v: number,
  basePeriodX: number,
  basePeriodY: number,
  seed: number,
  octaves = 4
): number {
  let value = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePeriodX;
  let py = basePeriodY;
  for (let i = 0; i < octaves; i++) {
    value += amp * tileableValueNoise(u, v, px, py, seed + i * 23);
    norm += amp;
    px *= 2;
    py *= 2;
    amp *= 0.5;
  }
  return value / norm;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function canUseCanvas2D(): boolean {
  if (typeof document === 'undefined') return false;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return false;
  return true;
}

function makeDataTexture(
  data: Uint8Array<ArrayBuffer>,
  size: number,
  isColor: boolean,
  repeatX = 2,
  repeatY = 2,
  anisotropy = 8
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function buildSobelNormalData(
  heightField: Float32Array,
  size: number,
  strength: number
): Uint8Array<ArrayBuffer> {
  const normalData = new Uint8Array(size * size * 4);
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

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dZ = 1.0;
      const invLen = 1 / Math.sqrt(dX * dX + dY * dY + dZ * dZ);

      const p = (y * size + x) * 4;
      normalData[p] = clampByte((-dX * invLen * 0.5 + 0.5) * 255);
      normalData[p + 1] = clampByte((-dY * invLen * 0.5 + 0.5) * 255);
      normalData[p + 2] = clampByte((dZ * invLen * 0.5 + 0.5) * 255);
      normalData[p + 3] = 255;
    }
  }
  return normalData;
}

/**
 * AAA Procedural 6-Channel PBR Texture Factory:
 * Generates seamless tileable Albedo, calibrated Sobel Tangent-Space Normal,
 * Roughness, Metalness, AO, and Emissive maps + high-resolution Canvas2D surface maps
 * for highway asphalt, limestone seawalls, racing curbs, palm foliage, and contact shadows.
 */
export class PbrTextureFactory {
  private readonly cache = new Map<string, PbrChannelMap>();
  private readonly externalCache = new Map<string, THREE.Texture>();
  private readonly proceduralCache = new Map<string, THREE.Texture>();
  private readonly loader = new THREE.TextureLoader();
  private readonly defaultSize: number;
  private maxAnisotropy = 8;

  constructor(defaultSize = 256) {
    this.defaultSize = defaultSize;
  }

  public setMaxAnisotropy(value: number): void {
    this.maxAnisotropy = Math.max(1, Math.min(16, value));
  }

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
    if (!canUseCanvas2D() || typeof Image === 'undefined') {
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
    tex.anisotropy = Math.min(this.maxAnisotropy, options.anisotropy ?? this.maxAnisotropy);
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
          case 'fur_capybara': {
            // Soft combed short-hair fur with warm golden-chestnut sunlit tips
            const flow = tileableFbm(u, v, 10, 4, 3, 3);
            const strand = tileableFbm(u + flow * 0.04, v, 28, 7, 13, 3);
            const micro = tileableValueNoise(u, v, 64, 16, 29);
            h = strand * 0.68 + micro * 0.32;
            const shade = 0.86 + h * 0.28;
            r = baseR * shade + h * 12;
            g = baseG * shade + h * 7;
            b = baseB * shade + h * 2;
            rough = 0.78 + (1 - h) * 0.14;
            metal = 0.0;
            ao = 0.82 + h * 0.18;
            break;
          }
          case 'fur_koala': {
            // Plush eucalyptus silver-grey downy fleece
            const tuft = tileableFbm(u, v, 14, 12, 17, 4);
            const soft = tileableValueNoise(u, v, 48, 32, 31);
            h = tuft * 0.72 + soft * 0.28;
            const shade = 0.88 + h * 0.24;
            r = baseR * shade;
            g = baseG * shade;
            b = baseB * shade + 3;
            rough = 0.88 + (1 - h) * 0.08;
            metal = 0.0;
            ao = 0.84 + h * 0.16;
            break;
          }
          case 'fur_bear': {
            // Thick lustrous charcoal-espresso fur (calibrated so folds & silhouette stay legible)
            const wave = tileableFbm(u, v, 16, 6, 41, 4);
            const guardHair = tileableValueNoise(u, v, 48, 12, 47);
            h = wave * 0.65 + guardHair * 0.35;
            const shade = 0.84 + h * 0.42;
            r = baseR * shade + h * 8;
            g = baseG * shade + h * 7;
            b = baseB * shade + h * 6;
            rough = 0.68 + (1 - h) * 0.2;
            metal = 0.0;
            ao = 0.78 + h * 0.22;
            break;
          }
          case 'feathers_pelican': {
            // Layered overlapping coastal plumage with delicate vane sheen
            const cols = 10;
            const rows = 8;
            const rowIdx = Math.floor(v * rows);
            const fx = ((u * cols + (rowIdx % 2) * 0.5) % 1) - 0.5;
            const fy = (v * rows) % 1;
            const arch = Math.max(0, 1 - (fx * fx * 3.8 + (fy - 0.35) * (fy - 0.35) * 1.9));
            const barb = Math.sin((fx * 18 + fy * 4) * Math.PI) * 0.05;
            const quill = Math.exp(-fx * fx * 180) * 0.12;
            h = arch * 0.78 + barb + quill + 0.12;
            const tint = 0.91 + arch * 0.13;
            r = baseR * tint;
            g = baseG * tint;
            b = baseB * (tint - 0.01);
            rough = 0.62 - arch * 0.14;
            metal = 0.0;
            ao = 0.84 + arch * 0.16;
            break;
          }
          case 'brocade_kasaya': {
            // Ornate vermilion silk brocade with woven metallic gold fretwork & lotus medallions
            const silkWeave = (Math.sin(u * Math.PI * 64) * Math.cos(v * Math.PI * 64) + 1) * 0.5;
            const fu = Math.abs(((u * 4) % 1) - 0.5);
            const fv = Math.abs(((v * 4) % 1) - 0.5);
            const borderGold = fu > 0.43 || fv > 0.43;
            const innerFrame = (Math.abs(fu - 0.36) < 0.025 && fv < 0.37) || (Math.abs(fv - 0.36) < 0.025 && fu < 0.37);
            const medallion = Math.hypot(fu, fv);
            const lotusGold = Math.abs(medallion - 0.18) < 0.028 || medallion < 0.055;
            const isGold = borderGold || innerFrame || lotusGold;

            h = silkWeave * 0.35 + (isGold ? 0.55 : 0.08);
            if (isGold) {
              r = 242;
              g = 194;
              b = 76;
              rough = 0.28 + silkWeave * 0.1;
              metal = 0.75;
            } else {
              const damask = 0.9 + silkWeave * 0.16 + (medallion < 0.26 ? 0.06 : 0);
              r = baseR * damask;
              g = baseG * damask;
              b = baseB * damask;
              rough = 0.54 + (1 - silkWeave) * 0.12;
              metal = 0.08;
            }
            ao = 0.84 + h * 0.16;
            break;
          }
          case 'denim_overalls': {
            // Crisp diagonal indigo denim twill with woven weft flecks
            const twill = ((Math.floor(u * 48) + Math.floor(v * 48)) % 3) / 3;
            const slub = tileableFbm(u, v, 16, 16, 21, 3);
            const fade = tileableFbm(u, v, 4, 4, 25, 2);
            h = twill * 0.42 + slub * 0.58;
            const shade = 0.84 + fade * 0.24 + twill * 0.09;
            r = baseR * shade + twill * 10;
            g = baseG * shade + twill * 14;
            b = baseB * shade + twill * 18;
            rough = 0.82 + (1 - slub) * 0.1;
            metal = 0.0;
            ao = 0.85 + h * 0.15;
            break;
          }
          case 'car_paint': {
            // Mirror-smooth metallic automotive pearl lacquer (ultra-subtle micro-flake)
            const flake = hash2D(x, y, 42);
            const smoothVar = tileableFbm(u, v, 8, 8, 44, 2);
            h = 0.5 + (flake - 0.5) * 0.025;
            const sparkle = flake > 0.96 ? 18 : 0;
            const sheen = 0.96 + smoothVar * 0.08;
            r = baseR * sheen + sparkle;
            g = baseG * sheen + sparkle;
            b = baseB * sheen + sparkle;
            rough = 0.16 + flake * 0.05;
            metal = 0.48;
            ao = 0.98;
            break;
          }
          case 'brushed_metal': {
            // Fine anisotropic satin brushed aluminum/steel (smooth horizontal sheen, NO noisy stripes)
            const fineBrush = tileableFbm(u, v, 2, 24, 55, 3);
            const microStreak = tileableValueNoise(u, v, 4, 64, 61);
            h = fineBrush * 0.65 + microStreak * 0.35;
            const lum = 0.91 + h * 0.14;
            r = baseR * lum;
            g = baseG * lum;
            b = baseB * lum;
            rough = 0.24 + (1 - h) * 0.12;
            metal = 0.86;
            ao = 0.93 + h * 0.07;
            break;
          }
          case 'carbon_fiber': {
            // Authentic 2x2 diagonal twill carbon weave under satin resin clearcoat
            const cells = 16;
            const cx = Math.floor(u * cells);
            const cy = Math.floor(v * cells);
            const phase = (cx + cy) % 4;
            const isWarp = phase < 2;
            const sub = isWarp ? (u * cells) % 1 : (v * cells) % 1;
            const dome = Math.sin(sub * Math.PI);
            h = 0.3 + dome * 0.55;
            const tone = isWarp ? 32 + dome * 34 : 24 + dome * 28;
            r = tone;
            g = tone + 2;
            b = tone + 5;
            rough = 0.24 + (1 - dome) * 0.16;
            metal = 0.28;
            ao = 0.8 + dome * 0.2;
            break;
          }
          case 'rubber_tire': {
            // Deep matte vulcanized performance rubber with fine dark sipes
            const chevron = Math.sin((v * 24 + Math.abs(u - 0.5) * 12) * Math.PI);
            const groove = Math.abs(u - 0.5) < 0.032 || Math.abs(Math.abs(u - 0.5) - 0.22) < 0.022;
            const block = groove ? 0.12 : chevron > -0.35 ? 1.0 : 0.45;
            const grain = tileableValueNoise(u, v, 64, 64, 81) * 0.1;
            h = block * 0.55 + grain;
            const tone = 16 + h * 15;
            r = tone;
            g = tone + 1;
            b = tone + 2;
            rough = 0.86 + (1 - block) * 0.1;
            metal = 0.0;
            ao = 0.78 + block * 0.22;
            break;
          }
          case 'asphalt_road': {
            // High-detail dark coastal highway tarmac aggregate with subtle wear sheen
            const macro = tileableFbm(u, v, 8, 8, 97, 4);
            const stone = tileableValueNoise(u, v, 64, 64, 103);
            const fine = hash2D(x, y, 109);
            h = macro * 0.5 + stone * 0.32 + fine * 0.18;
            const tone = 44 + h * 34;
            r = tone;
            g = tone + 2;
            b = tone + 5;
            rough = 0.58 + (1 - macro) * 0.28;
            metal = 0.04;
            ao = 0.84 + macro * 0.16;
            break;
          }
          case 'neon_panel': {
            // Sleek architectural dark brushed titanium panel with refined luminous edge bevel
            const edgeU = Math.min(u, 1 - u);
            const edgeV = Math.min(v, 1 - v);
            const edge = Math.min(edgeU, edgeV);
            const glowLine = edge < 0.045;
            const brushed = tileableFbm(u, v, 4, 16, 121, 2);
            h = glowLine ? 0.82 : 0.35 + brushed * 0.15;
            if (glowLine) {
              r = baseR;
              g = baseG;
              b = baseB;
              rough = 0.18;
              metal = 0.1;
              ao = 1.0;
              emR = baseR;
              emG = baseG;
              emB = baseB;
            } else {
              const dark = 24 + brushed * 18;
              r = dark;
              g = dark + 4;
              b = dark + 12;
              rough = 0.34 + brushed * 0.14;
              metal = 0.62;
              ao = 0.88;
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

    const normalStrength = this.normalStrengthFor(preset);
    const normalData = buildSobelNormalData(heightField, size, normalStrength);

    const repeat = preset === 'asphalt_road' ? 8 : preset === 'brushed_metal' ? 1 : 2;
    const bundle: PbrChannelMap = {
      albedo: makeDataTexture(albedoData, size, true, repeat, repeat, this.maxAnisotropy),
      normal: makeDataTexture(normalData, size, false, repeat, repeat, this.maxAnisotropy),
      roughness: makeDataTexture(roughnessData, size, false, repeat, repeat, this.maxAnisotropy),
      metalness: makeDataTexture(metalnessData, size, false, repeat, repeat, this.maxAnisotropy),
      ao: makeDataTexture(aoData, size, false, repeat, repeat, this.maxAnisotropy),
      emissive: makeDataTexture(emissiveData, size, true, repeat, repeat, this.maxAnisotropy),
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
      roughness?: number;
      metalness?: number;
      normalScale?: number;
    }
  ): THREE.MeshPhysicalMaterial {
    const bundle = this.getBundle(preset, options.colorHex);
    const externalAlbedo = options.externalAlbedoUrl
      ? this.loadExternalTexture(options.externalAlbedoUrl, {
          repeatX: options.repeatX ?? 1,
          repeatY: options.repeatY ?? 1,
          isColor: true,
          anisotropy: this.maxAnisotropy,
        })
      : null;

    const isFur =
      preset === 'fur_capybara' ||
      preset === 'fur_koala' ||
      preset === 'fur_bear' ||
      preset === 'feathers_pelican';

    const defaultMetalness =
      preset === 'brushed_metal'
        ? 0.88
        : preset === 'car_paint'
          ? 0.52
          : preset === 'brocade_kasaya'
            ? 0.45
            : preset === 'carbon_fiber'
              ? 0.35
              : preset === 'neon_panel'
                ? 0.5
                : 0.0;

    const defaultClearcoat =
      preset === 'car_paint'
        ? 1.0
        : preset === 'carbon_fiber'
          ? 0.72
          : preset === 'brocade_kasaya'
            ? 0.18
            : 0.0;

    const defaultNormalScale = options.normalScale ?? (preset === 'car_paint' ? 0.12 : preset === 'brushed_metal' ? 0.35 : 0.75);

    const mat = new THREE.MeshPhysicalMaterial({
      name: options.name,
      color: 0xffffff,
      map: externalAlbedo ?? bundle.albedo,
      normalMap: bundle.normal,
      normalScale: new THREE.Vector2(defaultNormalScale, defaultNormalScale),
      roughnessMap: bundle.roughness,
      metalnessMap: bundle.metalness,
      aoMap: bundle.ao,
      aoMapIntensity: 0.35,
      emissiveMap: bundle.emissive,
      emissive:
        preset === 'neon_panel'
          ? new THREE.Color(options.colorHex ?? 0x00f0ff)
          : new THREE.Color(0x000000),
      emissiveIntensity: options.emissiveIntensity ?? (preset === 'neon_panel' ? 1.8 : 0.0),
      roughness: options.roughness ?? 1.0,
      metalness: options.metalness ?? defaultMetalness,
      clearcoat: options.clearcoat ?? defaultClearcoat,
      clearcoatRoughness: options.clearcoatRoughness ?? (preset === 'car_paint' ? 0.05 : 0.14),
      sheen: isFur ? 0.48 : 0.0,
      sheenRoughness: isFur ? 0.72 : 0.5,
      sheenColor: isFur ? new THREE.Color(0xfff1dc) : new THREE.Color(0x000000),
      anisotropy: preset === 'brushed_metal' ? 0.65 : 0.0,
      envMapIntensity: preset === 'car_paint' ? 1.45 : preset === 'brushed_metal' ? 1.35 : 1.0,
    });
    mat.userData.defaultBundle = bundle;
    mat.userData.preset = preset;
    return mat;
  }

  /**
   * High-resolution procedural Coastal Highway Road Albedo + Roughness + Normal maps.
   * Includes crisp double-yellow center divider, white edge lines, aggregate grit, and
   * polished tire-track roughness bands that catch golden sunset speculars!
   */
  public getCoastalRoadTextures(): {
    map: THREE.Texture | null;
    roughnessMap: THREE.Texture | null;
    normalMap: THREE.Texture | null;
  } {
    if (!canUseCanvas2D()) return { map: null, roughnessMap: null, normalMap: null };
    if (this.proceduralCache.has('road_albedo')) {
      return {
        map: this.proceduralCache.get('road_albedo')!,
        roughnessMap: this.proceduralCache.get('road_rough')!,
        normalMap: this.proceduralCache.get('road_normal')!,
      };
    }

    const w = 512;
    const h = 512;
    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = w;
    albedoCanvas.height = h;
    const ctx = albedoCanvas.getContext('2d')!;

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = w;
    roughCanvas.height = h;
    const rCtx = roughCanvas.getContext('2d')!;

    // Base rich coastal asphalt tone (deep slate charcoal)
    ctx.fillStyle = '#232831';
    ctx.fillRect(0, 0, w, h);

    // Calibrated matte-satin asphalt roughness (0.86 base, 0.74 in tire wear tracks)
    rCtx.fillStyle = '#dcdcdc';
    rCtx.fillRect(0, 0, w, h);

    // Subtle dark rubber wheel-track lanes with slightly smoother satin sheen
    const lanes = [w * 0.24, w * 0.36, w * 0.64, w * 0.76];
    for (const lx of lanes) {
      const grad = ctx.createLinearGradient(lx - 26, 0, lx + 26, 0);
      grad.addColorStop(0, 'rgba(14, 17, 22, 0)');
      grad.addColorStop(0.5, 'rgba(14, 17, 22, 0.26)');
      grad.addColorStop(1, 'rgba(14, 17, 22, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(lx - 26, 0, 52, h);

      const rGrad = rCtx.createLinearGradient(lx - 28, 0, lx + 28, 0);
      rGrad.addColorStop(0, 'rgba(190, 190, 190, 0)');
      rGrad.addColorStop(0.5, 'rgba(175, 175, 175, 0.45)');
      rGrad.addColorStop(1, 'rgba(190, 190, 190, 0)');
      rCtx.fillStyle = rGrad;
      rCtx.fillRect(lx - 28, 0, 56, h);
    }

    // Fine micro-aggregate gravel noise + subtle tarmac tonal variation
    const imgData = ctx.getImageData(0, 0, w, h);
    const rImgData = rCtx.getImageData(0, 0, w, h);
    const heightField = new Float32Array(256 * 256);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const n1 = tileableFbm(x / w, y / h, 24, 24, 17, 2);
        const n2 = hash2D(x, y, 71);
        const delta = (n1 - 0.5) * 14 + (n2 - 0.5) * 16;
        imgData.data[p] = clampByte(imgData.data[p] + delta);
        imgData.data[p + 1] = clampByte(imgData.data[p + 1] + delta);
        imgData.data[p + 2] = clampByte(imgData.data[p + 2] + delta + 1);

        const rDelta = (n1 - 0.5) * 18 + (n2 - 0.5) * 12;
        const rv = clampByte(rImgData.data[p] + rDelta);
        rImgData.data[p] = rv;
        rImgData.data[p + 1] = rv;
        rImgData.data[p + 2] = rv;

        if ((x & 1) === 0 && (y & 1) === 0) {
          heightField[(y >> 1) * 256 + (x >> 1)] = n1 * 0.45 + n2 * 0.55;
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
    rCtx.putImageData(rImgData, 0, 0);

    // Crisp weathered white shoulder edge stripes
    ctx.fillStyle = 'rgba(240, 244, 248, 0.86)';
    ctx.fillRect(w * 0.045, 0, 9, h);
    ctx.fillRect(w * 0.955 - 9, 0, 9, h);

    // Warm sunlit dashed center divider line (classic coastal highway)
    ctx.fillStyle = 'rgba(244, 198, 68, 0.9)';
    for (let dash = 0; dash < 4; dash++) {
      const y0 = dash * (h / 4) + 18;
      ctx.fillRect(w * 0.5 - 7, y0, 5, h / 4 - 46);
      ctx.fillRect(w * 0.5 + 2, y0, 5, h / 4 - 46);
    }

    // Subtle longitudinal seam weathering
    ctx.fillStyle = 'rgba(14, 16, 20, 0.22)';
    ctx.fillRect(w * 0.5 - 1, 0, 2, h);

    const map = new THREE.CanvasTexture(albedoCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = this.maxAnisotropy;

    const roughnessMap = new THREE.CanvasTexture(roughCanvas);
    roughnessMap.colorSpace = THREE.NoColorSpace;
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.anisotropy = this.maxAnisotropy;

    const normalBytes = buildSobelNormalData(heightField, 256, 0.24);
    const normalMap = makeDataTexture(normalBytes, 256, false, 1, 1, this.maxAnisotropy);

    this.proceduralCache.set('road_albedo', map);
    this.proceduralCache.set('road_rough', roughnessMap);
    this.proceduralCache.set('road_normal', normalMap);
    return { map, roughnessMap, normalMap };
  }

  /**
   * Weathered FIA red-and-white racing curb texture for continuous curb ribbons.
   */
  public getCurbTexture(): THREE.Texture | null {
    if (!canUseCanvas2D()) return null;
    const cached = this.proceduralCache.get('racing_curb');
    if (cached) return cached;

    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 256;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#cf2734';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#eceef2';
    ctx.fillRect(0, 128, 128, 128);

    // Subtle concrete bevel & tire scuff patina
    for (let y = 0; y < 256; y += 8) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
      ctx.fillRect(0, y, 128, 2);
    }
    ctx.fillStyle = 'rgba(20, 22, 26, 0.14)';
    ctx.fillRect(0, 0, 18, 256);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.maxAnisotropy;
    this.proceduralCache.set('racing_curb', tex);
    return tex;
  }

  /**
   * Mediterranean coastal limestone / concrete seawall parapet masonry texture + normal map.
   */
  public getSeawallTextures(): { map: THREE.Texture | null; normalMap: THREE.Texture | null } {
    if (!canUseCanvas2D()) return { map: null, normalMap: null };
    if (this.proceduralCache.has('seawall_map')) {
      return {
        map: this.proceduralCache.get('seawall_map')!,
        normalMap: this.proceduralCache.get('seawall_norm')!,
      };
    }

    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#cfc7ba';
    ctx.fillRect(0, 0, size, size);

    const heightField = new Float32Array(size * size);
    const img = ctx.getImageData(0, 0, size, size);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const n = tileableFbm(u, v, 8, 8, 131, 3);
        const grain = hash2D(x, y, 137);

        // Clean ashlar architectural stone joints
        const row = Math.floor(u * 3);
        const jointU = Math.abs(((u * 3) % 1) - 0.5) > 0.46;
        const jointV = Math.abs((((v * 4) + (row % 2) * 0.5) % 1) - 0.5) > 0.47;
        const isMortar = jointU || jointV;

        const h = isMortar ? 0.18 : 0.62 + n * 0.25 + grain * 0.08;
        heightField[y * size + x] = h;

        const p = (y * size + x) * 4;
        const tone = isMortar ? 0.78 : 0.92 + n * 0.14;
        img.data[p] = clampByte(208 * tone + (grain - 0.5) * 10);
        img.data[p + 1] = clampByte(200 * tone + (grain - 0.5) * 10);
        img.data[p + 2] = clampByte(188 * tone + (grain - 0.5) * 10);
        img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = this.maxAnisotropy;

    const normalBytes = buildSobelNormalData(heightField, size, 0.7);
    const normalMap = makeDataTexture(normalBytes, size, false, 1, 1, this.maxAnisotropy);

    this.proceduralCache.set('seawall_map', map);
    this.proceduralCache.set('seawall_norm', normalMap);
    return { map, normalMap };
  }

  /**
   * Sleek motorsport Start/Finish gantry banner with checkered border & crisp typography.
   */
  public getStartBannerTexture(): THREE.Texture | null {
    if (!canUseCanvas2D()) return null;
    const cached = this.proceduralCache.get('start_banner');
    if (cached) return cached;

    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 192;
    const ctx = c.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 1024, 0);
    grad.addColorStop(0, '#111827');
    grad.addColorStop(0.5, '#1e293b');
    grad.addColorStop(1, '#111827');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 192);

    // Checkered motorsport columns on left & right
    const sq = 24;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 4; col++) {
        const isWhite = (row + col) % 2 === 0;
        ctx.fillStyle = isWhite ? '#f8fafc' : '#0f172a';
        ctx.fillRect(col * sq, row * sq, sq, sq);
        ctx.fillRect(1024 - (col + 1) * sq, row * sq, sq, sq);
      }
    }

    // Gold racing accent rails
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(96, 12, 832, 6);
    ctx.fillRect(96, 174, 832, 6);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 54px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('COASTAL GRAND PRIX', 512, 86);

    ctx.fillStyle = '#fbbf24';
    ctx.font = '600 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('START  ·  FINISH  ·  CAPYBARA MOTORSPORT', 512, 138);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    this.proceduralCache.set('start_banner', tex);
    return tex;
  }

  /**
   * Sleek glowing chevron boost pad texture (replaces ugly floating grid).
   */
  public getBoostPadTexture(): THREE.Texture | null {
    if (!canUseCanvas2D()) return null;
    const cached = this.proceduralCache.get('boost_pad');
    if (cached) return cached;

    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 384;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#0c1322';
    ctx.fillRect(0, 0, 256, 384);

    // Side metallic rails
    ctx.fillStyle = '#1f2d42';
    ctx.fillRect(0, 0, 18, 384);
    ctx.fillRect(238, 0, 18, 384);
    ctx.fillStyle = '#00f5d4';
    ctx.fillRect(18, 0, 5, 384);
    ctx.fillRect(233, 0, 5, 384);

    // Three glowing forward chevrons
    for (let i = 0; i < 3; i++) {
      const y = 78 + i * 110;
      const g = ctx.createLinearGradient(0, y - 40, 0, y + 40);
      g.addColorStop(0, '#00f5d4');
      g.addColorStop(0.5, '#38bdf8');
      g.addColorStop(1, '#0284c7');
      ctx.strokeStyle = g;
      ctx.lineWidth = 22;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(46, y + 36);
      ctx.lineTo(128, y - 28);
      ctx.lineTo(210, y + 36);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    this.proceduralCache.set('boost_pad', tex);
    return tex;
  }

  /**
   * High-tech dark radial arena deck for Takedown mode.
   */
  public getArenaFloorTexture(): THREE.Texture | null {
    if (!canUseCanvas2D()) return null;
    const cached = this.proceduralCache.get('arena_floor');
    if (cached) return cached;

    const s = 512;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#141926';
    ctx.fillRect(0, 0, s, s);

    // Subtle dark brushed metallic tile panels
    ctx.strokeStyle = 'rgba(94, 130, 180, 0.16)';
    ctx.lineWidth = 2;
    const step = 64;
    for (let i = 0; i <= s; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, s);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(s, i);
      ctx.stroke();
    }

    // Subtle diagonal cyber accents
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(s, s);
    ctx.moveTo(s, 0);
    ctx.lineTo(0, s);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 6);
    tex.anisotropy = this.maxAnisotropy;
    this.proceduralCache.set('arena_floor', tex);
    return tex;
  }

  /**
   * Soft feathered radial contact shadow texture for grounding vehicles on asphalt.
   */
  public getContactShadowTexture(): THREE.Texture | null {
    if (!canUseCanvas2D()) return null;
    const cached = this.proceduralCache.get('contact_shadow');
    if (cached) return cached;

    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    grad.addColorStop(0, 'rgba(6, 8, 12, 0.72)');
    grad.addColorStop(0.55, 'rgba(6, 8, 12, 0.34)');
    grad.addColorStop(1, 'rgba(6, 8, 12, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.proceduralCache.set('contact_shadow', tex);
    return tex;
  }

  /**
   * Ringed coconut palm bark texture.
   */
  public getPalmBarkTexture(): THREE.Texture | null {
    if (!canUseCanvas2D()) return null;
    const cached = this.proceduralCache.get('palm_bark');
    if (cached) return cached;

    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#8b6e52';
    ctx.fillRect(0, 0, 128, 256);

    for (let y = 0; y < 256; y += 16) {
      ctx.fillStyle = 'rgba(54, 38, 24, 0.45)';
      ctx.fillRect(0, y, 128, 4);
      ctx.fillStyle = 'rgba(182, 152, 120, 0.25)';
      ctx.fillRect(0, y + 4, 128, 3);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 5);
    this.proceduralCache.set('palm_bark', tex);
    return tex;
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
        material.aoMapIntensity = texture ? 0.5 : 0.0;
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

  /**
   * Generates progressive hair-strand alpha maps for multi-shell volumetric fur rendering
   * (inner shells dense, outer shells taper into fine sunlit bristle tips).
   * Works identically on both WebGPU and WebGL2 pipelines.
   */
  public getFurShellAlphaMaps(shellCount = 5): THREE.DataTexture[] {
    const cachePrefix = `fur_shell_${shellCount}_`;
    if (this.proceduralCache.has(`${cachePrefix}0`)) {
      const existing: THREE.DataTexture[] = [];
      for (let i = 0; i < shellCount; i++) {
        existing.push(this.proceduralCache.get(`${cachePrefix}${i}`) as THREE.DataTexture);
      }
      return existing;
    }

    const size = 128;
    // Generate persistent per-strand height field across a seamless tile
    const strandHeight = new Float32Array(size * size);
    const strandThickness = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        // High-frequency anisotropic hair tufts (elongated along V for combed bristle direction!)
        const clump = tileableFbm(u, v, 14, 6, 41, 2);
        const fine = hash2D(x, Math.floor(y * 0.5), 73) * 0.65 + hash2D(x, y, 101) * 0.35;
        const h = Math.min(1, Math.max(0, clump * 0.42 + fine * 0.68));
        strandHeight[y * size + x] = h;
        strandThickness[y * size + x] = 0.55 + clump * 0.45;
      }
    }

    const textures: THREE.DataTexture[] = [];
    for (let s = 0; s < shellCount; s++) {
      const layerT = (s + 1) / (shellCount + 0.35); // 0.19 .. 0.93
      const data = new Uint8Array(size * size * 4);
      for (let i = 0; i < size * size; i++) {
        const h = strandHeight[i];
        const diff = h - layerT * 0.78;
        // Soft-edged tapered bristle tip alpha
        const alpha = diff > 0 ? Math.min(1, (diff / 0.24) * strandThickness[i]) : 0;
        const vByte = clampByte(alpha * 255);
        const p = i * 4;
        data[p] = vByte;
        data[p + 1] = vByte;
        data[p + 2] = vByte;
        data[p + 3] = 255;
      }
      const tex = makeDataTexture(data, size, false, 3, 3, this.maxAnisotropy);
      this.proceduralCache.set(`${cachePrefix}${s}`, tex);
      textures.push(tex);
    }

    return textures;
  }

  private normalStrengthFor(preset: PbrMaterialPreset): number {
    switch (preset) {
      case 'car_paint':
        return 0.08;
      case 'brushed_metal':
        return 0.24;
      case 'carbon_fiber':
        return 0.45;
      case 'fur_capybara':
        return 0.55;
      case 'fur_koala':
        return 0.5;
      case 'fur_bear':
        return 0.62;
      case 'feathers_pelican':
        return 0.48;
      case 'brocade_kasaya':
        return 0.52;
      case 'denim_overalls':
        return 0.48;
      case 'rubber_tire':
        return 0.85;
      case 'asphalt_road':
        return 0.6;
      case 'neon_panel':
        return 0.42;
    }
  }

  private defaultBaseHex(preset: PbrMaterialPreset): number {
    switch (preset) {
      case 'fur_capybara':
        return 0xa8764e;
      case 'feathers_pelican':
        return 0xf8f3ea;
      case 'fur_koala':
        return 0xa2aab4;
      case 'fur_bear':
        return 0x2f323a;
      case 'brocade_kasaya':
        return 0xba1c24;
      case 'denim_overalls':
        return 0x345e96;
      case 'car_paint':
        return 0xe6243d;
      case 'brushed_metal':
        return 0xd6dde6;
      case 'carbon_fiber':
        return 0x2c313a;
      case 'rubber_tire':
        return 0x25282e;
      case 'asphalt_road':
        return 0x3b404a;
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
    for (const tex of this.proceduralCache.values()) {
      tex.dispose();
    }
    this.proceduralCache.clear();
  }
}
