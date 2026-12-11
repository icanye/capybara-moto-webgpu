import * as THREE from 'three';
import { PbrTextureFactory } from '../assets/PbrTextureFactory';
import type { GameMode } from '../types';

export interface BoostPadData {
  id: number;
  x: number;
  z: number;
  radius: number;
  heading: number;
}

export interface ArenaPillarData {
  id: number;
  x: number;
  z: number;
  radius: number;
}

export interface EnergyOrbData {
  id: number;
  x: number;
  z: number;
  radius: number;
  active: boolean;
  respawnTimer: number;
  mesh: THREE.Mesh;
}

export interface TrackWaypoint {
  x: number;
  z: number;
  heading: number;
}

/**
 * Builds the Coastal Highway Racing Circuit (12 checkpoints, 6 boost pads)
 * and the Octagonal Neon Takedown Arena (4 buffer pillars, 8 respawning nitro orbs).
 */
export class EnvironmentBuilder {
  public readonly trackGroup = new THREE.Group();
  public readonly arenaGroup = new THREE.Group();

  public readonly trackRadiusX = 115;
  public readonly trackRadiusZ = 78;
  public readonly trackWidth = 18;
  public readonly arenaRadius = 56;

  public readonly waypoints: TrackWaypoint[] = [];
  public readonly boostPads: BoostPadData[] = [];
  public readonly arenaPillars: ArenaPillarData[] = [];
  public readonly energyOrbs: EnergyOrbData[] = [];

  private readonly pbr: PbrTextureFactory;

  constructor(pbr: PbrTextureFactory) {
    this.pbr = pbr;
    this.trackGroup.name = 'CoastalHighwayTrack';
    this.arenaGroup.name = 'OctagonalTakedownArena';

    this.buildCoastalTrack();
    this.buildTakedownArena();
  }

  public attachToScene(scene: THREE.Scene): void {
    scene.add(this.trackGroup);
    scene.add(this.arenaGroup);
    this.setMode('desktop');
  }

  public setMode(mode: GameMode): void {
    const isArena = mode === 'takedown';
    this.trackGroup.visible = !isArena;
    this.arenaGroup.visible = isArena;
  }

  public getTrackPoint(t: number): { x: number; z: number; heading: number } {
    const angle = ((t % 1) + 1) % 1 * Math.PI * 2;
    // Slight coastal S-bend modulation on an oval circuit
    const mod = 1 + 0.1 * Math.sin(angle * 2);
    const x = Math.cos(angle) * this.trackRadiusX * mod;
    const z = Math.sin(angle) * this.trackRadiusZ;

    const dt = 0.002;
    const nextAngle = angle + dt * Math.PI * 2;
    const nextMod = 1 + 0.1 * Math.sin(nextAngle * 2);
    const nx = Math.cos(nextAngle) * this.trackRadiusX * nextMod;
    const nz = Math.sin(nextAngle) * this.trackRadiusZ;
    const heading = Math.atan2(nx - x, nz - z);

    return { x, z, heading };
  }

  public update(dt: number, elapsedSec: number): void {
    for (const orb of this.energyOrbs) {
      if (!orb.active) {
        orb.respawnTimer -= dt;
        if (orb.respawnTimer <= 0) {
          orb.active = true;
          orb.mesh.visible = true;
        }
      } else {
        orb.mesh.position.y = 1.15 + Math.sin(elapsedSec * 3.2 + orb.id) * 0.28;
        orb.mesh.rotation.y = elapsedSec * 2.2;
      }
    }
  }

  public resetOrbs(): void {
    for (const orb of this.energyOrbs) {
      orb.active = true;
      orb.respawnTimer = 0;
      orb.mesh.visible = true;
    }
  }

