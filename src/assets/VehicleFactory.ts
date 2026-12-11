import * as THREE from 'three';
import { getVehicleConfig } from '../config/catalog';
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
 * Builds the 6 differentiated vehicles with unified Socket_Seat and Socket_Handlebar
 * attachment points and realistic clearcoat / brushed metal / carbon fiber PBR materials.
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

    switch (vehicleId) {
      case 'motorcycle':
        ({ steeringGroup } = this.buildMotorcycle(chassis, paintHex, config.accentColor, wheels));
        break;
      case 'sports_car':
        this.buildSportsCar(chassis, paintHex, config.accentColor, wheels);
        break;
      case 'scooter':
        ({ steeringGroup } = this.buildScooter(chassis, paintHex, config.accentColor, wheels));
        break;
      case 'twist_car':
        ({ steeringGroup } = this.buildTwistCar(chassis, paintHex, config.accentColor, wheels));
        break;
      case 'bicycle':
        ({ crankset, steeringGroup } = this.buildBicycle(chassis, paintHex, config.accentColor, wheels));
        break;
      case 'unicycle':
        this.buildUnicycle(chassis, paintHex, config.accentColor, wheels);
        break;
    }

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
    root.userData.wheels = wheels;
    root.userData.crankset = crankset;
    root.userData.steeringGroup = steeringGroup;
    root.userData.seatSocket = seatSocket;
    root.userData.handlebarSocket = handlebarSocket;

    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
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
    const wheels = (root.userData.wheels as THREE.Object3D[] | undefined) ?? [];
    const wheelSpin = speed * dt * 2.4;
    for (const w of wheels) {
      w.rotation.x += wheelSpin;
    }

    const crankset = root.userData.crankset as THREE.Object3D | null | undefined;
    if (crankset) {
      crankset.rotation.x += wheelSpin * 0.7;
    }

    const steeringGroup = root.userData.steeringGroup as THREE.Object3D | null | undefined;
    if (steeringGroup) {
      steeringGroup.rotation.y = -steer * 0.42;
    }
  }

  private createWheel(
    radius: number,
    tubeRadius: number,
    tireMat: THREE.Material,
    rimMat: THREE.Material,
    name: string
  ): THREE.Group {
    const wheel = new THREE.Group();
    wheel.name = name;

    const tire = new THREE.Mesh(new THREE.TorusGeometry(radius, tubeRadius, 12, 24), tireMat);
    tire.rotation.y = Math.PI / 2;
    wheel.add(tire);

    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.72, radius * 0.72, tubeRadius * 1.15, 14),
      rimMat
    );
    rim.rotation.z = Math.PI / 2;
    wheel.add(rim);

    return wheel;
  }

  private buildMotorcycle(
    chassis: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { steeringGroup: THREE.Object3D } {
    const paintMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'Moto_ClearcoatPaint',
      colorHex: paintHex,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const goldForkMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Moto_GoldFork',
      colorHex: accentHex,
    });
    const carbonMat = this.pbr.createPhysicalMaterial('carbon_fiber', {
      name: 'Moto_CarbonTrim',
    });
    const metalMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Moto_ExhaustMetal',
      colorHex: 0xbec6cf,
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'Moto_Tire',
    });
    const headlightMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'Moto_Headlight',
      colorHex: 0xe8f7ff,
      emissiveIntensity: 2.2,
    });
    const taillightMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'Moto_Taillight',
      colorHex: 0xff1e3c,
      emissiveIntensity: 2.0,
    });

    // Wheels
    const frontWheel = this.createWheel(0.36, 0.11, tireMat, metalMat, 'Moto_FrontWheel');
    frontWheel.position.set(0, 0.47, 0.86);
    const rearWheel = this.createWheel(0.38, 0.14, tireMat, metalMat, 'Moto_RearWheel');
    rearWheel.position.set(0, 0.48, -0.84);
    chassis.add(frontWheel, rearWheel);
    wheels.push(frontWheel, rearWheel);

    // Superbike sculpted fairing & tank
    const mainBody = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 1.38), paintMat);
    mainBody.position.set(0, 0.72, 0.02);
    chassis.add(mainBody);

    const fuelTank = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 12), paintMat);
    fuelTank.scale.set(0.9, 0.72, 1.35);
    fuelTank.position.set(0, 0.96, 0.2);
    chassis.add(fuelTank);

    const tailCowl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.2, 0.62), paintMat);
    tailCowl.position.set(0, 0.92, -0.68);
    tailCowl.rotation.x = 0.22;
    chassis.add(tailCowl);

    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.56), carbonMat);
    seat.position.set(0, 0.88, -0.22);
    chassis.add(seat);

    // Inverted gold front forks + handlebar steering group
    const steeringGroup = new THREE.Group();
    steeringGroup.name = 'Moto_SteeringFork';
    steeringGroup.position.set(0, 0.88, 0.62);

    for (const side of [-1, 1]) {
      const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.028, 0.76, 10), goldForkMat);
      fork.position.set(side * 0.14, -0.18, 0.14);
      fork.rotation.x = -0.34;
      steeringGroup.add(fork);
    }

    const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.78, 10), carbonMat);
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.set(0, 0.2, -0.05);
    steeringGroup.add(handlebar);

    const noseCowl = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.34, 0.44), paintMat);
    noseCowl.position.set(0, 0.06, 0.18);
    noseCowl.rotation.x = 0.22;
    steeringGroup.add(noseCowl);

    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.06), headlightMat);
    headlight.position.set(0, 0.05, 0.4);
    steeringGroup.add(headlight);

    chassis.add(steeringGroup);

    // Twin exhaust pipes
    for (const side of [-1, 1]) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.06, 0.68, 10), metalMat);
      pipe.rotation.x = Math.PI / 2 - 0.15;
      pipe.position.set(side * 0.25, 0.52, -0.72);
      chassis.add(pipe);
    }

    const taillight = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 0.05), taillightMat);
    taillight.position.set(0, 0.96, -0.98);
    chassis.add(taillight);

    return { steeringGroup };
  }

  private buildSportsCar(
    chassis: THREE.Group,
    paintHex: number,
    _accentHex: number,
    wheels: THREE.Object3D[]
  ): void {
    const paintMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'SportsCar_Paint',
      colorHex: paintHex,
      clearcoat: 1.0,
    });
    const carbonMat = this.pbr.createPhysicalMaterial('carbon_fiber', {
      name: 'SportsCar_CarbonGT',
    });
    const metalMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'SportsCar_AlloyRim',
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'SportsCar_Tire',
    });
    const headlightMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'SportsCar_Headlight',
      colorHex: 0xdff6ff,
      emissiveIntensity: 2.2,
    });
    const taillightMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'SportsCar_Taillight',
      colorHex: 0xff2244,
      emissiveIntensity: 2.0,
    });

    // Low wide open-top GT body (rider fully visible)
    const floorPan = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.34, 3.1), paintMat);
    floorPan.position.set(0, 0.44, 0);
    chassis.add(floorPan);

    const frontHood = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.26, 1.05), paintMat);
    frontHood.position.set(0, 0.68, 0.95);
    frontHood.rotation.x = 0.08;
    chassis.add(frontHood);

    const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.32, 0.95), paintMat);
    rearDeck.position.set(0, 0.72, -1.02);
    chassis.add(rearDeck);

    // Side cockpit sills leaving center completely open
    for (const side of [-1, 1]) {
      const sill = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.36, 1.15), paintMat);
      sill.position.set(side * 0.69, 0.72, -0.05);
      chassis.add(sill);
    }

    // Carbon fiber GT Rear Wing
    const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.06, 0.32), carbonMat);
    wingBlade.position.set(0, 1.18, -1.36);
    wingBlade.rotation.x = 0.12;
    chassis.add(wingBlade);
    for (const side of [-1, 1]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 0.18), carbonMat);
      strut.position.set(side * 0.5, 1.0, -1.32);
      chassis.add(strut);
    }

    // Steering wheel
    const steerWheel = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 8, 18), carbonMat);
    steerWheel.position.set(0, 0.88, 0.44);
    steerWheel.rotation.x = 0.45;
    chassis.add(steerWheel);

    // Lights
    const headL = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.08), headlightMat);
    headL.position.set(-0.52, 0.6, 1.54);
    const headR = headL.clone();
    headR.position.x = 0.52;
    const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.09, 0.06), taillightMat);
    tailBar.position.set(0, 0.74, -1.55);
    chassis.add(headL, headR, tailBar);

    // 4 wide GT wheels
    const wheelCoords: Array<[number, number, number, string]> = [
      [-0.86, 0.38, 0.96, 'SportsCar_FL'],
      [0.86, 0.38, 0.96, 'SportsCar_FR'],
      [-0.88, 0.4, -0.98, 'SportsCar_RL'],
      [0.88, 0.4, -0.98, 'SportsCar_RR'],
    ];
    for (const [wx, wy, wz, name] of wheelCoords) {
      const w = this.createWheel(0.3, 0.12, tireMat, metalMat, name);
      w.position.set(wx, wy, wz);
      chassis.add(w);
      wheels.push(w);
    }
  }

  private buildScooter(
    chassis: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { steeringGroup: THREE.Object3D } {
    const deckMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'Scooter_Deck',
      colorHex: paintHex,
    });
    const cncMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Scooter_CNCAluminum',
      colorHex: accentHex,
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'Scooter_Tire',
    });

    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 1.18), deckMat);
    deck.position.set(0, 0.24, -0.02);
    chassis.add(deck);

    const steeringGroup = new THREE.Group();
    steeringGroup.position.set(0, 0.28, 0.52);

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.96, 12), cncMat);
    stem.position.set(0, 0.48, -0.06);
    stem.rotation.x = -0.14;
    steeringGroup.add(stem);

    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.64, 10), cncMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 0.94, -0.12);
    steeringGroup.add(bar);
    chassis.add(steeringGroup);

    const frontW = this.createWheel(0.15, 0.05, tireMat, cncMat, 'Scooter_FrontWheel');
    frontW.position.set(0, 0.2, 0.58);
    const rearW = this.createWheel(0.15, 0.05, tireMat, cncMat, 'Scooter_RearWheel');
    rearW.position.set(0, 0.2, -0.58);
    chassis.add(frontW, rearW);
    wheels.push(frontW, rearW);

    return { steeringGroup };
  }

  private buildTwistCar(
    chassis: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { steeringGroup: THREE.Object3D } {
    const shellMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'TwistCar_CapsuleShell',
      colorHex: paintHex,
      clearcoat: 0.95,
    });
    const accentMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'TwistCar_Accent',
      colorHex: accentHex,
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'TwistCar_Wheel',
    });
    const rimMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'TwistCar_Rim',
    });

    // Low-slung capsule body
    const capsule = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.72, 10, 16), shellMat);
    capsule.rotation.x = Math.PI / 2;
    capsule.scale.set(1.15, 1.0, 0.55);
    capsule.position.set(0, 0.26, -0.05);
    chassis.add(capsule);

    // Butterfly steering wheel
    const steeringGroup = new THREE.Group();
    steeringGroup.position.set(0, 0.36, 0.34);

    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.34, 10), accentMat);
    column.position.set(0, 0.16, 0);
    steeringGroup.add(column);

    const butterfly = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.03, 8, 16), accentMat);
    butterfly.scale.set(1.3, 0.72, 1.0);
    butterfly.rotation.x = Math.PI / 2 - 0.3;
    butterfly.position.set(0, 0.33, 0);
    steeringGroup.add(butterfly);
    chassis.add(steeringGroup);

    const coords: Array<[number, number, number, string]> = [
      [-0.26, 0.12, 0.42, 'TwistCar_FL'],
      [0.26, 0.12, 0.42, 'TwistCar_FR'],
      [-0.32, 0.13, -0.46, 'TwistCar_RL'],
      [0.32, 0.13, -0.46, 'TwistCar_RR'],
    ];
    for (const [wx, wy, wz, name] of coords) {
      const w = this.createWheel(0.09, 0.035, tireMat, rimMat, name);
      w.position.set(wx, wy, wz);
      chassis.add(w);
      wheels.push(w);
    }

    return { steeringGroup };
  }

  private buildBicycle(
    chassis: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): { crankset: THREE.Object3D; steeringGroup: THREE.Object3D } {
    const frameMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'Bicycle_Frame',
      colorHex: paintHex,
    });
    const accentMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Bicycle_Drivetrain',
      colorHex: accentHex,
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'Bicycle_Tire',
    });
    const carbonMat = this.pbr.createPhysicalMaterial('carbon_fiber', {
      name: 'Bicycle_Saddle',
    });

    const frontW = this.createWheel(0.38, 0.045, tireMat, accentMat, 'Bicycle_FrontWheel');
    frontW.position.set(0, 0.42, 0.72);
    const rearW = this.createWheel(0.38, 0.045, tireMat, accentMat, 'Bicycle_RearWheel');
    rearW.position.set(0, 0.42, -0.68);
    chassis.add(frontW, rearW);
    wheels.push(frontW, rearW);

    // Diamond road frame tubes
    const topTube = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.86, 10), frameMat);
    topTube.rotation.x = Math.PI / 2;
    topTube.position.set(0, 0.82, 0.05);
    chassis.add(topTube);

    const downTube = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.92, 10), frameMat);
    downTube.rotation.x = Math.PI / 2 + 0.52;
    downTube.position.set(0, 0.62, 0.14);
    chassis.add(downTube);

    const seatTube = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.64, 10), frameMat);
    seatTube.rotation.x = -0.25;
    seatTube.position.set(0, 0.66, -0.24);
    chassis.add(seatTube);

    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.32), carbonMat);
    saddle.position.set(0, 0.96, -0.26);
    chassis.add(saddle);

    // Linked crankset & pedals
    const crankset = new THREE.Group();
    crankset.name = 'Bicycle_Crankset';
    crankset.position.set(0, 0.42, -0.14);
    const chainring = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.02, 16), accentMat);
    chainring.rotation.z = Math.PI / 2;
    crankset.add(chainring);

    const pedalArm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 0.34), accentMat);
    crankset.add(pedalArm);
    chassis.add(crankset);

    const steeringGroup = new THREE.Group();
    steeringGroup.position.set(0, 0.82, 0.5);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.56, 10), carbonMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 0.2, 0);
    steeringGroup.add(bar);
    chassis.add(steeringGroup);

    return { crankset, steeringGroup };
  }

  private buildUnicycle(
    chassis: THREE.Group,
    paintHex: number,
    accentHex: number,
    wheels: THREE.Object3D[]
  ): void {
    const forkMat = this.pbr.createPhysicalMaterial('car_paint', {
      name: 'Unicycle_Fork',
      colorHex: paintHex,
    });
    const metalMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Unicycle_Rim',
      colorHex: accentHex,
    });
    const tireMat = this.pbr.createPhysicalMaterial('rubber_tire', {
      name: 'Unicycle_Tire',
    });
    const saddleMat = this.pbr.createPhysicalMaterial('carbon_fiber', {
      name: 'Unicycle_Saddle',
    });

    const wheel = this.createWheel(0.38, 0.08, tireMat, metalMat, 'Unicycle_Wheel');
    wheel.position.set(0, 0.46, 0);
    chassis.add(wheel);
    wheels.push(wheel);

    // Fork + seat post
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.48, 10), forkMat);
      leg.position.set(side * 0.11, 0.66, 0);
      chassis.add(leg);
    }

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.24, 10), metalMat);
    post.position.set(0, 0.88, 0);
    chassis.add(post);

    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.09, 0.36), saddleMat);
    saddle.position.set(0, 0.99, 0);
    chassis.add(saddle);
  }
}
