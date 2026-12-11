import { describe, expect, it } from 'vitest';
import { CharacterFactory } from '../src/assets/CharacterFactory';
import { PbrTextureFactory } from '../src/assets/PbrTextureFactory';
import { VehicleFactory } from '../src/assets/VehicleFactory';
import { CHARACTERS, VEHICLES } from '../src/config/catalog';
import { ALL_PBR_CHANNELS } from '../src/types';

describe('PBR Texture, Character, and Vehicle Factories', () => {
  it('generates all 6 PBR channels with valid RGBA pixel buffers and Sobel normals', () => {
    const pbr = new PbrTextureFactory(32);
    const bundle = pbr.getBundle('car_paint', 0xd91e36, 32);

    for (const ch of ALL_PBR_CHANNELS) {
      const tex = bundle[ch];
      expect(tex).toBeDefined();
      expect(tex.image.width).toBe(32);
      expect(tex.image.height).toBe(32);
      expect(tex.image.data.length).toBe(32 * 32 * 4);
    }

    // Normal map Z-channel (blue) should be predominantly > 128 for outward tangent-space normals
    const normalBytes = bundle.normal.image.data as Uint8Array;
    expect(normalBytes[2]).toBeGreaterThan(128);

    // Caching returns the same bundle reference
    expect(pbr.getBundle('car_paint', 0xd91e36, 32)).toBe(bundle);
    pbr.dispose();
  });

  it('builds all 5 characters preserving real size multipliers and signature props', () => {
    const pbr = new PbrTextureFactory(32);
    const factory = new CharacterFactory(pbr);

    for (const cfg of CHARACTERS) {
      const built = factory.create(cfg.id);
      expect(built.characterId).toBe(cfg.id);
      expect(built.root.scale.x).toBeCloseTo(cfg.sizeMultiplier, 4);
      expect(built.root.scale.y).toBeCloseTo(cfg.sizeMultiplier, 4);

      // Animation update runs cleanly without throwing
      factory.updateAnimation(built.root, 2.5, 30, 0.4);
    }

    const capy = factory.create('capybara');
    expect(capy.root.getObjectByName('Capybara_TangerineGroup')).toBeTruthy();

    const bear = factory.create('monk_bear');
    const beads = bear.root.getObjectByName('MonkBear_PrayerBeads18');
    expect(beads).toBeTruthy();
    expect(beads?.children).toHaveLength(18);

    const kun = factory.create('kun_toy');
    expect(kun.root.getObjectByName('KunToy_FloatingBasketball')).toBeTruthy();

    pbr.dispose();
  });

  it('builds all 6 vehicles with unified Socket_Seat and Socket_Handlebar sockets', () => {
    const pbr = new PbrTextureFactory(32);
    const factory = new VehicleFactory(pbr);

    for (const cfg of VEHICLES) {
      const built = factory.create(cfg.id);
      expect(built.seatSocket.name).toBe('Socket_Seat');
      expect(built.handlebarSocket.name).toBe('Socket_Handlebar');
      expect(built.wheels.length).toBe(cfg.wheelCount);

      const prevRot = built.wheels[0].rotation.x;
      factory.updateAnimation(built.root, 0.1, 20, 0.5);
      expect(built.wheels[0].rotation.x).toBeGreaterThan(prevRot);
    }

    pbr.dispose();
  });
});
