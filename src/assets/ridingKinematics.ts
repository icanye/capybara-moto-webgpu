import type { CharacterId, VehicleId } from '../types';

export type RidingPostureType =
  | 'sport_tuck'
  | 'bucket_seat'
  | 'standing_kick'
  | 'wiggle_twist'
  | 'pedal_cycle'
  | 'unicycle_balance';

export interface RidingKinematicsInput {
  characterId: CharacterId;
  vehicleId: VehicleId;
  elapsedSec: number;
  speed: number;
  steer: number;
  crankPhase: number;
  throttle?: number;
}

export interface LimbPose {
  rotX: number;
  rotY: number;
  rotZ: number;
  offsetY: number;
  offsetZ: number;
}

export interface RidingPoseOutput {
  posture: RidingPostureType;
  bodyOffsetY: number;
  bodyOffsetZ: number;
  bodyRotX: number;
  bodyRotY: number;
  bodyRotZ: number;
  torsoScaleX: number;
  torsoScaleY: number;
  torsoScaleZ: number;
  headRotX: number;
  headRotY: number;
  headRotZ: number;
  neckRotX: number;
  neckRotY: number;
  leftArm: LimbPose;
  rightArm: LimbPose;
  leftWing: LimbPose;
  rightWing: LimbPose;
  leftLeg: LimbPose;
  rightLeg: LimbPose;
  blinkAmount: number;
  breath: number;
}

const ZERO_LIMB: LimbPose = { rotX: 0, rotY: 0, rotZ: 0, offsetY: 0, offsetZ: 0 };

function makeLimb(
  rotX = 0,
  rotY = 0,
  rotZ = 0,
  offsetY = 0,
  offsetZ = 0
): LimbPose {
  return { rotX, rotY, rotZ, offsetY, offsetZ };
}

export function getPostureForVehicle(vehicleId: VehicleId): RidingPostureType {
  switch (vehicleId) {
    case 'motorcycle':
      return 'sport_tuck';
    case 'sports_car':
      return 'bucket_seat';
    case 'scooter':
      return 'standing_kick';
    case 'twist_car':
      return 'wiggle_twist';
    case 'bicycle':
      return 'pedal_cycle';
    case 'unicycle':
      return 'unicycle_balance';
  }
}

/**
 * Pure articulated riding kinematics solver for all 5 characters × 6 vehicles.
 * Guarantees each vehicle drives mechanically authentic posture and limb locomotion:
 * - motorcycle: forward aero crouch, throttle wrist twist, legs tucked steadily on rearsets
 * - sports_car: low bucket seat, steering wheel counter-rotation, extended legs with throttle press
 * - scooter: elevated standing deck stance, tall T-bar grip, left planted + right periodic kick-push
 * - twist_car: rhythmic torso yaw/roll wiggle + alternating butterfly handlebar oscillation
 * - bicycle: road-cycling crouch + 180-deg circular crank-locked pedaling for ALL 5 characters
 * - unicycle: upright tightrope balance with outstretched arms/wings + compact circular pedaling
 */
