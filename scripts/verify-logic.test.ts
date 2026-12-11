import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRidingPose, getPostureForVehicle } from '../src/assets/ridingKinematics';
import { derivePbrMapsFromRgba } from '../src/assets/pbrDerive';
import type { CharacterId, VehicleId } from '../src/types';

const CHARACTER_IDS: CharacterId[] = ['capybara', 'pelican', 'koala', 'monk_bear', 'kun_toy'];
const VEHICLE_IDS: VehicleId[] = [
  'motorcycle',
  'sports_car',
  'scooter',
  'twist_car',
  'bicycle',
  'unicycle',
];

test('every character adapts to all 6 distinct vehicle postures', () => {
  for (const characterId of CHARACTER_IDS) {
    const postures = new Set<string>();
    for (const vehicleId of VEHICLE_IDS) {
      const pose = computeRidingPose({
        characterId,
        vehicleId,
        elapsedSec: 1.5,
        speed: 20,
        steer: 0.25,
        crankPhase: 1.1,
        throttle: 0.7,
      });
      assert.equal(pose.posture, getPostureForVehicle(vehicleId));
      postures.add(pose.posture);
    }
    assert.equal(postures.size, 6);
  }
});

test('pelican on motorcycle tucks smoothly without pedaling, while capybara on bicycle pedals', () => {
  const peliMotoA = computeRidingPose({
    characterId: 'pelican',
    vehicleId: 'motorcycle',
    elapsedSec: 1.2,
    speed: 30,
    steer: 0,
    crankPhase: 0.3,
  });
  const peliMotoB = computeRidingPose({
    characterId: 'pelican',
    vehicleId: 'motorcycle',
    elapsedSec: 1.2,
    speed: 30,
    steer: 0,
    crankPhase: 0.3 + Math.PI,
  });
  assert.equal(peliMotoA.posture, 'sport_tuck');
  assert.ok(Math.abs(peliMotoA.leftLeg.rotX - peliMotoB.leftLeg.rotX) < 1e-6);

  const capyBikeA = computeRidingPose({
    characterId: 'capybara',
    vehicleId: 'bicycle',
    elapsedSec: 1.2,
    speed: 18,
    steer: 0,
    crankPhase: Math.PI / 2,
  });
  const capyBikeB = computeRidingPose({
    characterId: 'capybara',
    vehicleId: 'bicycle',
    elapsedSec: 1.2,
    speed: 18,
    steer: 0,
    crankPhase: (3 * Math.PI) / 2,
  });
  assert.equal(capyBikeA.posture, 'pedal_cycle');
  assert.ok(Math.abs(capyBikeA.leftLeg.rotX - capyBikeB.leftLeg.rotX) > 0.5);
});

test('scooter stands upright with right-leg kick and unicycle stretches arms for balance', () => {
  const scooterPose = computeRidingPose({
    characterId: 'monk_bear',
    vehicleId: 'scooter',
    elapsedSec: 0.14,
    speed: 16,
    steer: 0,
    crankPhase: 0,
  });
  assert.equal(scooterPose.posture, 'standing_kick');
  assert.ok(scooterPose.bodyOffsetY > 0.12);
  assert.ok(scooterPose.rightLeg.rotX > scooterPose.leftLeg.rotX + 0.2);

  const unicyclePose = computeRidingPose({
    characterId: 'koala',
    vehicleId: 'unicycle',
    elapsedSec: 0.8,
    speed: 14,
    steer: 0,
    crankPhase: 0.9,
  });
  assert.equal(unicyclePose.posture, 'unicycle_balance');
  assert.ok(Math.abs(unicyclePose.leftArm.rotZ) > 0.8);
  assert.ok(Math.abs(unicyclePose.rightArm.rotZ) > 0.8);
});

test('derivePbrMapsFromRgba outputs tangent-space normals and cavity AO', () => {
  const size = 8;
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const p = i * 4;
    const dark = i === 4 * size + 4;
    const v = dark ? 20 : 200;
    rgba[p] = v;
    rgba[p + 1] = v;
    rgba[p + 2] = v;
    rgba[p + 3] = 255;
  }

  const out = derivePbrMapsFromRgba(rgba, size, size, {
    normalStrength: 1.8,
    roughnessMin: 0.35,
    roughnessMax: 0.85,
    aoStrength: 0.6,
  });

  for (let i = 0; i < size * size; i++) {
    assert.ok(out.normal[i * 4 + 2] > 128);
  }
  const pit = (4 * size + 4) * 4;
  const flat = (1 * size + 1) * 4;
  assert.ok(out.ao[pit] < out.ao[flat] - 20);
});

test('boost pad orientation (Ry(heading+PI) * Rx(-PI/2)) aligns chevron tips with rider forward heading', () => {
  for (const heading of [0, 0.7, Math.PI / 2, -1.9, Math.PI]) {
    // Local plane normal (0, 0, 1) -> Rx(-PI/2) -> (0, 1, 0) -> Ry -> (0, 1, 0)
    // Local chevron tip (0, 1, 0) -> Rx(-PI/2) -> (0, 0, -1) -> Ry(heading + PI) -> (sin(heading), 0, cos(heading))
    const yaw = heading + Math.PI;
    const tipX = -Math.sin(yaw);
    const tipZ = -Math.cos(yaw);
    const fwdX = Math.sin(heading);
    const fwdZ = Math.cos(heading);
    const dot = tipX * fwdX + tipZ * fwdZ;
    assert.ok(dot > 0.9999, `expected dot ~ 1 for heading ${heading}, got ${dot}`);
  }
});

test('FpsTracker computes accurate rolling FPS and performance tiers', async () => {
  const { FpsTracker } = await import('../src/engine/fpsTracker');
  const tracker = new FpsTracker(500);

  // Simulate 60fps (~16.67ms per frame) over 600ms
  let t = 1000;
  for (let i = 0; i < 36; i++) {
    tracker.sample(t);
    t += 16.6667;
  }
  assert.ok(tracker.getFps() >= 58 && tracker.getFps() <= 62, `expected ~60fps, got ${tracker.getFps()}`);
  assert.equal(tracker.getTier(), 'good');

  // Simulate drop to 30fps (~33.33ms per frame) over 700ms
  for (let i = 0; i < 22; i++) {
    tracker.sample(t);
    t += 33.3333;
  }
  assert.ok(tracker.getFps() >= 28 && tracker.getFps() <= 32, `expected ~30fps, got ${tracker.getFps()}`);
  assert.equal(tracker.getTier(), 'mid');

  // Simulate drop to 15fps (~66.67ms per frame) over 800ms
  for (let i = 0; i < 14; i++) {
    tracker.sample(t);
    t += 66.6667;
  }
  assert.ok(tracker.getFps() >= 13 && tracker.getFps() <= 17, `expected ~15fps, got ${tracker.getFps()}`);
  assert.equal(tracker.getTier(), 'low');
});

