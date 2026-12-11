export interface DerivePbrOptions {
  normalStrength?: number;
  roughnessMin?: number;
  roughnessMax?: number;
  aoStrength?: number;
  invertRoughness?: boolean;
}

export interface DerivedPbrBytes {
  normal: Uint8Array<ArrayBuffer>;
  roughness: Uint8Array<ArrayBuffer>;
  ao: Uint8Array<ArrayBuffer>;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * Pure deterministic pixel-space PBR map derivation from an RGBA albedo image:
 * - Wrap-around 3x3 Sobel tangent-space Normal map (blue-dominant +Z hemisphere)
 * - Calibrated micro-Roughness map modulated by surface contrast & luminance
 * - Local 3x3 cavity Ambient Occlusion map darkening recessed pores/cracks/strands
 */
export function derivePbrMapsFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: DerivePbrOptions = {}
): DerivedPbrBytes {
  const normalStrength = options.normalStrength ?? 1.6;
  const roughMin = Math.max(0.02, Math.min(0.98, options.roughnessMin ?? 0.45));
  const roughMax = Math.max(roughMin, Math.min(1.0, options.roughnessMax ?? 0.92));
  const aoStrength = Math.max(0, Math.min(1, options.aoStrength ?? 0.55));
  const invertRoughness = options.invertRoughness ?? true;

  const pixelCount = width * height;
  const lum = new Float32Array(pixelCount);

  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    // Perceptual Rec.601 luminance normalized [0, 1]
    lum[i] = (rgba[p] * 0.299 + rgba[p + 1] * 0.587 + rgba[p + 2] * 0.114) / 255;
  }

  const normal = new Uint8Array(new ArrayBuffer(pixelCount * 4));
  const roughness = new Uint8Array(new ArrayBuffer(pixelCount * 4));
  const ao = new Uint8Array(new ArrayBuffer(pixelCount * 4));

  const sample = (x: number, y: number): number => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % height) + height) % height;
    return lum[wy * width + wx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 4;

      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const c = lum[idx];
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      // Wrap-around Sobel tangent-space normal
      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * normalStrength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * normalStrength;
      const dZ = 1.0;
      const invLen = 1 / Math.sqrt(dX * dX + dY * dY + dZ * dZ);

      normal[p] = clampByte((-dX * invLen * 0.5 + 0.5) * 255);
      normal[p + 1] = clampByte((-dY * invLen * 0.5 + 0.5) * 255);
      normal[p + 2] = clampByte((dZ * invLen * 0.5 + 0.5) * 255);
      normal[p + 3] = 255;

      // Local neighborhood mean for cavity AO and micro-roughness variation
      const avg = (tl + t + tr + l + c + r + bl + b + br) / 9;
      const localContrast = Math.min(1, Math.abs(c - avg) * 4.5);

      const baseRoughT = invertRoughness ? 1 - c : c;
      const blendedRoughT = Math.max(0, Math.min(1, baseRoughT * 0.78 + localContrast * 0.22));
      const roughVal = roughMin + blendedRoughT * (roughMax - roughMin);
      const roughByte = clampByte(roughVal * 255);
      roughness[p] = roughByte;
      roughness[p + 1] = roughByte;
      roughness[p + 2] = roughByte;
      roughness[p + 3] = 255;

      // Dark crevices below local surface average get occluded
      const cavity = Math.max(0, avg - c);
      const aoVal = Math.max(0.28, 1.0 - cavity * 2.4 * aoStrength - (1 - c) * 0.14 * aoStrength);
      const aoByte = clampByte(aoVal * 255);
      ao[p] = aoByte;
      ao[p + 1] = aoByte;
      ao[p + 2] = aoByte;
      ao[p + 3] = 255;
    }
  }

  return { normal, roughness, ao };
}
