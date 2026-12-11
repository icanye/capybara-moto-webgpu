import * as THREE from 'three';
import { getVehicleConfig } from '../config/catalog';
import {
  createBeveledPlate,
  createRoundedRectShape,
  createSculptedLathe,
  ensureCleanNormals,
} from '../engine/geometryUtils';
import type { VehicleId } from '../types';
import { PbrTextureFactory } from './PbrTextureFactory';

export interface VehicleBuildResult {
  root: THREE.Group;
  vehicleId: VehicleId;
  seatSocket: THREE.Object3D;
  handlebarSocket: THREE.Object3D;
  wheels: THREE.Object3D[];
}

/**
 * Builds 6 AAA multi-part mechanical vehicles:
 * - Ninja-400 inspired angular multi-panel Superbike with split Y-spoke hollow alloy wheels,
 *   drilled petal brake rotors, twin LED projector headlights, wing mirrors, trellis frame,
 *   gold anodized inverted forks, monoshock rear swingarm, and upswept muffler
 * - Open-Top GT Sports Car, CNC Kick Scooter, Wiggle Twist Car, Spoked Road Bicycle w/ Pennant,
 *   and Stunt Unicycle — all with live suspension heave, accel squat, and steering kinematics.
 */
export class VehicleFactory {
  private readonly pbr: PbrTextureFactory;

  constructor(pbr: PbrTextureFactory) {
    this.pbr = pbr;
  }

  public create(vehicleId: VehicleId, paintOverrideHex?: number): VehicleBuildResult {
    const config = getVehicleConfig(vehicleId);
    const paintHex = paintOverrideHex ?? config.paintColor;

    const root = new THREE.Group();
    root.name = `Vehicle_${vehicleId}`;

    const chassis = new THREE.Group();
    chassis.name = 'VehicleChassis';
    root.add(chassis);

    const wheels: THREE.Object3D[] = [];
    let crankset: THREE.Object3D | null = null;
    let steeringGroup: THREE.Object3D | null = null;
    let steeringWheel: THREE.Object3D | null = null;
    let pennantFlag: THREE.Object3D | null = null;

    switch (vehicleId) {
      case 'motorcycle':
        ({ steeringGroup } = this.buildMotorcycle(chassis, paintHex, config.accentColor, wheels));
        break;
      case 'sports_car':
        ({ steeringWheel } = this.buildSportsCar(chassis, paintHex, config.accentColor, wheels));
        break;
      case 'scooter':
        ({ steeringGroup } = this.buildScooter(chassis, paintHex, config.accentColor, wheels));
        break;
      case 'twist_car':
        ({ steeringGroup } = this.buildTwistCar(chassis, paintHex, config.accentColor, wheels));
        break;
      case 'bicycle':
        ({ crankset, steeringGroup, pennantFlag } = this.buildBicycle(
          chassis,
          paintHex,
          config.accentColor,
          wheels
        ));
        break;
      case 'unicycle':
        ({ crankset } = this.buildUnicycle(chassis, paintHex, config.accentColor, wheels));
        break;
    }

    // Soft radial contact shadow disc grounded cleanly beneath tires
    const shadowSize: Record<VehicleId, [number, number]> = {
      motorcycle: [1.35, 2.65],
      sports_car: [2.45, 3.85],
      scooter: [0.88, 1.72],
      twist_car: [1.05, 1.58],
      bicycle: [0.92, 2.2],
      unicycle: [0.82, 1.05],
    };
    const [sw, sl] = shadowSize[vehicleId];
    const shadowTex = this.pbr.getContactShadowTexture();
    const shadowMat = new THREE.MeshBasicMaterial({
      name: `${vehicleId}_ContactShadow`,
      color: 0x05070c,
      map: shadowTex ?? null,
      transparent: true,
      opacity: shadowTex ? 0.84 : 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const shadowDisc = new THREE.Mesh(new THREE.PlaneGeometry(sw, sl), shadowMat);
    shadowDisc.name = 'ContactShadowDisc';
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.018;
    root.add(shadowDisc);

    // Unified attachment sockets for any character
    const seatSocket = new THREE.Object3D();
    seatSocket.name = 'Socket_Seat';
    seatSocket.position.set(...config.seatOffset);
    chassis.add(seatSocket);

    const handlebarSocket = new THREE.Object3D();
    handlebarSocket.name = 'Socket_Handlebar';
    handlebarSocket.position.set(...config.handlebarOffset);
    chassis.add(handlebarSocket);

    root.userData.vehicleId = vehicleId;
    root.userData.chassis = chassis;
    root.userData.wheels = wheels;
    root.userData.crankset = crankset;
    root.userData.steeringGroup = steeringGroup;
    root.userData.steeringWheel = steeringWheel;
    root.userData.pennantFlag = pennantFlag;
    root.userData.flagPhase = 0;
    root.userData.suspPhase = 0;
    root.userData.wigglePhase = 0;
    root.userData.crankPhase = 0;
    root.userData.wheelPhase = 0;
    root.userData.prevSpeed = 0;
    root.userData.seatSocket = seatSocket;
    root.userData.handlebarSocket = handlebarSocket;

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.name !== 'ContactShadowDisc') {
        ensureCleanNormals(mesh.geometry);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });

    return {
      root,
      vehicleId,
      seatSocket,
      handlebarSocket,
      wheels,
    };
  }

