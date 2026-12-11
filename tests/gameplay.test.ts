import { describe, expect, it } from 'vitest';
import { CharacterFactory } from '../src/assets/CharacterFactory';
import { PbrTextureFactory } from '../src/assets/PbrTextureFactory';
import { VehicleFactory } from '../src/assets/VehicleFactory';
import { DESKTOP_ROTATION_INTERVAL_SEC } from '../src/config/catalog';
import { EnvironmentBuilder } from '../src/engine/EnvironmentBuilder';
import { ParticleSystem } from '../src/engine/ParticleSystem';
import { AudioSynth } from '../src/gameplay/AudioSynth';
import { GameController } from '../src/gameplay/GameController';
import { InputManager } from '../src/gameplay/InputManager';
import type { InputState } from '../src/types';

function makeIdleInput(overrides: Partial<InputState> = {}): InputState {
  return {
    throttle: 0,
    brake: 0,
    steer: 0,
    nitro: false,
    spin360: false,
    toggleCamera: false,
    toggleHud: false,
    anyManualInput: false,
    activeDevice: 'keyboard',
    ...overrides,
  };
}

function createTestController() {
  const pbr = new PbrTextureFactory(16);
  const fadeHistory: number[] = [];
  const sceneChanges: string[] = [];

  const controller = new GameController({
    characterFactory: new CharacterFactory(pbr),
    vehicleFactory: new VehicleFactory(pbr),
    environment: new EnvironmentBuilder(pbr),
    particles: new ParticleSystem(150),
    audio: new AudioSynth(),
    callbacks: {
      onFadeOverlayChange: (op) => fadeHistory.push(op),
      onScenePresetChange: (preset) => sceneChanges.push(preset),
    },
  });

  return { controller, fadeHistory, sceneChanges, pbr };
}

describe('InputManager & GameController (Desktop, Racing, Asphalt Takedown)', () => {
  it('polls keyboard, touch virtual joystick, and edge-triggered actions accurately', () => {
    const input = new InputManager();
    input.setKeyForTest('KeyW', true);
    input.setKeyForTest('KeyD', true);
    input.setKeyForTest('Space', true);
    input.setKeyForTest('KeyE', true);

    const state1 = input.poll();
    expect(state1.throttle).toBe(1);
    expect(state1.steer).toBe(1);
    expect(state1.nitro).toBe(true);
    expect(state1.spin360).toBe(true);
    expect(state1.anyManualInput).toBe(true);

    // Edge-triggered spin360 resets on next poll
    const state2 = input.poll();
    expect(state2.spin360).toBe(false);

    // Touch override
    input.setKeyForTest('KeyW', false);
    input.setKeyForTest('KeyD', false);
    input.setKeyForTest('Space', false);
    input.setTouchInput({ steer: -0.75, throttle: 0.8, nitro: true });
    const state3 = input.poll();
    expect(state3.activeDevice).toBe('touch');
    expect(state3.steer).toBeCloseTo(-0.75, 2);
    expect(state3.throttle).toBeCloseTo(0.8, 2);
    expect(state3.nitro).toBe(true);
  });

  it('starts in Desktop mode with Capybara+Motorcycle and rotates after 180s with Fade-Out -> Swap -> Fade-In', () => {
    const { controller, fadeHistory, sceneChanges, pbr } = createTestController();
    const initialSnap = controller.getHudSnapshot('WebGPU');
    expect(initialSnap.mode).toBe('desktop');
    expect(initialSnap.characterId).toBe('capybara');
    expect(initialSnap.vehicleId).toBe('motorcycle');
    expect(initialSnap.desktopAutoPilot).toBe(true);

    // Manual takeover when pressing throttle, then recover autopilot after 5s idle
    controller.step(0.05, makeIdleInput({ throttle: 1, anyManualInput: true }));
    expect(controller.getHudSnapshot('WebGPU').desktopAutoPilot).toBe(false);
    for (let i = 0; i < 110; i++) {
      controller.step(0.05, makeIdleInput());
    }
    expect(controller.getHudSnapshot('WebGPU').desktopAutoPilot).toBe(true);

    // Advance past 180s rotation interval + fade transition (~1.2s)
    const stepsNeeded = Math.ceil((DESKTOP_ROTATION_INTERVAL_SEC + 2) / 0.05);
    for (let i = 0; i < stepsNeeded; i++) {
      controller.step(0.05, makeIdleInput());
    }

    const rotatedSnap = controller.getHudSnapshot('WebGPU');
    expect(rotatedSnap.characterId).not.toBe('capybara');
    expect(rotatedSnap.vehicleId).not.toBe('motorcycle');
    expect(sceneChanges.length).toBeGreaterThanOrEqual(1);
    expect(fadeHistory.some((v) => v >= 0.99)).toBe(true);
    expect(fadeHistory[fadeHistory.length - 1]).toBe(0);

    pbr.dispose();
  });

  it('runs 6-racer 3-lap Racing mode with rankings and lap progression', () => {
    const { controller, pbr } = createTestController();
    controller.setMode('racing');

    expect(controller.rigs).toHaveLength(6);
    expect(controller.rigs[0].state.isPlayer).toBe(true);

    // Drive forward for several steps
    for (let i = 0; i < 40; i++) {
      controller.step(0.05, makeIdleInput({ throttle: 1, nitro: true, anyManualInput: true }));
    }

    const snap = controller.getHudSnapshot('WebGPU');
    expect(snap.mode).toBe('racing');
    expect(snap.totalRacers).toBe(6);
    expect(snap.maxLaps).toBe(3);
    expect(snap.speedKmh).toBeGreaterThan(20);
    expect(snap.standings).toHaveLength(6);

    pbr.dispose();
  });

  it('runs 6-racer Asphalt Takedown mode with Shockwave, 360 spin, and Takedown banners', () => {
    const { controller, pbr } = createTestController();
    controller.setMode('takedown');

    expect(controller.rigs).toHaveLength(6);
    const player = controller.rigs[0].state;
    const victim = controller.rigs[1].state;

    // Trigger Purple Shockwave when nitro = 100
    player.nitro = 100;
    controller.step(0.05, makeIdleInput({ throttle: 1, nitro: true, spin360: true, anyManualInput: true }));
    expect(player.shockwaveActive).toBe(true);
    expect(player.spin360Timer).toBeGreaterThan(0);

    // Register a Takedown and check score, combo, and banner
    controller.registerTakedown(player, victim, 'SPIN_360');
    const snap = controller.getHudSnapshot('WebGPU');
    expect(snap.score).toBe(1);
    expect(snap.combo).toBe(1);
    expect(snap.latestBanner?.kind).toBe('SPIN_360');
    expect(snap.latestBanner?.victimName).toBe(victim.name);

    pbr.dispose();
  });
});
