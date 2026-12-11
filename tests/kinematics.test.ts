import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CharacterFactory } from '../src/assets/CharacterFactory';
import { PbrTextureFactory } from '../src/assets/PbrTextureFactory';
import { VehicleFactory } from '../src/assets/VehicleFactory';
import { derivePbrMapsFromRgba } from '../src/assets/pbrDerive';
import { computeRidingPose, getPostureForVehicle } from '../src/assets/ridingKinematics';
import { CHARACTERS, VEHICLES } from '../src/config/catalog';
import type { CharacterId, VehicleId } from '../src/types';

describe('Vehicle-aware riding kinematics (5 characters x 6 vehicles)', () => {
  const charIds: CharacterId[] = CHARACTERS.map((c) => c.id);
  const vehIds: VehicleId[] = VEHICLES.map((v) => v.id);

  it('produces finite, distinct vehicle-specific postures across all 30 combinations', () => {
    for (const characterId of charIds) {
      const posturesSeen = new Set<string>();
      for (const vehicleId of vehIds) {
        const pose = computeRidingPose({
          characterId,
          vehicleId,
          elapsedSec: 1.25,
          speed: 22,
          steer: 0.35,
          crankPhase: 1.4,
          throttle: 0.8,
        });
        expect(pose.posture).toBe(getPostureForVehicle(vehicleId));
        posturesSeen.add(pose.posture);
        expect(Number.isFinite(pose.bodyOffsetY)).toBe(true);
        expect(Number.isFinite(pose.bodyRotX)).toBe(true);
        expect(Number.isFinite(pose.leftLeg.rotX)).toBe(true);
        expect(Number.isFinite(pose.rightLeg.rotX)).toBe(true);
        expect(Number.isFinite(pose.leftArm.rotZ)).toBe(true);
        expect(Number.isFinite(pose.rightArm.rotZ)).toBe(true);
      }
      expect(posturesSeen.size).toBe(6);
    }
  });

  it('keeps motorcycle legs steady on rearsets regardless of crankPhase (no pedaling)', () => {
    for (const characterId of charIds) {
      const p1 = computeRidingPose({
        characterId,
        vehicleId: 'motorcycle',
        elapsedSec: 1.0,
        speed: 28,
        steer: 0,
        crankPhase: 0,
      });
      const p2 = computeRidingPose({
        characterId,
        vehicleId: 'motorcycle',
        elapsedSec: 1.0,
        speed: 28,
        steer: 0,
        crankPhase: Math.PI,
      });
      expect(p1.posture).toBe('sport_tuck');
      expect(p1.leftLeg.rotX).toBeCloseTo(p2.leftLeg.rotX, 5);
      expect(p1.rightLeg.rotX).toBeCloseTo(p2.rightLeg.rotX, 5);
      expect(p1.bodyRotX).toBeGreaterThan(0.15);
    }
  });

  it('drives 180-deg out-of-phase pedaling on bicycle for ALL 5 characters', () => {
    for (const characterId of charIds) {
      const a = computeRidingPose({
        characterId,
        vehicleId: 'bicycle',
        elapsedSec: 2.0,
        speed: 18,
        steer: 0,
        crankPhase: Math.PI / 2,
      });
      const b = computeRidingPose({
        characterId,
        vehicleId: 'bicycle',
        elapsedSec: 2.0,
        speed: 18,
        steer: 0,
        crankPhase: (3 * Math.PI) / 2,
      });
      expect(a.posture).toBe('pedal_cycle');
      // Opposite legs are out of phase at pi/2
      expect(a.leftLeg.rotX).toBeGreaterThan(a.rightLeg.rotX + 0.4);
      // Half crank later, left and right swap
      expect(b.rightLeg.rotX).toBeGreaterThan(b.leftLeg.rotX + 0.4);
    }
  });

  it('elevates torso and performs asymmetric right-leg kick on scooter', () => {
    const kickPose = computeRidingPose({
      characterId: 'monk_bear',
      vehicleId: 'scooter',
      elapsedSec: 0.14,
      speed: 18,
      steer: 0,
      crankPhase: 0,
    });
    expect(kickPose.posture).toBe('standing_kick');
    expect(kickPose.bodyOffsetY).toBeGreaterThan(0.12);
    expect(kickPose.rightLeg.rotX).toBeGreaterThan(kickPose.leftLeg.rotX + 0.2);
  });

  it('stretches arms/wings laterally for tightrope balance on unicycle', () => {
    const capyUni = computeRidingPose({
      characterId: 'capybara',
      vehicleId: 'unicycle',
      elapsedSec: 1.5,
      speed: 14,
      steer: 0,
      crankPhase: 1.2,
    });
    expect(capyUni.posture).toBe('unicycle_balance');
    expect(Math.abs(capyUni.leftArm.rotZ)).toBeGreaterThan(0.8);
    expect(Math.abs(capyUni.rightArm.rotZ)).toBeGreaterThan(0.8);

    const pelicanUni = computeRidingPose({
      characterId: 'pelican',
      vehicleId: 'unicycle',
      elapsedSec: 1.5,
      speed: 14,
      steer: 0,
      crankPhase: 1.2,
    });
    expect(Math.abs(pelicanUni.leftWing.rotZ)).toBeGreaterThan(0.6);
  });

  it('reclines in sports_car bucket seat and presses right leg with throttle', () => {
    const idle = computeRidingPose({
      characterId: 'kun_toy',
      vehicleId: 'sports_car',
      elapsedSec: 1.0,
      speed: 10,
      steer: 0.5,
      crankPhase: 0,
      throttle: 0,
    });
    const full = computeRidingPose({
      characterId: 'kun_toy',
      vehicleId: 'sports_car',
      elapsedSec: 1.0,
      speed: 30,
      steer: 0.5,
      crankPhase: 0,
      throttle: 1,
    });
    expect(full.posture).toBe('bucket_seat');
    expect(full.bodyRotX).toBeLessThan(0);
    expect(full.rightLeg.rotX).toBeLessThan(idle.rightLeg.rotX - 0.1);
    expect(full.leftArm.rotX).not.toBeCloseTo(full.rightArm.rotX, 2);
  });

  it('oscillates torso yaw and handlebars rhythmically on twist_car', () => {
    let maxYawDiff = 0;
    for (let t = 0; t < 1.2; t += 0.1) {
      const p = computeRidingPose({
        characterId: 'koala',
        vehicleId: 'twist_car',
        elapsedSec: t,
        speed: 16,
        steer: 0,
        crankPhase: 0,
      });
      maxYawDiff = Math.max(maxYawDiff, Math.abs(p.bodyRotY));
    }
    expect(maxYawDiff).toBeGreaterThan(0.12);
  });
});

