import * as THREE from 'three';

interface ParticleSlot {
  active: boolean;
  life: number;
  maxLife: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
}

/**
 * Pooled GPU-friendly particle emitter for nitro exhaust, purple shockwave flames,
 * wall-slam sparks, and Asphalt Takedown explosions.
 */
export class ParticleSystem {
  public readonly points: THREE.Points;

  private readonly maxParticles: number;
  private readonly slots: ParticleSlot[] = [];
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private cursor = 0;

  constructor(maxParticles = 600) {
    this.maxParticles = maxParticles;
    this.positions = new Float32Array(maxParticles * 3);
    this.colors = new Float32Array(maxParticles * 3);

    for (let i = 0; i < maxParticles; i++) {
      this.slots.push({
        active: false,
        life: 0,
        maxLife: 1,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        r: 1,
        g: 1,
        b: 1,
      });
      this.positions[i * 3 + 1] = -999;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));

    const material = new THREE.PointsMaterial({
      size: 0.55,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.points = new THREE.Points(geometry, material);
    this.points.name = 'FX_ParticlePool';
    this.points.frustumCulled = false;
  }

  public emitNitroFlame(x: number, y: number, z: number, heading: number, shockwave: boolean): void {
    const color = shockwave ? [0.78, 0.16, 1.0] : [0.15, 0.78, 1.0];
    const backX = -Math.sin(heading);
    const backZ = -Math.cos(heading);

    for (let i = 0; i < 3; i++) {
      this.spawn({
        x: x + backX * 1.1 + (Math.random() - 0.5) * 0.25,
        y: y + 0.55 + (Math.random() - 0.5) * 0.15,
        z: z + backZ * 1.1 + (Math.random() - 0.5) * 0.25,
        vx: backX * (8 + Math.random() * 6) + (Math.random() - 0.5) * 2,
        vy: 0.6 + Math.random() * 1.2,
        vz: backZ * (8 + Math.random() * 6) + (Math.random() - 0.5) * 2,
        maxLife: 0.28 + Math.random() * 0.18,
        r: color[0],
        g: color[1],
        b: color[2],
      });
    }
  }

  public emitSparkBurst(x: number, y: number, z: number, count = 24): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * 14;
      this.spawn({
        x,
        y: y + 0.8,
        z,
        vx: Math.cos(a) * spd,
        vy: 3 + Math.random() * 8,
        vz: Math.sin(a) * spd,
        maxLife: 0.35 + Math.random() * 0.3,
        r: 1.0,
        g: 0.65 + Math.random() * 0.35,
        b: 0.12,
      });
    }
  }

  public emitTakedownExplosion(x: number, y: number, z: number): void {
    for (let i = 0; i < 56; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 6 + Math.random() * 20;
      const isPurple = i % 3 === 0;
      this.spawn({
        x,
        y: y + 1.0,
        z,
        vx: Math.cos(a) * spd,
        vy: 4 + Math.random() * 14,
        vz: Math.sin(a) * spd,
        maxLife: 0.55 + Math.random() * 0.45,
        r: isPurple ? 0.85 : 1.0,
        g: isPurple ? 0.15 : 0.42 + Math.random() * 0.4,
        b: isPurple ? 1.0 : 0.08,
      });
    }
  }

  public update(dt: number): void {
    for (let i = 0; i < this.maxParticles; i++) {
      const s = this.slots[i];
      if (!s.active) continue;

      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        this.positions[i * 3 + 1] = -999;
        continue;
      }

      s.vy -= 16 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;

      const fade = Math.max(0, 1 - s.life / s.maxLife);
      this.positions[i * 3] = s.x;
      this.positions[i * 3 + 1] = s.y;
      this.positions[i * 3 + 2] = s.z;

      this.colors[i * 3] = s.r * fade;
      this.colors[i * 3 + 1] = s.g * fade;
      this.colors[i * 3 + 2] = s.b * fade;
    }

    (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  public getActiveCount(): number {
    let n = 0;
    for (const s of this.slots) {
      if (s.active) n++;
    }
    return n;
  }

  private spawn(params: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    maxLife: number;
    r: number;
    g: number;
    b: number;
  }): void {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % this.maxParticles;
    slot.active = true;
    slot.life = 0;
    slot.maxLife = params.maxLife;
    slot.x = params.x;
    slot.y = params.y;
    slot.z = params.z;
    slot.vx = params.vx;
    slot.vy = params.vy;
    slot.vz = params.vz;
    slot.r = params.r;
    slot.g = params.g;
    slot.b = params.b;
  }
}