  public updateAnimation(
    root: THREE.Group,
    dt: number,
    speed: number,
    steer: number
  ): void {
    const vehicleId = root.userData.vehicleId as VehicleId | undefined;
    const wheels = (root.userData.wheels as THREE.Object3D[] | undefined) ?? [];
    const wheelSpin = speed * dt * 2.4;
    for (const w of wheels) {
      w.rotation.x += wheelSpin;
    }
    root.userData.wheelPhase = ((root.userData.wheelPhase as number) || 0) + wheelSpin;

    const crankset = root.userData.crankset as THREE.Object3D | null | undefined;
    if (crankset) {
      const crankRatio = vehicleId === 'unicycle' ? 1.0 : 0.72;
      const crankDelta = wheelSpin * crankRatio;
      crankset.rotation.x += crankDelta;
      root.userData.crankPhase = ((root.userData.crankPhase as number) || 0) + crankDelta;
    }

    const speedFactor = Math.min(1, Math.abs(speed) / 36);
    const steeringGroup = root.userData.steeringGroup as THREE.Object3D | null | undefined;
    if (steeringGroup) {
      if (vehicleId === 'twist_car') {
        const wigglePhase =
          ((root.userData.wigglePhase as number) || 0) + dt * (4.2 + speedFactor * 5.2);
        root.userData.wigglePhase = wigglePhase;
        const wiggleOsc = Math.sin(wigglePhase) * (0.14 + speedFactor * 0.34);
        steeringGroup.rotation.y = -steer * 0.36 + wiggleOsc;
      } else {
        steeringGroup.rotation.y = -steer * 0.36;
      }
    }

    const steeringWheel = root.userData.steeringWheel as THREE.Object3D | null | undefined;
    if (steeringWheel) {
      steeringWheel.rotation.z = steer * 1.25;
    }

    // Live suspension heave, engine idle pulse, and acceleration squat / braking dive
    const chassis = root.userData.chassis as THREE.Group | undefined;
    if (chassis) {
      const prevSpeed = (root.userData.prevSpeed as number) ?? speed;
      const accel = dt > 0.0005 ? (speed - prevSpeed) / dt : 0;
      root.userData.prevSpeed = speed;

      const suspPhase = ((root.userData.suspPhase as number) || 0) + dt * (8 + speedFactor * 14);
      root.userData.suspPhase = suspPhase;

      const roadHeave = Math.sin(suspPhase) * (0.004 + speedFactor * 0.012);
      const idleHum = Math.sin(suspPhase * 3.2) * 0.0025;
      chassis.position.y = roadHeave + idleHum;

      const targetPitch = Math.max(-0.065, Math.min(0.065, -accel * 0.0022));
      chassis.rotation.x += (targetPitch - chassis.rotation.x) * Math.min(1, dt * 7);
    }

    const pennantFlag = root.userData.pennantFlag as THREE.Object3D | null | undefined;
    if (pennantFlag) {
      const phase = ((root.userData.flagPhase as number) || 0) + dt * (5 + Math.abs(speed) * 0.45);
      root.userData.flagPhase = phase;
      pennantFlag.rotation.y = Math.sin(phase) * (0.14 + Math.min(0.22, Math.abs(speed) * 0.006));
    }
  }

  /**
   * Builds a true hollow Y-split multi-spoke sport wheel with contoured tire, slim dark alloy
   * rim barrel, crisp Y-spokes, drilled stainless petal brake rotor, and colored caliper.
   */
  private createDetailedWheel(options: {
    radius: number;
    tubeRadius: number;
    tireMat: THREE.Material;
    rimMat: THREE.Material;
    spokeCount: number;
    name: string;
    hasBrakeDisc?: boolean;
    splitYSpokes?: boolean;
    rimStripeColor?: number;
  }): THREE.Group {
    const { radius, tubeRadius, tireMat, rimMat, spokeCount, name } = options;
    const wheel = new THREE.Group();
    wheel.name = name;

    // Sport profiled vulcanized tire
    const tire = new THREE.Mesh(
      new THREE.TorusGeometry(radius, tubeRadius, 20, 40),
      tireMat
    );
    tire.rotation.y = Math.PI / 2;
    wheel.add(tire);

    // Slim outer alloy rim barrel
    const rimRadius = radius - tubeRadius * 0.72;
    const rimBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(rimRadius, rimRadius, tubeRadius * 1.45, 28, 1, true),
      rimMat
    );
    rimBarrel.rotation.z = Math.PI / 2;
    wheel.add(rimBarrel);

    // Subtle colored racing rim pinstripe if provided (Ninja lime accent!)
    if (options.rimStripeColor !== undefined) {
      const stripeMat = new THREE.MeshStandardMaterial({
        color: options.rimStripeColor,
        roughness: 0.3,
        metalness: 0.2,
      });
      for (const side of [-1, 1]) {
        const stripe = new THREE.Mesh(
          new THREE.TorusGeometry(rimRadius * 0.99, 0.009, 8, 32),
          stripeMat
        );
        stripe.rotation.y = Math.PI / 2;
        stripe.position.x = side * tubeRadius * 0.72;
        wheel.add(stripe);
      }
    }