export function computeRidingPose(input: RidingKinematicsInput): RidingPoseOutput {
  const { characterId, vehicleId, elapsedSec, speed, steer, crankPhase } = input;
  const absSpeed = Math.abs(speed);
  const speedFactor = Math.min(1, absSpeed / 36);
  const throttle = Math.max(0, Math.min(1, input.throttle ?? speedFactor));
  const posture = getPostureForVehicle(vehicleId);

  const breathPhase = elapsedSec * (2.2 + speedFactor * 1.15);
  const breath = Math.sin(breathPhase);
  const roadBob = Math.sin(elapsedSec * (5.6 + speedFactor * 10.5)) * (0.005 + speedFactor * 0.014);

  // Crisp natural eyelid blink every ~3.9 seconds
  const blinkCycle = ((elapsedSec % 3.9) + 3.9) % 3.9;
  const blinkAmount =
    blinkCycle > 3.72 ? Math.sin(((blinkCycle - 3.72) / 0.18) * Math.PI) : 0;

  let bodyOffsetY = roadBob + breath * 0.006;
  let bodyOffsetZ = 0;
  let bodyRotX = 0.04 + breath * 0.015;
  let bodyRotY = 0;
  let bodyRotZ = -steer * 0.1;

  let headRotX = Math.sin(elapsedSec * 2.0) * 0.038;
  let headRotY = steer * 0.26 + Math.sin(elapsedSec * 0.9) * 0.07;
  let headRotZ = -steer * 0.08 + Math.sin(elapsedSec * 1.5) * 0.025;
  let neckRotX = breath * 0.02;
  let neckRotY = steer * 0.18;

  let leftArm: LimbPose = { ...ZERO_LIMB };
  let rightArm: LimbPose = { ...ZERO_LIMB };
  let leftWing: LimbPose = { ...ZERO_LIMB };
  let rightWing: LimbPose = { ...ZERO_LIMB };
  let leftLeg: LimbPose = { ...ZERO_LIMB };
  let rightLeg: LimbPose = { ...ZERO_LIMB };

  // Character-specific stance scaling (e.g. towering bear vs compact koala)
  const isAvian = characterId === 'pelican';
  const charLeanBias =
    characterId === 'monk_bear' ? -0.03 : characterId === 'koala' ? 0.04 : 0;

  switch (posture) {
    case 'sport_tuck': {
      // Motorcycle: tucked forward aero crouch, throttle wrist twist, feet steady on rearsets (NO pedaling!)
      const microVib = Math.sin(elapsedSec * 22) * 0.006 * speedFactor;
      bodyOffsetY += -0.02;
      bodyOffsetZ = 0.04;
      bodyRotX = 0.11 + speedFactor * 0.17 + charLeanBias + breath * 0.014;
      bodyRotZ = -steer * 0.15;

      // Counter-lift head slightly to look ahead over windscreen while tucked
      headRotX = -speedFactor * 0.11 + Math.sin(elapsedSec * 2.1) * 0.035;
      neckRotX = -speedFactor * 0.08 + breath * 0.02;

      leftArm = makeLimb(0.06 - steer * 0.14 + breath * 0.02, steer * 0.16, -0.06);
      // Right arm applies subtle throttle twist
      rightArm = makeLimb(
        0.06 + steer * 0.14 + throttle * 0.09 + breath * 0.02,
        steer * 0.16,
        0.06
      );

      // Pelican tucks wings sleekly against sport fairing with subtle wind flutter
      const windRipple = Math.sin(elapsedSec * (5 + speedFactor * 9)) * (0.025 + speedFactor * 0.035);
      leftWing = makeLimb(0.14, 0.08, 0.12 + windRipple);
      rightWing = makeLimb(0.14, -0.08, -0.12 - windRipple);

      // Legs stay steadily bent back on motorcycle rearsets
      leftLeg = makeLimb(0.4 + microVib, 0, -0.07, 0.04, -0.06);
      rightLeg = makeLimb(0.4 - microVib, 0, 0.07, 0.04, -0.06);
      break;
    }

    case 'bucket_seat': {
      // Sports Car: low reclined bucket seat, steering wheel rotation, right-foot throttle press (NO pedaling!)
      bodyOffsetY += -0.06;
      bodyOffsetZ = -0.05;
      bodyRotX = -0.09 - throttle * 0.045 + breath * 0.012;
      // Lateral G-force gently leans driver slightly outward in bucket seat
      bodyRotZ = steer * 0.085;

      headRotX = 0.05 + Math.sin(elapsedSec * 1.8) * 0.03;
      headRotY = steer * 0.3 + Math.sin(elapsedSec * 0.85) * 0.06;
      neckRotX = 0.04;

      // Hands grip round steering wheel and counter-arc as wheel turns
      const wheelTurn = steer * 0.32;
      leftArm = makeLimb(-0.18 - wheelTurn, 0.12 + steer * 0.08, -0.08 + steer * 0.14);
      rightArm = makeLimb(-0.18 + wheelTurn, -0.12 + steer * 0.08, 0.08 + steer * 0.14);

      // Pelican wings fold compactly inside open GT cockpit
      leftWing = makeLimb(0.06, 0.16, 0.08 + breath * 0.025);
      rightWing = makeLimb(0.06, -0.16, -0.08 - breath * 0.025);

      // Legs stretched forward inside footwell; right leg presses accelerator pedal
      leftLeg = makeLimb(-0.82, 0, -0.05, -0.03, 0.08);
      rightLeg = makeLimb(-0.82 - throttle * 0.15, 0, 0.05, -0.03, 0.08 + throttle * 0.03);
      break;
    }

    case 'standing_kick': {
      // Scooter: elevated upright standing posture, tall T-bar grip, left planted + right kick-push!
      const moveWeight = Math.min(1, absSpeed / 5);
      const kickCycle = ((elapsedSec * (1.2 + speedFactor * 0.75)) % 1 + 1) % 1;
      // Kick happens cleanly in the first 48% of each cycle when moving
      let kickStroke = 0;
      let kickLift = 0;
      if (moveWeight > 0.05 && kickCycle < 0.48) {
        const phase = (kickCycle / 0.48) * Math.PI;
        kickStroke = Math.sin(phase) * moveWeight;
        kickLift = Math.sin(phase * 2) * 0.04 * moveWeight;
      }

      bodyOffsetY += 0.2 - kickStroke * 0.045;
      bodyOffsetZ = -0.04;
      bodyRotX = 0.05 + speedFactor * 0.07 + kickStroke * 0.09 + breath * 0.015;
      bodyRotZ = -steer * 0.13 + kickStroke * 0.05;

      headRotX = -0.04 + Math.sin(elapsedSec * 2.2) * 0.035;
      neckRotX = -0.03 + kickStroke * 0.05;

      // Arms elevated forward holding tall scooter handlebar
      leftArm = makeLimb(-0.26 - steer * 0.12, steer * 0.18, -0.04);
      rightArm = makeLimb(-0.26 + steer * 0.12, steer * 0.18, 0.04);

      // Pelican balances slightly with wings during each scooter kick
      leftWing = makeLimb(-0.08, 0.04, 0.24 + kickStroke * 0.22);
      rightWing = makeLimb(-0.08, -0.04, -0.24 - kickStroke * 0.18);

      // Left leg stays planted on deck; right leg kicks backward to propel scooter!
      leftLeg = makeLimb(0.05 + kickStroke * 0.08, 0, -0.04, 0, 0);
      rightLeg = makeLimb(
        -0.08 + kickStroke * 0.78,
        0,
        0.14 + kickStroke * 0.12,
        Math.max(0, kickLift),
        -kickStroke * 0.14
      );
      break;
    }

    case 'wiggle_twist': {
      // Twist Car: low seat, lively rhythmic torso yaw/roll wiggle + alternating handlebar pumping
      const wiggleFreq = 4.2 + speedFactor * 5.2;
      const moveAmp = 0.25 + speedFactor * 0.75;
      const wiggle = Math.sin(elapsedSec * wiggleFreq) * moveAmp;
      const wiggleCos = Math.cos(elapsedSec * wiggleFreq) * moveAmp;

      bodyOffsetY += -0.02 + Math.abs(wiggle) * 0.015;
      bodyOffsetZ = 0.02;
      bodyRotX = 0.09 + breath * 0.018;
      bodyRotY = wiggle * 0.26;
      bodyRotZ = -wiggle * 0.15 - steer * 0.08;

      headRotY = steer * 0.24 - wiggle * 0.12;
      headRotZ = wiggle * 0.08;
      neckRotY = steer * 0.15 - wiggle * 0.08;

      // Alternating push-pull arm oscillation twisting butterfly handlebar
      const twistCmd = wiggle * 0.36 + steer * 0.22;
      leftArm = makeLimb(0.08 - twistCmd * 0.65, twistCmd * 0.45, -0.08 + wiggle * 0.08);
      rightArm = makeLimb(0.08 + twistCmd * 0.65, twistCmd * 0.45, 0.08 + wiggle * 0.08);

      // Pelican wings bounce playfully with wiggle momentum
      leftWing = makeLimb(0.08 + wiggleCos * 0.08, 0, 0.28 + wiggle * 0.18);
      rightWing = makeLimb(0.08 - wiggleCos * 0.08, 0, -0.28 + wiggle * 0.18);

      // Legs stretched forward on footrests, gently swaying with wiggle (NO pedaling!)
      leftLeg = makeLimb(-0.62 + wiggle * 0.08, 0, -0.08 + wiggle * 0.09, -0.01, 0.06);
      rightLeg = makeLimb(-0.62 - wiggle * 0.08, 0, 0.08 + wiggle * 0.09, -0.01, 0.06);
      break;
    }

    case 'pedal_cycle': {
      // Bicycle: forward cycling crouch, crank-locked 180-deg circular pedaling for ALL 5 characters!
      const pedalAmp = 0.24 + speedFactor * 0.34;
      const sinL = Math.sin(crankPhase);
      const cosL = Math.cos(crankPhase);
      const sinR = Math.sin(crankPhase + Math.PI);
      const cosR = Math.cos(crankPhase + Math.PI);

      // Subtle saddle cadence bounce & alternating hip sway
      bodyOffsetY += Math.abs(sinL) * (0.014 + speedFactor * 0.016);
      bodyOffsetZ = 0.03;
      bodyRotX = 0.16 + speedFactor * 0.1 + charLeanBias + Math.cos(crankPhase * 2) * 0.022;
      bodyRotZ = -steer * 0.12 + sinL * (0.035 + speedFactor * 0.03);

      headRotX = -0.06 - Math.sin(crankPhase) * 0.035;
      neckRotX = Math.sin(crankPhase) * (0.045 + speedFactor * 0.05);

      // Arms reach down onto bicycle handlebars with subtle cadence pump
      leftArm = makeLimb(0.14 - steer * 0.12 - sinL * 0.045, steer * 0.16, -0.04);
      rightArm = makeLimb(0.14 + steer * 0.12 + sinL * 0.045, steer * 0.16, 0.04);

      // Pelican glides & rhythmically flaps wings over golden coast ("追着落日蹬" spirit!)
      const glideFlap = Math.sin(crankPhase * 0.65) * (0.14 + speedFactor * 0.24);
      leftWing = makeLimb(Math.cos(crankPhase * 0.65) * 0.08, 0, 0.28 + glideFlap);
      rightWing = makeLimb(Math.cos(crankPhase * 0.65) * 0.08, 0, -0.28 - glideFlap);

      // True 180-deg circular pedal stroke locked to bicycle crankset
      const orbitR = 0.05 + speedFactor * 0.028;
      leftLeg = makeLimb(-0.24 + sinL * pedalAmp, 0, -0.04, -0.055 + cosL * orbitR, sinL * orbitR);
      rightLeg = makeLimb(-0.24 + sinR * pedalAmp, 0, 0.04, -0.055 + cosR * orbitR, sinR * orbitR);
      break;
    }

    case 'unicycle_balance': {
      // Unicycle: upright tightrope balance, arms/wings outstretched waving (NO handlebar!), compact pedaling!
      const balanceFreq = 3.8 + speedFactor * 2.4;
      const balanceRoll = Math.sin(elapsedSec * balanceFreq) * (0.09 + speedFactor * 0.05);
      const balancePitch = Math.cos(elapsedSec * balanceFreq * 0.8) * 0.045;
      const pedalAmp = 0.22 + speedFactor * 0.3;
      const sinL = Math.sin(crankPhase);
      const cosL = Math.cos(crankPhase);
      const sinR = Math.sin(crankPhase + Math.PI);
      const cosR = Math.cos(crankPhase + Math.PI);

      bodyOffsetY += 0.02 + Math.abs(sinL) * 0.018;
      bodyOffsetZ = -0.01;
      bodyRotX = 0.02 + balancePitch + breath * 0.015;
      bodyRotZ = balanceRoll - steer * 0.12;

      headRotX = -balancePitch * 0.6;
      headRotZ = -balanceRoll * 0.7;
      neckRotX = -balancePitch * 0.5;

      // Arms spread wide laterally waving dynamically for tightrope balance!
      const waveL = Math.sin(elapsedSec * balanceFreq) * 0.28;
      const waveR = Math.sin(elapsedSec * balanceFreq + 0.6) * 0.28;
      leftArm = makeLimb(-0.12 + waveL * 0.3, -0.78, -1.16 - waveL);
      rightArm = makeLimb(-0.12 - waveR * 0.3, 0.78, 1.16 + waveR);

      // Pelican spreads wings wide like a tightrope walker!
      leftWing = makeLimb(0.05, 0.15, 0.92 + waveL * 0.85);
      rightWing = makeLimb(0.05, -0.15, -0.92 - waveR * 0.85);

      // Compact vertical circular pedaling centered directly under unicycle saddle
      const orbitR = 0.038 + speedFactor * 0.02;
      leftLeg = makeLimb(-0.16 + sinL * pedalAmp, 0, -0.03, cosL * orbitR, sinL * orbitR * 0.85);
      rightLeg = makeLimb(-0.16 + sinR * pedalAmp, 0, 0.03, cosR * orbitR, sinR * orbitR * 0.85);
      break;
    }
  }

  // Expressive species-specific head nuances layered cleanly on top
  if (characterId === 'kun_toy') {
    headRotZ += Math.sin(elapsedSec * 5.8) * 0.045;
  } else if (isAvian) {
    headRotX -= neckRotX * 0.45;
  }

  return {
    posture,
    bodyOffsetY,
    bodyOffsetZ,
    bodyRotX,
    bodyRotY,
    bodyRotZ,
    torsoScaleX: 1 + breath * 0.022,
    torsoScaleY: 1 + breath * 0.016,
    torsoScaleZ: 1 + breath * 0.025,
    headRotX,
    headRotY,
    headRotZ,
    neckRotX,
    neckRotY,
    leftArm,
    rightArm,
    leftWing,
    rightWing,
    leftLeg,
    rightLeg,
    blinkAmount,
    breath,
  };
}
