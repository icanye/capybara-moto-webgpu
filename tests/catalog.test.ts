import { describe, expect, it } from 'vitest';
import {
  CHARACTERS,
  DEFAULT_CHARACTER_ID,
  DEFAULT_SCENE_PRESET_ID,
  DEFAULT_VEHICLE_ID,
  DESKTOP_ROTATION_INTERVAL_SEC,
  getCharacterConfig,
  getScenePresetConfig,
  getVehicleConfig,
  RACING_MAX_LAPS,
  RACING_TIMEOUT_SEC,
  SCENE_PRESETS,
  TAKEDOWN_DURATION_SEC,
  VEHICLES,
} from '../src/config/catalog';

describe('Catalog Configuration (v2.0 Spec)', () => {
  it('defines 5 characters with authentic size multipliers and capybara as default', () => {
    expect(CHARACTERS).toHaveLength(5);
    expect(DEFAULT_CHARACTER_ID).toBe('capybara');
    expect(getCharacterConfig('capybara').sizeMultiplier).toBe(1.0);
    expect(getCharacterConfig('pelican').sizeMultiplier).toBe(1.24);
    expect(getCharacterConfig('koala').sizeMultiplier).toBe(0.8);
    expect(getCharacterConfig('monk_bear').sizeMultiplier).toBe(1.88);
    expect(getCharacterConfig('kun_toy').sizeMultiplier).toBe(1.12);
  });

  it('defines 6 differentiated vehicles with motorcycle as default', () => {
    expect(VEHICLES).toHaveLength(6);
    expect(DEFAULT_VEHICLE_ID).toBe('motorcycle');
    const moto = getVehicleConfig('motorcycle');
    const sportsCar = getVehicleConfig('sports_car');
    const scooter = getVehicleConfig('scooter');
    const unicycle = getVehicleConfig('unicycle');

    expect(sportsCar.stats.maxSpeed).toBeGreaterThan(moto.stats.maxSpeed);
    expect(sportsCar.stats.mass).toBeGreaterThan(moto.stats.mass);
    expect(scooter.stats.turnRate).toBeGreaterThan(sportsCar.stats.turnRate);
    expect(unicycle.wheelCount).toBe(1);
  });

  it('defines 3 lighting scene presets and exact game mode constants', () => {
    expect(SCENE_PRESETS).toHaveLength(3);
    expect(DEFAULT_SCENE_PRESET_ID).toBe('sunny_coast');
    expect(getScenePresetConfig('neon_cyber').emissiveBoost).toBeGreaterThan(2.0);
    expect(DESKTOP_ROTATION_INTERVAL_SEC).toBe(180);
    expect(RACING_MAX_LAPS).toBe(3);
    expect(RACING_TIMEOUT_SEC).toBe(300);
    expect(TAKEDOWN_DURATION_SEC).toBe(300);
  });
});
