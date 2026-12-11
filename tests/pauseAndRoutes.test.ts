import { describe, expect, it } from 'vitest';
import { CharacterFactory } from '../src/assets/CharacterFactory';
import { PbrTextureFactory } from '../src/assets/PbrTextureFactory';
import { VehicleFactory } from '../src/assets/VehicleFactory';
import { MAP_ROUTES } from '../src/config/catalog';
import { EnvironmentBuilder } from '../src/engine/EnvironmentBuilder';
import { ParticleSystem } from '../src/engine/ParticleSystem';
import { AudioSynth } from '../src/gameplay/AudioSynth';
import { GameController } from '../src/gameplay/GameController';
import { InputManager } from '../src/gameplay/InputManager';
import type { InputState } from '../src/types';

function idleInput(): InputState {
  return {
    throttle: 0,
    brake: 0,
    steer: 0,
    nitro: false,
    spin360: false,
    toggleCamera: false,
    toggleHud: false,
    togglePause: false,
    anyManualInput: false,
    activeDevice: 'keyboard',
  };
}

function createController(): GameController {
  const pbr = new PbrTextureFactory(64);
  return new GameController({
    characterFactory: new CharacterFactory(pbr),
    vehicleFactory: new VehicleFactory(pbr),
    environment: new EnvironmentBuilder(pbr, null),
    particles: new ParticleSystem(64),
    audio: new AudioSynth(),
  });
}

describe('Pause, Route Switching, and Desktop Forward Cruising', () => {
  it('freezes vehicle motion and countdown timer when paused and resumes cleanly', () => {
    const controller = createController();
    const input = new InputManager();

    // Advance a bit first
    for (let i = 0; i < 30; i++) {
      controller.step(0.03, idleInput());
    }
    const beforePause = { ...controller.getPlayerRig().state };
    const snapBefore = controller.getHudSnapshot('WebGL2');

    // Trigger pause via KeyP
    input.setKeyForTest('KeyP', true);
    const pauseInput = input.poll();
    expect(pauseInput.togglePause).toBe(true);
    controller.step(0.03, pauseInput);
    expect(controller.isPaused()).toBe(true);

    // Step 40 frames while paused
    for (let i = 0; i < 40; i++) {
      controller.step(0.03, idleInput());
    }
    const duringPause = controller.getPlayerRig().state;
    const snapDuring = controller.getHudSnapshot('WebGL2');
    expect(duringPause.x).toBeCloseTo(beforePause.x, 5);
    expect(duringPause.z).toBeCloseTo(beforePause.z, 5);
    expect(snapDuring.paused).toBe(true);
    expect(snapDuring.desktopCountdownSec).toBeCloseTo(snapBefore.desktopCountdownSec, 5);

    // Resume via togglePause
    controller.togglePause();
    expect(controller.isPaused()).toBe(false);
    for (let i = 0; i < 30; i++) {
      controller.step(0.03, idleInput());
    }
    const afterResume = controller.getPlayerRig().state;
    const moved = Math.hypot(afterResume.x - beforePause.x, afterResume.z - beforePause.z);
    expect(moved).toBeGreaterThan(5);
  });

  it('cruises smoothly forward around every coastal island route without circling', () => {
    const controller = createController();

    for (const route of MAP_ROUTES) {
      controller.setMapRoute(route.id);
      expect(controller.getMapRouteId()).toBe(route.id);

      let totalForwardDelta = 0;
      let prevT = controller.getPlayerRig().state.routeT ?? 0;

      // Simulate ~12 seconds of desktop cruise
      for (let i = 0; i < 400; i++) {
        controller.step(0.03, idleInput());
        const currT = controller.getPlayerRig().state.routeT ?? 0;
        let dtT = currT - prevT;
        if (dtT < -0.5) dtT += 1;
        if (dtT > 0.5) dtT -= 1;
        totalForwardDelta += dtT;
        prevT = currT;
      }

      // Should steadily travel forward (> 20% of the island loop in 12s) and never reverse/stall
      expect(totalForwardDelta).toBeGreaterThan(0.2);
      const snap = controller.getHudSnapshot('WebGL2');
      expect(snap.mapRouteId).toBe(route.id);
      expect(snap.routeOutline.length).toBeGreaterThan(50);
    }
  });
});