  private buildCoastalTrack(): void {
    const asphaltMat = this.pbr.createPhysicalMaterial('asphalt_road', {
      name: 'Coastal_AsphaltRoad',
    });
    const guardrailMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Coastal_Guardrail',
      colorHex: 0xd0d7de,
    });
    const boostMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'Coastal_BoostPad',
      colorHex: 0x00f5d4,
      emissiveIntensity: 2.2,
    });
    boostMat.userData.isNeonEmissive = true;
    boostMat.userData.baseEmissiveIntensity = 2.2;

    // Ocean plane
    const oceanMat = new THREE.MeshPhysicalMaterial({
      name: 'Coastal_Ocean',
      color: 0x0b7fab,
      roughness: 0.14,
      metalness: 0.1,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
    });
    const ocean = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), oceanMat);
    ocean.name = 'CoastalOcean';
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -0.35;
    ocean.receiveShadow = true;
    this.trackGroup.add(ocean);

    // Coastal island ground
    const sandMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_Sand',
      color: 0xd8c39e,
      roughness: 0.92,
    });
    const island = new THREE.Mesh(new THREE.CylinderGeometry(165, 185, 0.5, 48), sandMat);
    island.position.y = -0.26;
    island.receiveShadow = true;
    this.trackGroup.add(island);

    // Build road segments & 12 checkpoints
    const segmentCount = 96;
    const segGeo = new THREE.BoxGeometry(this.trackWidth, 0.24, 9.2);
    const railGeo = new THREE.BoxGeometry(0.45, 0.95, 9.2);

    for (let i = 0; i < segmentCount; i++) {
      const t = i / segmentCount;
      const pt = this.getTrackPoint(t);

      const seg = new THREE.Mesh(segGeo, asphaltMat);
      seg.position.set(pt.x, -0.05, pt.z);
      seg.rotation.y = pt.heading;
      seg.receiveShadow = true;
      this.trackGroup.add(seg);

      // Outer & inner guardrails
      const cosH = Math.cos(pt.heading);
      const sinH = Math.sin(pt.heading);
      const halfW = this.trackWidth * 0.52;

      const leftRail = new THREE.Mesh(railGeo, guardrailMat);
      leftRail.position.set(pt.x - cosH * halfW, 0.45, pt.z + sinH * halfW);
      leftRail.rotation.y = pt.heading;
      this.trackGroup.add(leftRail);

      const rightRail = new THREE.Mesh(railGeo, guardrailMat);
      rightRail.position.set(pt.x + cosH * halfW, 0.45, pt.z - sinH * halfW);
      rightRail.rotation.y = pt.heading;
      this.trackGroup.add(rightRail);

      // 12 evenly spaced checkpoints
      if (i % 8 === 0) {
        this.waypoints.push({ x: pt.x, z: pt.z, heading: pt.heading });
      }
    }

    // Start/Finish Arch
    const startPt = this.getTrackPoint(0);
    const archGroup = new THREE.Group();
    archGroup.position.set(startPt.x, 0, startPt.z);
    archGroup.rotation.y = startPt.heading;

    const archPillarMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'StartArch_Neon',
      colorHex: 0xffbe0b,
      emissiveIntensity: 1.8,
    });
    archPillarMat.userData.isNeonEmissive = true;
    archPillarMat.userData.baseEmissiveIntensity = 1.8;

    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.9, 8, 0.9), archPillarMat);
    leftPost.position.set(-this.trackWidth * 0.54, 4, 0);
    const rightPost = leftPost.clone();
    rightPost.position.x = this.trackWidth * 0.54;
    const banner = new THREE.Mesh(new THREE.BoxGeometry(this.trackWidth * 1.12, 1.3, 0.7), archPillarMat);
    banner.position.set(0, 7.6, 0);
    archGroup.add(leftPost, rightPost, banner);
    this.trackGroup.add(archGroup);

    // 6 Glowing Boost Pads
    const padGeo = new THREE.BoxGeometry(5.2, 0.14, 7.6);
    for (let i = 0; i < 6; i++) {
      const t = (i + 0.5) / 6;
      const pt = this.getTrackPoint(t);
      const padMesh = new THREE.Mesh(padGeo, boostMat);
      padMesh.name = `BoostPad_${i + 1}`;
      padMesh.position.set(pt.x, 0.11, pt.z);
      padMesh.rotation.y = pt.heading;
      this.trackGroup.add(padMesh);

      this.boostPads.push({
        id: i + 1,
        x: pt.x,
        z: pt.z,
        radius: 4.4,
        heading: pt.heading,
      });
    }
  }

  private buildTakedownArena(): void {
    const floorMat = this.pbr.createPhysicalMaterial('asphalt_road', {
      name: 'Arena_AsphaltFloor',
    });
    const wallMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'Arena_NeonWall',
      colorHex: 0xff007f,
      emissiveIntensity: 1.6,
    });
    wallMat.userData.isNeonEmissive = true;
    wallMat.userData.baseEmissiveIntensity = 1.6;

    const pillarMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'Arena_BumperPillar',
      colorHex: 0x00e5ff,
      emissiveIntensity: 1.8,
    });
    pillarMat.userData.isNeonEmissive = true;
    pillarMat.userData.baseEmissiveIntensity = 1.8;

    const orbMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'Arena_ShockwaveOrb',
      colorHex: 0xb517ff,
      emissiveIntensity: 2.8,
    });
    orbMat.userData.isNeonEmissive = true;
    orbMat.userData.baseEmissiveIntensity = 2.8;

    // Octagonal floor
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(this.arenaRadius + 2, this.arenaRadius + 3, 0.6, 8),
      floorMat
    );
    floor.position.y = -0.3;
    floor.receiveShadow = true;
    this.arenaGroup.add(floor);

    // Octagonal perimeter walls for Wall-Slam takedowns
    const sides = 8;
    const sideLen = 2 * this.arenaRadius * Math.tan(Math.PI / sides);
    const wallGeo = new THREE.BoxGeometry(sideLen + 1.2, 4.2, 1.4);
    for (let i = 0; i < sides; i++) {
      const angle = (i / sides) * Math.PI * 2 + Math.PI / sides;
      const wall = new THREE.Mesh(wallGeo, wallMat);
      wall.name = `ArenaWall_${i + 1}`;
      wall.position.set(
        Math.cos(angle) * this.arenaRadius,
        2.0,
        Math.sin(angle) * this.arenaRadius
      );
      wall.rotation.y = -angle + Math.PI / 2;
      this.arenaGroup.add(wall);
    }

    // 4 Bumper Pillars
    const pillarOffset = 22;
    const pillarCoords: Array<[number, number]> = [
      [-pillarOffset, -pillarOffset],
      [pillarOffset, -pillarOffset],
      [-pillarOffset, pillarOffset],
      [pillarOffset, pillarOffset],
    ];
    pillarCoords.forEach(([px, pz], idx) => {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.9, 6.2, 16), pillarMat);
      pillar.name = `ArenaPillar_${idx + 1}`;
      pillar.position.set(px, 3.1, pz);
      pillar.castShadow = true;
      this.arenaGroup.add(pillar);
      this.arenaPillars.push({
        id: idx + 1,
        x: px,
        z: pz,
        radius: 3.0,
      });
    });

    // 8 Periodically Respawning Purple Nitro Energy Orbs
    const orbGeo = new THREE.OctahedronGeometry(1.05, 1);
    const orbRingRadius = 34;
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const ox = Math.cos(angle) * orbRingRadius;
      const oz = Math.sin(angle) * orbRingRadius;
      const orbMesh = new THREE.Mesh(orbGeo, orbMat);
      orbMesh.name = `EnergyOrb_${i + 1}`;
      orbMesh.position.set(ox, 1.2, oz);
      this.arenaGroup.add(orbMesh);

      this.energyOrbs.push({
        id: i + 1,
        x: ox,
        z: oz,
        radius: 2.6,
        active: true,
        respawnTimer: 0,
        mesh: orbMesh,
      });
    }
  }
}