describe('CharacterFactory & VehicleFactory articulated rig linkage', () => {
  it('equips ALL 5 characters with articulated legs and responds to vehicleId', () => {
    const pbr = new PbrTextureFactory(32);
    const factory = new CharacterFactory(pbr);

    for (const cfg of CHARACTERS) {
      const { root } = factory.create(cfg.id);
      const rig = root.userData.animParts as Record<string, THREE.Object3D | undefined>;
      expect(rig.leftLeg).toBeDefined();
      expect(rig.rightLeg).toBeDefined();

      // Pelican on motorcycle must NOT pedal when crankPhase flips
      factory.updateAnimation(root, 1.0, 26, 0, 'motorcycle', 0.2, 0.8);
      const motoLeftRot = rig.leftLeg!.rotation.x;
      expect(root.userData.activePosture).toBe('sport_tuck');
      factory.updateAnimation(root, 1.0, 26, 0, 'motorcycle', 0.2 + Math.PI, 0.8);
      expect(rig.leftLeg!.rotation.x).toBeCloseTo(motoLeftRot, 4);

      // Every character on bicycle MUST pedal when crankPhase flips
      factory.updateAnimation(root, 1.0, 18, 0, 'bicycle', Math.PI / 2, 0.6);
      const bikeLeftA = rig.leftLeg!.rotation.x;
      expect(root.userData.activePosture).toBe('pedal_cycle');
      factory.updateAnimation(root, 1.0, 18, 0, 'bicycle', (3 * Math.PI) / 2, 0.6);
      const bikeLeftB = rig.leftLeg!.rotation.x;
      expect(Math.abs(bikeLeftA - bikeLeftB)).toBeGreaterThan(0.4);
    }

    pbr.dispose();
  });

  it('animates sports_car steering wheel and tracks crankPhase on bicycle & unicycle', () => {
    const pbr = new PbrTextureFactory(32);
    const vf = new VehicleFactory(pbr);

    const car = vf.create('sports_car').root;
    vf.updateAnimation(car, 0.05, 20, 0.6);
    const wheel = car.userData.steeringWheel as THREE.Object3D | undefined;
    expect(wheel).toBeDefined();
    expect(Math.abs(wheel!.rotation.z)).toBeGreaterThan(0.4);

    const uni = vf.create('unicycle').root;
    vf.updateAnimation(uni, 0.2, 14, 0);
    expect(uni.userData.crankset).toBeDefined();
    expect(Number(uni.userData.crankPhase)).toBeGreaterThan(0.5);

    const bike = vf.create('bicycle').root;
    vf.updateAnimation(bike, 0.2, 16, 0);
    expect(bike.userData.crankset).toBeDefined();
    expect(Number(bike.userData.crankPhase)).toBeGreaterThan(0.5);

    pbr.dispose();
  });
});

describe('Photorealistic PBR map derivation (derivePbrMapsFromRgba)', () => {
  it('generates valid +Z tangent normals, bounded roughness, and darker cavity AO in crevices', () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    // Flat bright surface with a recessed dark pit at (8, 8)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const isPit = x === 8 && y === 8;
        const v = isPit ? 24 : 210;
        rgba[p] = v;
        rgba[p + 1] = v;
        rgba[p + 2] = v;
        rgba[p + 3] = 255;
      }
    }

    const derived = derivePbrMapsFromRgba(rgba, w, h, {
      normalStrength: 1.8,
      roughnessMin: 0.4,
      roughnessMax: 0.9,
      aoStrength: 0.65,
    });

    expect(derived.normal.length).toBe(w * h * 4);
    expect(derived.roughness.length).toBe(w * h * 4);
    expect(derived.ao.length).toBe(w * h * 4);

    // Every normal must point in the +Z hemisphere (B > 128)
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      expect(derived.normal[p + 2]).toBeGreaterThan(128);
      // Roughness bounded within [0.4, 0.9] -> [101, 231]
      expect(derived.roughness[p]).toBeGreaterThanOrEqual(100);
      expect(derived.roughness[p]).toBeLessThanOrEqual(232);
    }

    // Slope pixels adjacent to the dark pit must tilt away from flat (128, 128)
    const rightOfPit = (8 * w + 9) * 4;
    expect(Math.abs(derived.normal[rightOfPit] - 128)).toBeGreaterThan(10);

    // Dark pit must receive darker cavity AO than flat surroundings
    const pitIdx = (8 * w + 8) * 4;
    const flatIdx = (2 * w + 2) * 4;
    expect(derived.ao[pitIdx]).toBeLessThan(derived.ao[flatIdx] - 25);
  });
});
