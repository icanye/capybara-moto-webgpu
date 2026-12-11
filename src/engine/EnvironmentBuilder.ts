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
 * Builds the photorealistic textured Coastal Highway Circuit (12 checkpoints, 6 boost pads,
 * palm trees, curbs, coastal rocks, animated ocean) and the Octagonal Neon Takedown Arena.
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
  private oceanTexture: THREE.Texture | null = null;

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
    const angle = (((t % 1) + 1) % 1) * Math.PI * 2;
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
    if (this.oceanTexture) {
      this.oceanTexture.offset.x = (elapsedSec * 0.015) % 1;
      this.oceanTexture.offset.y = (elapsedSec * 0.009) % 1;
    }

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
      externalAlbedoUrl: './textures/asphalt_road.jpg',
      repeatX: 1,
      repeatY: 1,
    });
    const guardrailMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Coastal_Guardrail',
      colorHex: 0xdde3ea,
    });
    const curbRedMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_CurbRed',
      color: 0xd92638,
      roughness: 0.72,
    });
    const curbWhiteMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_CurbWhite',
      color: 0xf4f6f8,
      roughness: 0.72,
    });
    const boostMat = this.pbr.createPhysicalMaterial('neon_panel', {
      name: 'Coastal_BoostPad',
      colorHex: 0x00f5d4,
      emissiveIntensity: 2.2,
    });
    boostMat.userData.isNeonEmissive = true;
    boostMat.userData.baseEmissiveIntensity = 2.2;

    // Photorealistic sparkling turquoise Ocean Plane
    this.oceanTexture = this.pbr.loadExternalTexture('./textures/ocean_water.jpg', {
      repeatX: 48,
      repeatY: 48,
      isColor: true,
      anisotropy: 8,
    });
    const oceanMat = new THREE.MeshPhysicalMaterial({
      name: 'Coastal_Ocean',
      color: this.oceanTexture ? 0xffffff : 0x1694bd,
      map: this.oceanTexture ?? undefined,
      roughness: 0.2,
      metalness: 0.08,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
    });
    const ocean = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), oceanMat);
    ocean.name = 'CoastalOcean';
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -0.55;
    ocean.receiveShadow = true;
    this.trackGroup.add(ocean);

    // Photorealistic Coastal Beach Sand & Grass Island
    const terrainTex = this.pbr.loadExternalTexture('./textures/coastal_terrain.jpg', {
      repeatX: 28,
      repeatY: 28,
      isColor: true,
      anisotropy: 8,
    });
    const sandMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_Terrain',
      color: terrainTex ? 0xffffff : 0xd9c298,
      map: terrainTex ?? undefined,
      roughness: 0.92,
      metalness: 0.0,
    });
    const island = new THREE.Mesh(new THREE.CylinderGeometry(168, 195, 0.75, 56), sandMat);
    island.position.y = -0.42;
    island.receiveShadow = true;
    this.trackGroup.add(island);

    // Road segments, striped racing curbs, guardrails & 12 checkpoints
    const segmentCount = 96;
    const segGeo = new THREE.BoxGeometry(this.trackWidth, 0.24, 9.4);
    const curbGeo = new THREE.BoxGeometry(0.95, 0.28, 9.4);
    const railGeo = new THREE.BoxGeometry(0.35, 0.85, 9.4);

    for (let i = 0; i < segmentCount; i++) {
      const t = i / segmentCount;
      const pt = this.getTrackPoint(t);

      const seg = new THREE.Mesh(segGeo, asphaltMat);
      seg.position.set(pt.x, -0.05, pt.z);
      seg.rotation.y = pt.heading;
      seg.receiveShadow = true;
      this.trackGroup.add(seg);

      const cosH = Math.cos(pt.heading);
      const sinH = Math.sin(pt.heading);
      const curbOffset = this.trackWidth * 0.5 + 0.45;
      const railOffset = this.trackWidth * 0.5 + 1.1;
      const curbMat = i % 2 === 0 ? curbRedMat : curbWhiteMat;

      // Striped racing curbs
      const leftCurb = new THREE.Mesh(curbGeo, curbMat);
      leftCurb.position.set(pt.x - cosH * curbOffset, 0.02, pt.z + sinH * curbOffset);
      leftCurb.rotation.y = pt.heading;
      leftCurb.receiveShadow = true;

      const rightCurb = new THREE.Mesh(curbGeo, curbMat);
      rightCurb.position.set(pt.x + cosH * curbOffset, 0.02, pt.z - sinH * curbOffset);
      rightCurb.rotation.y = pt.heading;
      rightCurb.receiveShadow = true;
      this.trackGroup.add(leftCurb, rightCurb);

      // Metallic guardrails
      const leftRail = new THREE.Mesh(railGeo, guardrailMat);
      leftRail.position.set(pt.x - cosH * railOffset, 0.44, pt.z + sinH * railOffset);
      leftRail.rotation.y = pt.heading;

      const rightRail = new THREE.Mesh(railGeo, guardrailMat);
      rightRail.position.set(pt.x + cosH * railOffset, 0.44, pt.z - sinH * railOffset);
      rightRail.rotation.y = pt.heading;
      this.trackGroup.add(leftRail, rightRail);

      // 12 evenly spaced checkpoints
      if (i % 8 === 0) {
        this.waypoints.push({ x: pt.x, z: pt.z, heading: pt.heading });
      }
    }

    // Coastal Palm Trees & Boulders along the highway
    this.buildCoastalScenery();

    // Clean Racing Start/Finish Arch
    const startPt = this.getTrackPoint(0);
    const archGroup = new THREE.Group();
    archGroup.position.set(startPt.x, 0, startPt.z);
    archGroup.rotation.y = startPt.heading;

    const archMetalMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'StartArch_Metal',
      colorHex: 0xe2e8f0,
    });
    const bannerMat = new THREE.MeshStandardMaterial({
      name: 'StartArch_Banner',
      color: 0xffbe0b,
      emissive: 0xff9f1c,
      emissiveIntensity: 0.45,
      roughness: 0.35,
    });
    bannerMat.userData.isNeonEmissive = true;
    bannerMat.userData.baseEmissiveIntensity = 0.45;

    const leftPost = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 8.2, 12), archMetalMat);
    leftPost.position.set(-this.trackWidth * 0.58, 4.1, 0);
    const rightPost = leftPost.clone();
    rightPost.position.x = this.trackWidth * 0.58;
    const banner = new THREE.Mesh(new THREE.BoxGeometry(this.trackWidth * 1.24, 1.35, 0.6), bannerMat);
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

  private buildCoastalScenery(): void {
    const trunkMat = new THREE.MeshStandardMaterial({
      name: 'Palm_Trunk',
      color: 0x8b6240,
      roughness: 0.9,
    });
    const frondMat = new THREE.MeshStandardMaterial({
      name: 'Palm_Fronds',
      color: 0x2f8f46,
      roughness: 0.72,
    });
    const rockMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_Boulder',
      color: 0x8c877d,
      roughness: 0.92,
    });

    const createPalmTree = (x: number, z: number, scale: number, rotY: number) => {
      const tree = new THREE.Group();
      tree.position.set(x, -0.05, z);
      tree.rotation.y = rotY;
      tree.scale.setScalar(scale);

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.42, 7.2, 8), trunkMat);
      trunk.position.y = 3.6;
      trunk.rotation.z = 0.08;
      trunk.castShadow = true;
      tree.add(trunk);

      const crown = new THREE.Group();
      crown.position.set(-0.3, 7.1, 0);
      for (let f = 0; f < 6; f++) {
        const a = (f / 6) * Math.PI * 2;
        const frond = new THREE.Mesh(new THREE.ConeGeometry(0.75, 3.6, 5), frondMat);
        frond.position.set(Math.cos(a) * 1.4, -0.2, Math.sin(a) * 1.4);
        frond.rotation.z = -Math.PI * 0.42;
        frond.rotation.y = -a;
        crown.add(frond);
      }
      tree.add(crown);
      this.trackGroup.add(tree);
    };

    // 32 coastal palm trees flanking the highway
    for (let i = 0; i < 32; i++) {
      const t = i / 32;
      const pt = this.getTrackPoint(t);
      const side = i % 2 === 0 ? 1 : -1;
      const offset = this.trackWidth * 0.5 + 7.5 + (i % 3) * 3.5;
      const px = pt.x + Math.cos(pt.heading) * offset * side;
      const pz = pt.z - Math.sin(pt.heading) * offset * side;
      createPalmTree(px, pz, 0.9 + (i % 4) * 0.16, i * 1.3);
    }

    // 16 coastal boulders
    const rockGeo = new THREE.DodecahedronGeometry(2.4, 1);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + 0.2;
      const r = 148 + (i % 3) * 8;
      const rock = new THREE.Mesh(rockGeo, rockMat);
      rock.position.set(Math.cos(a) * r, 0.6, Math.sin(a) * r);
      rock.scale.set(1.3, 0.7 + (i % 3) * 0.25, 1.1);
      rock.rotation.set(i * 0.4, i * 0.9, 0);
      rock.castShadow = true;
      rock.receiveShadow = true;
      this.trackGroup.add(rock);
    }
  }

  private buildTakedownArena(): void {
    const floorMat = this.pbr.createPhysicalMaterial('asphalt_road', {
      name: 'Arena_AsphaltFloor',
      externalAlbedoUrl: './textures/arena_neon_floor.jpg',
      repeatX: 8,
      repeatY: 8,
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

    // Octagonal textured floor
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