    // Precision machined center hub
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.16, radius * 0.16, tubeRadius * 1.55, 16),
      rimMat
    );
    hub.rotation.z = Math.PI / 2;
    wheel.add(hub);

    // Split Y-spokes or slim radial spokes
    const spokeLen = rimRadius * 0.94;
    if (options.splitYSpokes) {
      const bladeGeo = new THREE.BoxGeometry(tubeRadius * 0.34, spokeLen, 0.02);
      for (let i = 0; i < spokeCount; i++) {
        const baseA = (i / spokeCount) * Math.PI * 2;
        for (const spread of [-0.14, 0.14]) {
          const a = baseA + spread;
          const spoke = new THREE.Mesh(bladeGeo, rimMat);
          spoke.position.set(
            0,
            Math.cos(a) * (spokeLen * 0.5),
            Math.sin(a) * (spokeLen * 0.5)
          );
          spoke.rotation.x = a;
          wheel.add(spoke);
        }
      }
    } else {
      const spokeGeo = new THREE.BoxGeometry(tubeRadius * 0.32, spokeLen * 2, 0.024);
      for (let i = 0; i < spokeCount; i++) {
        const spoke = new THREE.Mesh(spokeGeo, rimMat);
        spoke.rotation.x = (i / spokeCount) * Math.PI;
        wheel.add(spoke);
      }
    }

    // Ventilated stainless steel petal brake rotor
    if (options.hasBrakeDisc) {
      const rotorMat = new THREE.MeshStandardMaterial({
        name: `${name}_BrakeRotor`,
        color: 0xd0d7e2,
        roughness: 0.28,
        metalness: 0.92,
      });
      const carrierMat = new THREE.MeshStandardMaterial({
        color: 0x262a33,
        roughness: 0.45,
        metalness: 0.72,
      });

      const rotorRing = new THREE.Mesh(
        new THREE.RingGeometry(rimRadius * 0.44, rimRadius * 0.74, 24),
        rotorMat
      );
      rotorRing.rotation.y = Math.PI / 2;
      rotorRing.position.x = tubeRadius * 0.78;
      wheel.add(rotorRing);

      const carrier = new THREE.Mesh(
        new THREE.CylinderGeometry(rimRadius * 0.45, rimRadius * 0.45, 0.014, 14),
        carrierMat
      );
      carrier.rotation.z = Math.PI / 2;
      carrier.position.x = tubeRadius * 0.76;
      wheel.add(carrier);
    }

    return wheel;
  }

  /**
   * AAA Kawasaki Ninja 400-Inspired Sportbike:
   * - Angular aggressive nose fairing with recessed twin LED headlights & racing windscreen
   * - Dual aerodynamic wing mirrors on slim stalks + cockpit digital TFT instrument dash
   * - Layered green & matte-carbon side fairings with recessed engine vents + lower belly pan
   * - Contoured knee-recess fuel tank + stepped two-piece rider & pillion sport saddle
   * - Exposed tubular trellis frame, detailed crankcase/clutch cover, gold inverted front forks,
   *   monoshock swingarm, and upswept angular stainless/carbon exhaust muffler!
   */
  private buildMotorcycle(
    parent: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { steeringGroup: THREE.Group } {
    // Primary clearcoat paint — keeps exact material name 'Moto_ClearcoatPaint' for tests/io.test.ts!
    const paintMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'Moto_ClearcoatPaint',
      colorHex: paintHex,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    });
    const matteBlackMat = new THREE.MeshStandardMaterial({
      name: 'Moto_MatteFairingBlack',
      color: 0x181b21,
      roughness: 0.52,
      metalness: 0.22,
    });
    const carbonMat = this.pbr.createPhysicalMaterial('carbon_fiber', {
      name: 'Moto_CarbonTrim',
    });
    const darkAlloyRimMat = new THREE.MeshStandardMaterial({
      name: 'Moto_AlloyRim',
      color: 0x1d2028,
      roughness: 0.28,
      metalness: 0.84,
    });
    const stainlessMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Moto_ExhaustMetal',
      colorHex: 0xd4dbe4,
      roughness: 0.22,
      metalness: 0.92,
    });
    const engineMat = new THREE.MeshStandardMaterial({
      name: 'Moto_EngineBlock',
      color: 0x262b34,
      roughness: 0.44,
      metalness: 0.78,
    });
    const goldForkMat = new THREE.MeshPhysicalMaterial({
      name: 'Moto_GoldFork',
      color: accentHex,
      roughness: 0.16,
      metalness: 0.92,
      clearcoat: 0.45,
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'Moto_Tire',
    });
    const seatLeatherMat = new THREE.MeshStandardMaterial({
      name: 'Moto_SportSeat',
      color: 0x191b20,
      roughness: 0.76,
      metalness: 0.04,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      name: 'Moto_Windscreen',
      color: 0x162438,
      roughness: 0.05,
      metalness: 0.1,
      transparent: true,
      opacity: 0.52,
      clearcoat: 1.0,
    });
    const headlightMat = new THREE.MeshStandardMaterial({
      name: 'Moto_Headlight',
      color: 0xffffff,
      emissive: 0xe6f4ff,
      emissiveIntensity: 3.4,
      roughness: 0.08,
    });
    const taillightMat = new THREE.MeshStandardMaterial({
      name: 'Moto_Taillight',
      color: 0xff1e3c,
      emissive: 0xff1232,
      emissiveIntensity: 2.8,
      roughness: 0.16,
    });
    const caliperMat = new THREE.MeshStandardMaterial({
      name: 'Moto_BrakeCaliper',
      color: 0xc9a038,
      roughness: 0.3,
      metalness: 0.78,
    });
    const dashGlowMat = new THREE.MeshStandardMaterial({
      name: 'Moto_DigitalDash',
      color: 0x1e3a5f,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    const redAccentMat = new THREE.MeshStandardMaterial({
      name: 'Moto_RacingStripe',
      color: 0xe62436,
      roughness: 0.32,
      metalness: 0.2,
    });

    // 1. Hollow 5-Split Y-Spoke Sport Wheels with Ninja Lime Rim Pinstripe & Petal Rotors
    const frontWheel = this.createDetailedWheel({
      radius: 0.34,
      tubeRadius: 0.095,
      tireMat,
      rimMat: darkAlloyRimMat,
      spokeCount: 5,
      splitYSpokes: true,
      rimStripeColor: paintHex,
      name: 'Moto_FrontWheel',
      hasBrakeDisc: true,
    });
    const rearWheel = this.createDetailedWheel({
      radius: 0.35,
      tubeRadius: 0.125,
      tireMat,
      rimMat: darkAlloyRimMat,
      spokeCount: 5,
      splitYSpokes: true,
      rimStripeColor: paintHex,
      name: 'Moto_RearWheel',
      hasBrakeDisc: true,
    });
    rearWheel.position.set(0, 0.44, -0.82);
    parent.add(rearWheel);
    wheels.push(frontWheel, rearWheel);

    // 2. Sculpted Two-Tone Kawasaki Ninja 400 Side Fairings with Exposed Engine Cutout & KRT Graphics
    const upperSideShape = new THREE.Shape();
    upperSideShape.moveTo(0.08, 0.56);
    upperSideShape.lineTo(0.54, 0.54);
    upperSideShape.lineTo(0.86, 0.86);
    upperSideShape.lineTo(1.02, 0.9);
    upperSideShape.lineTo(0.74, 1.04);
    upperSideShape.lineTo(0.28, 0.94);
    upperSideShape.lineTo(-0.08, 0.78);
    upperSideShape.closePath();

    const upperSideGeo = createBeveledPlate(upperSideShape, 0.045, 0.015, 0.015, 2);
    upperSideGeo.rotateY(-Math.PI / 2);

    const bellyPanShape = new THREE.Shape();
    bellyPanShape.moveTo(-0.18, 0.26);
    bellyPanShape.lineTo(0.56, 0.29);
    bellyPanShape.lineTo(0.68, 0.46);
    bellyPanShape.lineTo(0.22, 0.44);
    bellyPanShape.lineTo(-0.24, 0.36);
    bellyPanShape.closePath();
    const bellyPanGeo = createBeveledPlate(bellyPanShape, 0.04, 0.014, 0.014, 2);
    bellyPanGeo.rotateY(-Math.PI / 2);

    const whiteStripeMat = new THREE.MeshStandardMaterial({
      name: 'Moto_WhiteGraphic',
      color: 0xf4f7fb,
      roughness: 0.3,
    });

    for (const side of [-1, 1]) {
      const upperFairing = new THREE.Mesh(upperSideGeo, paintMat);
      upperFairing.position.set(side * 0.235, 0, 0);
      parent.add(upperFairing);

      // Iconic Ninja Matte-Black Upper Nose Side Cowl & Recessed Intake Vent
      const blackCowl = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.21, 0.44), matteBlackMat);
      blackCowl.position.set(side * 0.242, 0.82, 0.56);
      blackCowl.rotation.x = -0.34;
      parent.add(blackCowl);

      // KRT Racing Diagonal Red & White Graphic Stripes
      const redStripe = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.032, 0.52), redAccentMat);
      redStripe.position.set(side * 0.258, 0.73, 0.45);
      redStripe.rotation.x = -0.36;
      parent.add(redStripe);

      const whiteStripe = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.018, 0.44), whiteStripeMat);
      whiteStripe.position.set(side * 0.258, 0.77, 0.48);
      whiteStripe.rotation.x = -0.36;
      parent.add(whiteStripe);

      const belly = new THREE.Mesh(bellyPanGeo, paintMat);
      belly.position.set(side * 0.195, 0, 0);
      parent.add(belly);

      // Lower belly crimson trim
      const bellyRed = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.026, 0.54), redAccentMat);
      bellyRed.position.set(side * 0.22, 0.285, 0.18);
      parent.add(bellyRed);

      // Aggressive micro-winglet on nose fairing
      const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.018, 0.18), carbonMat);
      winglet.position.set(side * 0.28, 0.78, 0.74);
      winglet.rotation.z = side * 0.16;
      parent.add(winglet);
    }

    // 3. Exposed Mechanical Engine Crankcase, Circular Clutch Cover, Finned Cylinder & Steel Trellis Frame
    const crankcase = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.34, 0.54), engineMat);
    crankcase.position.set(0, 0.5, 0.05);
    parent.add(crankcase);

    for (const side of [-1, 1]) {
      const clutchCover = new THREE.Mesh(
        new THREE.CylinderGeometry(0.135, 0.145, 0.08, 20),
        matteBlackMat
      );
      clutchCover.rotation.z = Math.PI / 2;
      clutchCover.position.set(side * 0.21, 0.47, -0.02);
      parent.add(clutchCover);

      const clutchRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.105, 0.012, 8, 20),
        stainlessMat
      );
      clutchRing.rotation.y = Math.PI / 2;
      clutchRing.position.set(side * 0.25, 0.47, -0.02);
      parent.add(clutchRing);

      // Tubular steel trellis frame struts (clearly visible above crankcase!)
      const frameTube1 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.02, 0.02, 0.76, 8),
        matteBlackMat
      );
      frameTube1.rotation.x = 0.88;
      frameTube1.position.set(side * 0.21, 0.76, 0.06);
      parent.add(frameTube1);

      const frameTube2 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.016, 0.016, 0.54, 8),
        matteBlackMat
      );
      frameTube2.rotation.x = -0.62;
      frameTube2.position.set(side * 0.18, 0.68, -0.22);
      parent.add(frameTube2);

      // Rear aluminum swingarm + footpegs
      const swingarm = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.085, 0.66), matteBlackMat);
      swingarm.position.set(side * 0.185, 0.44, -0.48);
      swingarm.rotation.x = 0.08;
      parent.add(swingarm);

      const footpeg = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.12, 8), stainlessMat);
      footpeg.rotation.z = Math.PI / 2;
      footpeg.position.set(side * 0.26, 0.36, -0.24);
      parent.add(footpeg);
    }

    // Rear Monoshock Suspension Spring visible beneath saddle
    const shockSpring = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, 0.28, 12),
      redAccentMat
    );
    shockSpring.position.set(0, 0.58, -0.36);
    shockSpring.rotation.x = 0.55;
    parent.add(shockSpring);

    // 4. Sculpted Muscular Fuel Tank (with knee indents & carbon tank pad)
    const tankGeo = createSculptedLathe(
      [
        [0.01, 0.0],
        [0.16, 0.06],
        [0.24, 0.24],
        [0.22, 0.46],
        [0.12, 0.62],
        [0.01, 0.68],
      ],
      22
    );
    tankGeo.rotateX(Math.PI / 2);
    const fuelTank = new THREE.Mesh(tankGeo, paintMat);
    fuelTank.scale.set(1.06, 0.72, 1.08);
    fuelTank.position.set(0, 0.94, 0.02);
    parent.add(fuelTank);

    const tankPad = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.02, 0.34), carbonMat);
    tankPad.position.set(0, 1.07, 0.16);
    tankPad.rotation.x = 0.22;
    parent.add(tankPad);

    // 5. Stepped Two-Piece Sport Saddle + Aggressive Upswept Tail Cowl + Rear Fender
    const riderSeat = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.075, 0.44), seatLeatherMat);
    riderSeat.position.set(0, 0.84, -0.25);
    riderSeat.rotation.x = -0.06;
    parent.add(riderSeat);

    const pillionCowl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.54), paintMat);
    pillionCowl.position.set(0, 0.96, -0.68);
    pillionCowl.rotation.x = 0.34;
    parent.add(pillionCowl);

    const pillionPad = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.045, 0.32), seatLeatherMat);
    pillionPad.position.set(0, 1.03, -0.64);
    pillionPad.rotation.x = 0.32;
    parent.add(pillionPad);

    const tailLight = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.048, 0.06), taillightMat);
    tailLight.position.set(0, 1.04, -0.94);
    parent.add(tailLight);

    // Sleek rear license hanger & fender strut
    const fenderArm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.36), matteBlackMat);
    fenderArm.position.set(0, 0.88, -1.04);
    fenderArm.rotation.x = -0.65;
    parent.add(fenderArm);

    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.018), matteBlackMat);
    plate.position.set(0, 0.74, -1.16);
    plate.rotation.x = -0.35;
    parent.add(plate);

    // 6. Upswept Angular Sport Exhaust Muffler (Right/Camera-Facing Side -X, with brushed heat shield & carbon cap)
    const exhaustPipe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.5, 10),
      stainlessMat
    );
    exhaustPipe.rotation.x = Math.PI / 2 - 0.25;
    exhaustPipe.position.set(-0.22, 0.36, -0.3);
    parent.add(exhaustPipe);

    const muffler = new THREE.Mesh(
      new THREE.CylinderGeometry(0.072, 0.055, 0.64, 12),
      matteBlackMat
    );
    muffler.rotation.x = Math.PI / 2 - 0.37;
    muffler.scale.set(0.76, 1.0, 1.18);
    muffler.position.set(-0.25, 0.54, -0.76);
    parent.add(muffler);

    const heatShield = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, 0.1, 0.38),
      stainlessMat
    );
    heatShield.rotation.x = -0.37;
    heatShield.position.set(-0.29, 0.48, -0.6);
    parent.add(heatShield);

    const exhaustCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.048, 0.065, 0.1, 12),
      carbonMat
    );
    exhaustCap.rotation.x = Math.PI / 2 - 0.37;
    exhaustCap.position.set(-0.25, 0.65, -1.06);
    parent.add(exhaustCap);

    // 7. Aggressive Swept Front Nose Cowl, Twin LED Headlights, Bubble Windscreen & Dual Wing Mirrors
    const noseCowl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.48), paintMat);
    noseCowl.position.set(0, 0.94, 0.82);
    noseCowl.rotation.x = 0.36;
    parent.add(noseCowl);

    const noseChin = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.09, 0.24), matteBlackMat);
    noseChin.position.set(0, 0.84, 1.0);
    noseChin.rotation.x = 0.25;
    parent.add(noseChin);

    // Twin angled aggressive Ninja LED headlights
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.055, 0.05), headlightMat);
      lamp.position.set(side * 0.135, 0.9, 1.05);
      lamp.rotation.z = side * 0.18;
      lamp.rotation.y = -side * 0.22;
      parent.add(lamp);

      // Dual Aerodynamic Wing Mirrors on slim stalks
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.24, 6), matteBlackMat);
      stalk.position.set(side * 0.22, 1.17, 0.84);
      stalk.rotation.z = -side * 0.68;
      stalk.rotation.x = -0.15;
      parent.add(stalk);

      const mirrorHead = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.065, 0.045), matteBlackMat);
      mirrorHead.position.set(side * 0.34, 1.26, 0.82);
      mirrorHead.rotation.y = side * 0.25;
      parent.add(mirrorHead);
    }

    // Smoked curved racing bubble windscreen + illuminated digital cockpit dash
    const windscreen = new THREE.Mesh(
      new THREE.SphereGeometry(0.26, 18, 12, 0, Math.PI, 0, Math.PI * 0.58),
      glassMat
    );
    windscreen.scale.set(0.95, 1.12, 1.38);
    windscreen.position.set(0, 1.04, 0.72);
    windscreen.rotation.x = -0.35;
    parent.add(windscreen);

    const dashScreen = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.025), dashGlowMat);
    dashScreen.position.set(0, 1.06, 0.68);
    dashScreen.rotation.x = -0.58;
    parent.add(dashScreen);

    // 8. Steering Front Assembly: Gold Inverted Telescopic Forks, Front Fender, Clip-ons & Front Wheel
    const steeringGroup = new THREE.Group();
    steeringGroup.name = 'Moto_SteeringAssembly';
    steeringGroup.position.set(0, 0.44, 0.88);
    parent.add(steeringGroup);

    frontWheel.position.set(0, 0, 0);
    steeringGroup.add(frontWheel);

    // Contoured Ninja lime front mudguard hugging front tire
    const frontFender = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.21, 18, 1, true, -0.75, 1.5),
      paintMat
    );
    frontFender.rotation.z = Math.PI / 2;
    frontFender.rotation.x = -0.25;
    steeringGroup.add(frontFender);

    for (const side of [-1, 1]) {
      const upperFork = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.029, 0.52, 12), goldForkMat);
      upperFork.position.set(side * 0.14, 0.44, -0.14);
      upperFork.rotation.x = -0.34;
      steeringGroup.add(upperFork);

      const lowerStanchion = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.42, 12), stainlessMat);
      lowerStanchion.position.set(side * 0.14, 0.18, -0.05);
      lowerStanchion.rotation.x = -0.34;
      steeringGroup.add(lowerStanchion);

      // Clip-on handlebar + grip + brake/clutch lever
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.26, 10), matteBlackMat);
      grip.rotation.z = Math.PI / 2 + side * 0.12;
      grip.rotation.y = side * 0.18;
      grip.position.set(side * 0.27, 0.64, -0.26);
      steeringGroup.add(grip);

      const lever = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.012, 0.018), stainlessMat);
      lever.position.set(side * 0.29, 0.635, -0.21);
      steeringGroup.add(lever);
    }

    const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.085), caliperMat);
    caliper.position.set(0.135, -0.04, -0.18);
    steeringGroup.add(caliper);

    return { steeringGroup };
  }

  private buildSportsCar(
    parent: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { steeringWheel: THREE.Group } {
    const paintMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'SportsCar_ClearcoatPaint',
      colorHex: paintHex,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    });
    const carbonMat = this.pbr.createPhysicalMaterial('carbon_fiber', {
      name: 'SportsCar_CarbonAero',
      colorHex: accentHex,
    });
    const alloyMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'SportsCar_AlloyRim',
      colorHex: 0xdfe5ee,
      roughness: 0.2,
      metalness: 0.94,
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'SportsCar_Tire',
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      name: 'SportsCar_Windshield',
      color: 0x16263a,
      roughness: 0.05,
      transparent: true,
      opacity: 0.45,
      clearcoat: 1.0,
    });
    const interiorMat = new THREE.MeshStandardMaterial({
      name: 'SportsCar_Cockpit',
      color: 0x161922,
      roughness: 0.85,
    });
    const headlightMat = new THREE.MeshStandardMaterial({
      name: 'SportsCar_Headlight',
      color: 0xffffff,
      emissive: 0xdff2ff,
      emissiveIntensity: 3.0,
    });
    const tailLedMat = new THREE.MeshStandardMaterial({
      name: 'SportsCar_TailLED',
      color: 0xff1f44,
      emissive: 0xff0d33,
      emissiveIntensity: 2.6,
    });

    const bodyShape = createRoundedRectShape(1.92, 3.25, 0.34);
    const bodyGeo = createBeveledPlate(bodyShape, 0.38, 0.09, 0.09, 3);
    bodyGeo.rotateX(Math.PI / 2);
    const body = new THREE.Mesh(bodyGeo, paintMat);
    body.position.set(0, 0.68, 0);
    parent.add(body);

    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.14, 1.24), paintMat);
    hood.position.set(0, 0.72, 0.92);
    hood.rotation.x = 0.1;
    parent.add(hood);

    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.26, 1.38), interiorMat);
    cockpit.position.set(0, 0.68, -0.14);
    parent.add(cockpit);

    const steeringMount = new THREE.Group();
    steeringMount.position.set(0, 0.88, 0.44);
    steeringMount.rotation.x = -0.45;
    parent.add(steeringMount);

    const steeringWheel = new THREE.Group();
    steeringWheel.name = 'SportsCar_SteeringWheel';
    const steeringRim = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.024, 10, 24), carbonMat);
    const spokeHoriz = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.022), alloyMat);
    const spokeVert = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.16, 0.022), alloyMat);
    spokeVert.position.y = -0.08;
    const centerHub = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.032, 12), interiorMat);
    centerHub.rotation.x = Math.PI / 2;
    steeringWheel.add(steeringRim, spokeHoriz, spokeVert, centerHub);
    steeringMount.add(steeringWheel);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.4, 0.05), glassMat);
    windshield.position.set(0, 0.94, 0.56);
    windshield.rotation.x = -0.64;
    parent.add(windshield);

    const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.06, 0.32), carbonMat);
    splitter.position.set(0, 0.28, 1.62);
    parent.add(splitter);

    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.18, 0.22), carbonMat);
    diffuser.position.set(0, 0.32, -1.62);
    parent.add(diffuser);

    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.075, 0.08), headlightMat);
      lamp.position.set(side * 0.64, 0.64, 1.68);
      parent.add(lamp);
    }

    const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.065, 0.06), tailLedMat);
    tailBar.position.set(0, 0.72, -1.68);
    parent.add(tailBar);

    const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.055, 0.34), carbonMat);
    wingBlade.position.set(0, 1.14, -1.52);
    wingBlade.rotation.x = 0.08;
    parent.add(wingBlade);

    for (const side of [-1, 1]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.36, 0.2), carbonMat);
      strut.position.set(side * 0.64, 0.94, -1.5);
      parent.add(strut);

      const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.22, 0.42), paintMat);
      endplate.position.set(side * 0.98, 1.14, -1.52);
      parent.add(endplate);
    }

    const wheelPositions: Array<[number, number, number]> = [
      [-0.98, 0.37, 1.06],
      [0.98, 0.37, 1.06],
      [-0.98, 0.37, -1.06],
      [0.98, 0.37, -1.06],
    ];
    wheelPositions.forEach(([wx, wy, wz], idx) => {
      const w = this.createDetailedWheel({
        radius: 0.29,
        tubeRadius: 0.095,
        tireMat,
        rimMat: alloyMat,
        spokeCount: 5,
        splitYSpokes: true,
        name: `SportsCar_Wheel_${idx + 1}`,
        hasBrakeDisc: true,
      });
      w.position.set(wx, wy, wz);
      parent.add(w);
      wheels.push(w);
    });
    return { steeringWheel };
  }

  private buildScooter(
    parent: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { steeringGroup: THREE.Group } {
    const deckMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'Scooter_DeckPaint',
      colorHex: paintHex,
      clearcoat: 0.85,
    });
    const cncMetalMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Scooter_CNCAluminum',
      colorHex: accentHex,
      roughness: 0.2,
      metalness: 0.92,
    });
    const gripMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'Scooter_Tire',
    });

    const deckShape = createRoundedRectShape(0.32, 1.02, 0.1);
    const deckGeo = createBeveledPlate(deckShape, 0.055, 0.015, 0.015, 2);
    deckGeo.rotateX(Math.PI / 2);
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.position.set(0, 0.22, -0.05);
    parent.add(deck);

    const rearWheel = this.createDetailedWheel({
      radius: 0.145,
      tubeRadius: 0.042,
      tireMat: gripMat,
      rimMat: cncMetalMat,
      spokeCount: 5,
      name: 'Scooter_RearWheel',
    });
    rearWheel.position.set(0, 0.19, -0.58);
    parent.add(rearWheel);

    const steeringGroup = new THREE.Group();
    steeringGroup.name = 'Scooter_SteeringColumn';
    steeringGroup.position.set(0, 0.19, 0.56);
    parent.add(steeringGroup);

    const frontWheel = this.createDetailedWheel({
      radius: 0.145,
      tubeRadius: 0.042,
      tireMat: gripMat,
      rimMat: cncMetalMat,
      spokeCount: 5,
      name: 'Scooter_FrontWheel',
    });
    steeringGroup.add(frontWheel);

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 1.06, 12), cncMetalMat);
    stem.position.set(0, 0.52, -0.09);
    stem.rotation.x = -0.17;
    steeringGroup.add(stem);

    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.58, 12), cncMetalMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 1.02, -0.18);
    steeringGroup.add(bar);

    wheels.push(frontWheel, rearWheel);
    return { steeringGroup };
  }

  private buildTwistCar(
    parent: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { steeringGroup: THREE.Group } {
    const shellMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'TwistCar_ShellPaint',
      colorHex: paintHex,
      clearcoat: 0.92,
    });
    const accentMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'TwistCar_Accent',
      colorHex: accentHex,
      clearcoat: 0.8,
    });
    const puWheelMat = new THREE.MeshPhysicalMaterial({
      name: 'TwistCar_PUWheel',
      color: 0x262a34,
      roughness: 0.32,
      clearcoat: 0.7,
    });

    const capsuleGeo = createSculptedLathe(
      [
        [0.01, 0.0],
        [0.24, 0.08],
        [0.34, 0.35],
        [0.3, 0.78],
        [0.18, 1.06],
        [0.01, 1.15],
      ],
      20
    );
    capsuleGeo.rotateX(Math.PI / 2);
    const body = new THREE.Mesh(capsuleGeo, shellMat);
    body.scale.set(1.02, 0.45, 1.0);
    body.position.set(0, 0.28, -0.58);
    parent.add(body);

    const steeringGroup = new THREE.Group();
    steeringGroup.name = 'TwistCar_Steering';
    steeringGroup.position.set(0, 0.32, 0.35);
    parent.add(steeringGroup);

    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.38, 12), accentMat);
    column.position.set(0, 0.18, 0);
    steeringGroup.add(column);

    const butterfly = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.032, 10, 22), accentMat);
    butterfly.scale.set(1.28, 0.65, 1);
    butterfly.position.set(0, 0.37, 0);
    butterfly.rotation.x = Math.PI / 2 - 0.3;
    steeringGroup.add(butterfly);

    const wheelCoords: Array<[number, number, number]> = [
      [-0.24, 0.11, 0.42],
      [0.24, 0.11, 0.42],
      [-0.3, 0.11, -0.44],
      [0.3, 0.11, -0.44],
    ];
    wheelCoords.forEach(([wx, wy, wz], idx) => {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 16), puWheelMat);
      w.name = `TwistCar_Wheel_${idx + 1}`;
      w.rotation.z = Math.PI / 2;
      w.position.set(wx, wy, wz);
      parent.add(w);
      wheels.push(w);
    });

    return { steeringGroup };
  }

  /**
   * Sculpted Road Bicycle inspired by "追着落日蹬":
   * Diamond tubular frame, 12-spoke wheels, crankset & pedals, rear luggage rack,
   * and fluttering crimson triangular pennant flag!
   */
  private buildBicycle(
    parent: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { crankset: THREE.Group; steeringGroup: THREE.Group; pennantFlag: THREE.Group } {
    const frameMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'Bicycle_CarbonFrame',
      colorHex: paintHex,
      clearcoat: 0.9,
    });
    const metalMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Bicycle_Drivetrain',
      colorHex: 0xd0d8e2,
      roughness: 0.22,
      metalness: 0.92,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      name: 'Bicycle_Accent',
      color: accentHex,
      roughness: 0.35,
      metalness: 0.4,
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'Bicycle_Tire',
    });
    const leatherMat = new THREE.MeshStandardMaterial({
      name: 'Bicycle_SaddleLeather',
      color: 0x3a261c,
      roughness: 0.72,
    });
    const flagMat = new THREE.MeshStandardMaterial({
      name: 'Bicycle_RedPennant',
      color: 0xd92638,
      roughness: 0.58,
      side: THREE.DoubleSide,
    });

    const addTube = (p1: THREE.Vector3, p2: THREE.Vector3, radius: number, mat: THREE.Material) => {
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 10), mat);
      mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      parent.add(mesh);
    };

    const bb = new THREE.Vector3(0, 0.38, -0.05);
    const seatTop = new THREE.Vector3(0, 0.88, -0.26);
    const headTop = new THREE.Vector3(0, 0.88, 0.52);
    const headBot = new THREE.Vector3(0, 0.72, 0.56);
    const rearHub = new THREE.Vector3(0, 0.42, -0.78);

    addTube(bb, seatTop, 0.025, frameMat);
    addTube(seatTop, headTop, 0.023, frameMat);
    addTube(bb, headBot, 0.027, frameMat);
    addTube(headBot, headTop, 0.028, frameMat);

    for (const side of [-1, 1]) {
      addTube(
        new THREE.Vector3(side * 0.04, bb.y, bb.z),
        new THREE.Vector3(side * 0.075, rearHub.y, rearHub.z),
        0.014,
        frameMat
      );
      addTube(
        new THREE.Vector3(side * 0.03, seatTop.y - 0.04, seatTop.z),
        new THREE.Vector3(side * 0.075, rearHub.y, rearHub.z),
        0.013,
        frameMat
      );
      addTube(
        new THREE.Vector3(side * 0.075, rearHub.y, rearHub.z),
        new THREE.Vector3(side * 0.09, 0.84, -0.82),
        0.009,
        metalMat
      );
      addTube(
        new THREE.Vector3(side * 0.09, 0.84, -0.34),
        new THREE.Vector3(side * 0.09, 0.84, -0.92),
        0.01,
        metalMat
      );
    }

    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.048, 0.3), leatherMat);
    saddle.position.set(0, 0.94, -0.27);
    parent.add(saddle);

    const pennantFlag = new THREE.Group();
    pennantFlag.name = 'Bicycle_PennantFlag';
    pennantFlag.position.set(-0.08, 0.84, -0.92);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 1.02, 8), metalMat);
    mast.position.y = 0.51;
    pennantFlag.add(mast);

    // Flag points BACKWARD (-Z) streaming in the sea breeze!
    const flagShape = new THREE.Shape();
    flagShape.moveTo(0, 0);
    flagShape.lineTo(0, -0.22);
    flagShape.lineTo(-0.42, -0.11);
    flagShape.closePath();
    const flagGeo = new THREE.ShapeGeometry(flagShape);
    flagGeo.rotateY(-Math.PI / 2);
    const flagMesh = new THREE.Mesh(flagGeo, flagMat);
    flagMesh.position.set(0, 0.99, 0);
    pennantFlag.add(flagMesh);
    parent.add(pennantFlag);

    const rearWheel = this.createDetailedWheel({
      radius: 0.38,
      tubeRadius: 0.044,
      tireMat,
      rimMat: metalMat,
      spokeCount: 12,
      name: 'Bicycle_RearWheel',
    });
    rearWheel.position.copy(rearHub);
    parent.add(rearWheel);

    const steeringGroup = new THREE.Group();
    steeringGroup.name = 'Bicycle_SteeringFork';
    steeringGroup.position.set(0, 0.42, 0.72);
    parent.add(steeringGroup);

    const frontWheel = this.createDetailedWheel({
      radius: 0.38,
      tubeRadius: 0.044,
      tireMat,
      rimMat: metalMat,
      spokeCount: 12,
      name: 'Bicycle_FrontWheel',
    });
    steeringGroup.add(frontWheel);

    for (const side of [-1, 1]) {
      const forkBlade = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.012, 0.48, 8), frameMat);
      forkBlade.position.set(side * 0.07, 0.22, -0.08);
      forkBlade.rotation.x = -0.3;
      steeringGroup.add(forkBlade);
    }

    const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.56, 10), leatherMat);
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.set(0, 0.56, -0.18);
    steeringGroup.add(handlebar);

    const crankset = new THREE.Group();
    crankset.name = 'Bicycle_Crankset';
    crankset.position.copy(bb);
    const chainring = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.015, 8, 22), accentMat);
    chainring.rotation.y = Math.PI / 2;
    chainring.position.x = 0.07;
    crankset.add(chainring);

    for (const side of [-1, 1]) {
      const crankArm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.2, 0.03), metalMat);
      crankArm.position.set(side * 0.095, side * 0.08, 0);
      crankset.add(crankArm);

      const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.022, 0.09), leatherMat);
      pedal.position.set(side * 0.14, side * 0.16, 0);
      crankset.add(pedal);
    }
    parent.add(crankset);

    wheels.push(frontWheel, rearWheel);
    return { crankset, steeringGroup, pennantFlag };
  }

  private buildUnicycle(
    parent: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { crankset: THREE.Group } {
    const forkMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'Unicycle_ForkPaint',
      colorHex: paintHex,
      clearcoat: 0.9,
    });
    const rimMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Unicycle_Rim',
      colorHex: accentHex,
      roughness: 0.22,
      metalness: 0.88,
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'Unicycle_Tire',
    });
    const pedalMat = new THREE.MeshStandardMaterial({
      name: 'Unicycle_PedalGrip',
      color: 0x22262e,
      roughness: 0.82,
    });

    const wheel = this.createDetailedWheel({
      radius: 0.38,
      tubeRadius: 0.072,
      tireMat,
      rimMat,
      spokeCount: 8,
      name: 'Unicycle_SingleWheel',
    });
    wheel.position.set(0, 0.45, 0);
    parent.add(wheel);

    // Direct-drive hub crankset + 180-deg opposed pedals
    const crankset = new THREE.Group();
    crankset.name = 'Unicycle_Crankset';
    crankset.position.set(0, 0.45, 0);
    for (const side of [-1, 1]) {
      const crankArm = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.19, 0.03), rimMat);
      crankArm.position.set(side * 0.145, side * 0.075, 0);
      crankset.add(crankArm);

      const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.024, 0.095), pedalMat);
      pedal.position.set(side * 0.19, side * 0.155, 0);
      crankset.add(pedal);
    }
    parent.add(crankset);

    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.022, 0.5, 10), forkMat);
      leg.position.set(side * 0.125, 0.68, 0);
      parent.add(leg);
    }
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.055, 0.06), forkMat);
    crown.position.set(0, 0.93, 0);
    parent.add(crown);

    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.075, 0.34), rimMat);
    saddle.position.set(0, 0.98, 0);
    parent.add(saddle);

    wheels.push(wheel);
    return { crankset };
  }
}
