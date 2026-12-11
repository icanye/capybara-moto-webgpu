import * as THREE from 'three';
import { getCharacterConfig } from '../config/catalog';
import {
  createSculptedLathe,
  ensureCleanNormals,
} from '../engine/geometryUtils';
import type { CharacterId, VehicleId } from '../types';
import { PbrTextureFactory } from './PbrTextureFactory';
import { computeRidingPose } from './ridingKinematics';

export interface CharacterBuildResult {
  root: THREE.Group;
  characterId: CharacterId;
  sizeMultiplier: number;
}

interface FurShellOptions {
  shellCount?: number;
  maxLength: number;
  gravityDroop?: number;
  rootColorHex: number;
  tipColorHex: number;
  roughness?: number;
  sheenColorHex?: number;
}

/**
 * Builds 5 AAA living, breathing, fluffy volumetric-fur PBR characters while strictly preserving
 * authentic size ratios (Monk Bear 1.88x vs Koala 0.80x) and signature animated props.
 *
 * Every character has real-time living secondary motion:
 * - Multi-shell volumetric fur rendering (fluffy bristle silhouette catching sunset rim light)
 * - Natural breathing ribcage expansion
 * - Periodic blinking eyelids
 * - Independent ear twitching / wing gliding / throat-pouch breathing / hair wind sway
 * - Dynamic head anticipation looking into turns & articulated arms steering the handlebar
 */
export class CharacterFactory {
  private readonly pbr: PbrTextureFactory;

  constructor(pbr: PbrTextureFactory) {
    this.pbr = pbr;
  }

  public create(characterId: CharacterId): CharacterBuildResult {
    const config = getCharacterConfig(characterId);
    const root = new THREE.Group();
    root.name = `Character_${characterId}`;

    const bodyPivot = new THREE.Group();
    bodyPivot.name = 'CharacterBodyPivot';
    root.add(bodyPivot);

    switch (characterId) {
      case 'capybara':
        this.buildCapybara(bodyPivot);
        break;
      case 'pelican':
        this.buildPelican(bodyPivot);
        break;
      case 'koala':
        this.buildKoala(bodyPivot);
        break;
      case 'monk_bear':
        this.buildMonkBear(bodyPivot);
        break;
      case 'kun_toy':
        this.buildKunDesignerToy(bodyPivot);
        break;
    }

    // Preserve authentic real-world size ratio
    root.scale.setScalar(config.sizeMultiplier);
    root.userData.characterId = characterId;
    root.userData.sizeMultiplier = config.sizeMultiplier;
    root.userData.bodyPivot = bodyPivot;

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && !mesh.userData.isFurShell) {
        ensureCleanNormals(mesh.geometry);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });

    return {
      root,
      characterId,
      sizeMultiplier: config.sizeMultiplier,
    };
  }

  /**
   * Adds stacked normal-extruded volumetric fur shell layers with progressive root-to-tip
   * bristle alpha maps and subtle downward gravity comb — turning smooth geometry into
   * genuinely fluffy, tactile, backlit animal fur!
   */
  private addVolumetricFurShells(
    baseMesh: THREE.Mesh,
    options: FurShellOptions
  ): void {
    const count = options.shellCount ?? 5;
    const alphaMaps = this.pbr.getFurShellAlphaMaps(count);
    const rootColor = new THREE.Color(options.rootColorHex);
    const tipColor = new THREE.Color(options.tipColorHex);
    const droop = options.gravityDroop ?? 0.35;

    const baseGeo = baseMesh.geometry;
    ensureCleanNormals(baseGeo);
    const basePos = baseGeo.attributes.position;
    const baseNorm = baseGeo.attributes.normal;
    if (!basePos || !baseNorm) return;

    for (let s = 0; s < count; s++) {
      const t = (s + 1) / count;
      const shellGeo = baseGeo.clone();
      const pos = shellGeo.attributes.position;
      const len = options.maxLength * t;
      const yDrop = len * droop * t;

      for (let i = 0; i < pos.count; i++) {
        const vx = basePos.getX(i);
        const vy = basePos.getY(i);
        const vz = basePos.getZ(i);
        const nx = baseNorm.getX(i);
        const ny = baseNorm.getY(i);
        const nz = baseNorm.getZ(i);
        pos.setXYZ(i, vx + nx * len, vy + ny * len - yDrop, vz + nz * len);
      }
      pos.needsUpdate = true;

      const layerColor = rootColor.clone().lerp(tipColor, Math.pow(t, 0.75));
      const shellMat = new THREE.MeshStandardMaterial({
        name: `${baseMesh.name || 'Fur'}_Shell_${s + 1}`,
        color: layerColor,
        alphaMap: alphaMaps[s],
        alphaTest: 0.24 + t * 0.22,
        roughness: options.roughness ?? 0.92,
        metalness: 0.0,
        side: THREE.FrontSide,
      });

      const shellMesh = new THREE.Mesh(shellGeo, shellMat);
      shellMesh.name = `${baseMesh.name || 'Fur'}_ShellMesh_${s + 1}`;
      shellMesh.userData.isFurShell = true;
      shellMesh.castShadow = false;
      shellMesh.receiveShadow = true;
      baseMesh.add(shellMesh);
    }
  }

  public updateAnimation(
    root: THREE.Group,
    elapsedSec: number,
    speed: number,
    steer: number,
    vehicleId: VehicleId = 'motorcycle',
    crankPhase = 0,
    throttle?: number
  ): void {
    const id = root.userData.characterId as CharacterId | undefined;
    const anim = root.userData.animParts as Record<string, THREE.Object3D> | undefined;
    const bodyPivot = root.userData.bodyPivot as THREE.Group | undefined;
    if (!id || !anim) return;

    const absSpeed = Math.abs(speed);
    const speedFactor = Math.min(1, absSpeed / 36);
    const pose = computeRidingPose({
      characterId: id,
      vehicleId,
      elapsedSec,
      speed,
      steer,
      crankPhase,
      throttle,
    });
    root.userData.activePosture = pose.posture;

    if (bodyPivot) {
      bodyPivot.position.y = pose.bodyOffsetY;
      bodyPivot.position.z = pose.bodyOffsetZ;
      bodyPivot.rotation.set(pose.bodyRotX, pose.bodyRotY, pose.bodyRotZ);
    }

    if (anim.torso) {
      anim.torso.scale.set(pose.torsoScaleX, pose.torsoScaleY, pose.torsoScaleZ);
    }

    // Natural periodic eyelid blinking
    if (anim.leftEyelid && anim.rightEyelid) {
      anim.leftEyelid.scale.y = 0.18 + pose.blinkAmount * 1.05;
      anim.rightEyelid.scale.y = 0.18 + pose.blinkAmount * 1.05;
    }

    // Articulated steering / balancing arms driven by vehicle posture
    if (anim.leftArm && anim.rightArm) {
      const baseX = (anim.leftArm.userData.baseRotX as number) ?? 0;
      const baseY = (anim.leftArm.userData.baseRotY as number) ?? 0;
      const baseZ = (anim.leftArm.userData.baseRotZ as number) ?? 0;
      anim.leftArm.rotation.set(
        baseX + pose.leftArm.rotX,
        baseY + pose.leftArm.rotY,
        baseZ + pose.leftArm.rotZ
      );
      anim.rightArm.rotation.set(
        baseX + pose.rightArm.rotX,
        -baseY + pose.rightArm.rotY,
        -baseZ + pose.rightArm.rotZ
      );
    }

    // Articulated wings (Pelican) driven by vehicle posture
    if (anim.leftWing && anim.rightWing) {
      anim.leftWing.rotation.set(pose.leftWing.rotX, pose.leftWing.rotY, pose.leftWing.rotZ);
      anim.rightWing.rotation.set(pose.rightWing.rotX, pose.rightWing.rotY, pose.rightWing.rotZ);
    }

    // Articulated legs for ALL 5 characters driven by vehicle posture (pedal / kick / rearset / cockpit / wiggle)
    if (anim.leftLeg && anim.rightLeg) {
      const lBaseY = (anim.leftLeg.userData.basePosY as number) ?? anim.leftLeg.position.y;
      const lBaseZ = (anim.leftLeg.userData.basePosZ as number) ?? anim.leftLeg.position.z;
      const rBaseY = (anim.rightLeg.userData.basePosY as number) ?? anim.rightLeg.position.y;
      const rBaseZ = (anim.rightLeg.userData.basePosZ as number) ?? anim.rightLeg.position.z;

      anim.leftLeg.rotation.set(pose.leftLeg.rotX, pose.leftLeg.rotY, pose.leftLeg.rotZ);
      anim.leftLeg.position.y = lBaseY + pose.leftLeg.offsetY;
      anim.leftLeg.position.z = lBaseZ + pose.leftLeg.offsetZ;

      anim.rightLeg.rotation.set(pose.rightLeg.rotX, pose.rightLeg.rotY, pose.rightLeg.rotZ);
      anim.rightLeg.position.y = rBaseY + pose.rightLeg.offsetY;
      anim.rightLeg.position.z = rBaseZ + pose.rightLeg.offsetZ;
    }

    if (anim.neck) {
      anim.neck.rotation.x = pose.neckRotX;
      anim.neck.rotation.y = pose.neckRotY;
    }

    if (anim.head) {
      anim.head.rotation.set(pose.headRotX, pose.headRotY, pose.headRotZ);
    }

    // Signature species secondary motion layered cleanly atop vehicle kinematics
    if (id === 'capybara') {
      const earPulseL = Math.pow(Math.max(0, Math.sin(elapsedSec * 2.4 + 0.5)), 12);
      const earPulseR = Math.pow(Math.max(0, Math.sin(elapsedSec * 2.9 + 2.2)), 14);
      if (anim.leftEar) anim.leftEar.rotation.z = 0.28 + earPulseL * 0.32;
      if (anim.rightEar) anim.rightEar.rotation.z = -0.28 - earPulseR * 0.32;

      if (anim.tangerine) {
        const wobbleFreq = 3.6 + speedFactor * 5.2;
        anim.tangerine.rotation.z =
          Math.sin(elapsedSec * wobbleFreq) * (0.06 + speedFactor * 0.14) - steer * 0.16;
        anim.tangerine.rotation.x = Math.cos(elapsedSec * wobbleFreq * 0.8) * 0.05;
        anim.tangerine.position.y =
          0.242 + Math.abs(Math.sin(elapsedSec * wobbleFreq)) * (0.006 + 0.012 * speedFactor);
      }
    } else if (id === 'pelican') {
      if (anim.pouch) {
        anim.pouch.scale.set(1 + pose.breath * 0.06, 1 + pose.breath * 0.09, 1);
      }
    } else if (id === 'koala') {
      const earWiggle = Math.sin(elapsedSec * 5.2) * (0.04 + speedFactor * 0.09);
      if (anim.leftEar) anim.leftEar.rotation.z = 0.24 + earWiggle;
      if (anim.rightEar) anim.rightEar.rotation.z = -0.24 - earWiggle;
    } else if (id === 'monk_bear') {
      if (anim.robeHem) {
        anim.robeHem.rotation.x =
          0.16 + speedFactor * 0.56 + Math.sin(elapsedSec * 8.5) * (0.04 + 0.09 * speedFactor);
      }
      if (anim.prayerBeads) {
        anim.prayerBeads.rotation.z =
          Math.sin(elapsedSec * (3.2 + speedFactor * 4)) * 0.07 - steer * 0.14;
        anim.prayerBeads.rotation.x = speedFactor * 0.12 + pose.breath * 0.03;
      }
      if (anim.leftEar && anim.rightEar) {
        const earFlick = Math.pow(Math.max(0, Math.sin(elapsedSec * 2.1)), 10) * 0.18;
        anim.leftEar.rotation.z = earFlick;
        anim.rightEar.rotation.z = -earFlick;
      }
    } else if (id === 'kun_toy') {
      if (anim.miniBasketball) {
        anim.miniBasketball.rotation.y = elapsedSec * 4.0;
        anim.miniBasketball.rotation.x = elapsedSec * 2.2;
        anim.miniBasketball.position.y = 0.88 + Math.sin(elapsedSec * 3.6) * 0.08;
      }
      if (anim.hairGroup) {
        anim.hairGroup.rotation.x =
          -speedFactor * 0.16 + Math.sin(elapsedSec * 9.0) * 0.04 * speedFactor;
      }
    }
  }

  /**
   * Realistic fluffy Capybara inspired by the user's real photo:
   * - Rich chestnut-umber undercoat + 5 volumetric fur shell layers with warm sunlit amber tips
   * - Authentic flat-topped squared muzzle, dark cleft nose, serene blinking squinting eyes
   * - Twitching small dark-rimmed ears, breathing ribcage, articulated handlebar paws
   * - Signature glossy tangerine + leaf wobbling gently on crown
   */
  private buildCapybara(parent: THREE.Group): void {
    const furMat = this.pbr.createPhysicalMaterial('fur_capybara', {
      name: 'Capybara_Fur',
      colorHex: 0x723b1d, // rich authentic chestnut-mahogany matching real capybara photo
      normalScale: 0.56,
    });
    const chestFurMat = this.pbr.createPhysicalMaterial('fur_capybara', {
      name: 'Capybara_BellyFur',
      colorHex: 0x965731,
      normalScale: 0.4,
    });
    const darkSnoutMat = new THREE.MeshPhysicalMaterial({
      name: 'Capybara_DarkAccent',
      color: 0x261812,
      roughness: 0.44,
      metalness: 0.02,
      clearcoat: 0.16,
    });
    const eyeMat = new THREE.MeshPhysicalMaterial({
      name: 'Capybara_Eye',
      color: 0x100c0a,
      roughness: 0.08,
      clearcoat: 1.0,
    });
    const eyelidMat = new THREE.MeshStandardMaterial({
      name: 'Capybara_Eyelid',
      color: 0x623219,
      roughness: 0.88,
    });
    const innerEarMat = new THREE.MeshStandardMaterial({
      name: 'Capybara_InnerEar',
      color: 0x3b2217,
      roughness: 0.82,
    });
    const whiskerMat = new THREE.MeshStandardMaterial({
      name: 'Capybara_Whisker',
      color: 0x2b1a12,
      roughness: 0.65,
    });
    const tangerineMat = new THREE.MeshPhysicalMaterial({
      name: 'Capybara_Tangerine',
      color: 0xff8210,
      roughness: 0.22,
      metalness: 0.0,
      clearcoat: 0.92,
      clearcoatRoughness: 0.12,
    });
    const leafMat = new THREE.MeshStandardMaterial({
      name: 'Capybara_TangerineLeaf',
      color: 0x369432,
      roughness: 0.46,
    });

    const furOpts: FurShellOptions = {
      shellCount: 5,
      maxLength: 0.038,
      gravityDroop: 0.44,
      rootColorHex: 0x592b13,
      tipColorHex: 0xb26635,
      roughness: 0.93,
    };

    // 1. Plump muscular pear-shaped torso + thick neck blending naturally into shoulders
    const torsoGroup = new THREE.Group();
    torsoGroup.name = 'Capybara_TorsoGroup';
    torsoGroup.position.set(0, 0.02, -0.04);

    const torsoGeo = createSculptedLathe(
      [
        [0.01, 0.0],
        [0.24, 0.04],
        [0.36, 0.16],
        [0.37, 0.34],
        [0.32, 0.52],
        [0.25, 0.68],
        [0.19, 0.78],
        [0.01, 0.82],
      ],
      28
    );
    const torso = new THREE.Mesh(torsoGeo, furMat);
    torso.name = 'Capybara_Torso';
    torso.scale.set(0.95, 1.0, 1.14);
    this.addVolumetricFurShells(torso, furOpts);
    torsoGroup.add(torso);

    // Warm lighter chestnut chest patch
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 16), chestFurMat);
    belly.scale.set(0.84, 1.08, 0.65);
    belly.position.set(0, 0.38, 0.21);
    this.addVolumetricFurShells(belly, { ...furOpts, maxLength: 0.028, tipColorHex: 0xdca06a });
    torsoGroup.add(belly);

    // Articulated hind legs & paws (pedaling on bicycle/unicycle, kicking on scooter, tucked on moto!)
    let leftLeg!: THREE.Group;
    let rightLeg!: THREE.Group;
    for (const side of [-1, 1]) {
      const legPivot = new THREE.Group();
      legPivot.name = side < 0 ? 'Capybara_LeftLeg' : 'Capybara_RightLeg';
      legPivot.position.set(side * 0.22, 0.19, -0.02);
      legPivot.userData.basePosY = 0.19;
      legPivot.userData.basePosZ = -0.02;

      const haunch = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 12), furMat);
      haunch.scale.set(0.74, 0.96, 1.12);
      haunch.position.set(0, -0.04, 0.0);
      this.addVolumetricFurShells(haunch, { ...furOpts, maxLength: 0.028, shellCount: 3 });
      legPivot.add(haunch);

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.052, 0.3, 12), furMat);
      shin.position.set(0, -0.24, 0.04);
      shin.rotation.x = 0.14;
      legPivot.add(shin);

      const foot = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), darkSnoutMat);
      foot.scale.set(0.86, 0.52, 1.38);
      foot.position.set(0, -0.39, 0.09);
      legPivot.add(foot);

      parent.add(legPivot);
      if (side < 0) leftLeg = legPivot;
      else rightLeg = legPivot;
    }
    parent.add(torsoGroup);

    // 2. Sculpted Authentic Capybara Head (flat-topped elongated squared snout, serene squinting eyes)
    const headGroup = new THREE.Group();
    headGroup.name = 'Capybara_Head';
    headGroup.position.set(0, 0.75, 0.11);

    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 18), furMat);
    cranium.scale.set(0.96, 0.86, 1.08);
    this.addVolumetricFurShells(cranium, { ...furOpts, maxLength: 0.028 });
    headGroup.add(cranium);

    // Authentic long flat-topped squared Capybara muzzle
    const muzzleGeo = createSculptedLathe(
      [
        [0.01, 0.0],
        [0.14, 0.02],
        [0.16, 0.14],
        [0.175, 0.27],
        [0.185, 0.36],
        [0.01, 0.39],
      ],
      22
    );
    muzzleGeo.rotateX(Math.PI / 2);
    const muzzle = new THREE.Mesh(muzzleGeo, furMat);
    muzzle.name = 'Capybara_Snout';
    muzzle.scale.set(0.92, 0.84, 1.0);
    muzzle.position.set(0, -0.025, 0.05);
    this.addVolumetricFurShells(muzzle, { ...furOpts, maxLength: 0.024, tipColorHex: 0xa25b2e });
    headGroup.add(muzzle);

    // Soft chubby cheek jowls
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 12), chestFurMat);
      cheek.scale.set(0.82, 0.78, 1.05);
      cheek.position.set(side * 0.125, -0.065, 0.13);
      this.addVolumetricFurShells(cheek, { ...furOpts, maxLength: 0.02, shellCount: 3 });
      headGroup.add(cheek);
    }

    // Dark broad nose pad & twin nostrils at the tip of the flat snout
    const noseBridge = new THREE.Mesh(new THREE.SphereGeometry(0.068, 16, 12), darkSnoutMat);
    noseBridge.scale.set(1.18, 0.76, 0.52);
    noseBridge.position.set(0, 0.025, 0.415);
    headGroup.add(noseBridge);

    for (const side of [-1, 1]) {
      const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), eyeMat);
      nostril.position.set(side * 0.044, 0.015, 0.435);
      headGroup.add(nostril);

      // Subtle tactile whiskers radiating from muzzle sides
      for (let w = 0; w < 3; w++) {
        const whisker = new THREE.Mesh(
          new THREE.CylinderGeometry(0.0025, 0.001, 0.11, 4),
          whiskerMat
        );
        whisker.rotation.z = side * (Math.PI / 2 + (w - 1) * 0.14);
        whisker.rotation.y = -side * 0.35;
        whisker.position.set(side * 0.14, -0.04 + (w - 1) * 0.022, 0.33);
        headGroup.add(whisker);
      }
    }

    // High-set serene squinting eyes WITH animated blinking eyelids
    let leftEyelid!: THREE.Mesh;
    let rightEyelid!: THREE.Mesh;
    for (const side of [-1, 1]) {
      const eyeBall = new THREE.Mesh(new THREE.SphereGeometry(0.028, 14, 10), eyeMat);
      eyeBall.scale.set(0.82, 0.62, 0.9);
      eyeBall.position.set(side * 0.145, 0.075, 0.13);
      headGroup.add(eyeBall);

      // Animated upper eyelid that smoothly closes to blink!
      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 10), eyelidMat);
      lid.scale.set(0.9, 0.2, 1.0);
      lid.position.set(side * 0.146, 0.088, 0.134);
      headGroup.add(lid);
      if (side < 0) leftEyelid = lid;
      else rightEyelid = lid;
    }

    // Small rounded dark-rimmed Capybara ears (independently twitching!)
    let leftEar!: THREE.Group;
    let rightEar!: THREE.Group;
    for (const side of [-1, 1]) {
      const earPivot = new THREE.Group();
      earPivot.position.set(side * 0.155, 0.155, -0.045);
      earPivot.rotation.z = -side * 0.28;
      earPivot.rotation.y = side * 0.22;

      const outerEar = new THREE.Mesh(new THREE.SphereGeometry(0.056, 14, 10), furMat);
      outerEar.scale.set(0.42, 0.95, 0.88);
      this.addVolumetricFurShells(outerEar, { ...furOpts, maxLength: 0.015, shellCount: 3 });
      earPivot.add(outerEar);

      const innerEar = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), innerEarMat);
      innerEar.scale.set(0.32, 0.72, 0.65);
      innerEar.position.set(side * 0.01, -0.005, 0.014);
      earPivot.add(innerEar);

      headGroup.add(earPivot);
      if (side < 0) leftEar = earPivot;
      else rightEar = earPivot;
    }

    // Signature glossy sunlit tangerine + green stem & leaf resting snugly on Capybara's crown
    const tangerineGroup = new THREE.Group();
    tangerineGroup.name = 'Capybara_TangerineGroup';
    tangerineGroup.position.set(0, 0.242, 0.02);

    const fruit = new THREE.Mesh(new THREE.SphereGeometry(0.105, 22, 18), tangerineMat);
    fruit.scale.set(1.12, 0.82, 1.12);
    tangerineGroup.add(fruit);

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.014, 0.048, 8), leafMat);
    stem.position.y = 0.105;
    tangerineGroup.add(stem);

    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 8), leafMat);
    leaf.scale.set(1.65, 0.22, 0.75);
    leaf.position.set(0.055, 0.115, 0.01);
    leaf.rotation.z = 0.32;
    tangerineGroup.add(leaf);

    headGroup.add(tangerineGroup);
    parent.add(headGroup);

    // 3. Articulated Forelimbs reaching smoothly to grip & steer the handlebar
    let leftArm!: THREE.Group;
    let rightArm!: THREE.Group;
    for (const side of [-1, 1]) {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * 0.25, 0.56, 0.1);
      armPivot.userData.baseRotX = 0;
      armPivot.userData.baseRotY = 0;

      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(side * 0.05, -0.1, 0.22),
        new THREE.Vector3(side * 0.04, -0.2, 0.42),
      ]);
      const armMesh = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 14, 0.072, 12, false), furMat);
      this.addVolumetricFurShells(armMesh, { ...furOpts, maxLength: 0.022, shellCount: 3 });
      armPivot.add(armMesh);

      const paw = new THREE.Mesh(new THREE.SphereGeometry(0.068, 14, 10), darkSnoutMat);
      paw.scale.set(0.92, 0.72, 1.18);
      paw.position.set(side * 0.04, -0.2, 0.44);
      armPivot.add(paw);

      parent.add(armPivot);
      if (side < 0) leftArm = armPivot;
      else rightArm = armPivot;
    }

    parent.parent!.userData.animParts = {
      torso: torsoGroup,
      head: headGroup,
      tangerine: tangerineGroup,
      leftEar,
      rightEar,
      leftEyelid,
      rightEyelid,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
    };
  }

  /**
   * Graceful Living Pelican inspired by "追着落日蹬":
   * - Fluffy layered feather plumage shells, animated S-curved neck bobbing with cadence,
   * - Sculpted tapered golden beak + breathing throat pouch, blinking eyes,
   * - Articulated gliding/flapping wings & pedaling legs!
   */
  private buildPelican(parent: THREE.Group): void {
    const featherMat = this.pbr.createPhysicalMaterial('feathers_pelican', {
      name: 'Pelican_Feathers',
      colorHex: 0xf6f0e4,
      normalScale: 0.42,
    });
    const wingTipMat = new THREE.MeshStandardMaterial({
      name: 'Pelican_WingTips',
      color: 0x3b4454,
      roughness: 0.82,
    });
    const beakMat = new THREE.MeshPhysicalMaterial({
      name: 'Pelican_Beak',
      color: 0xf4a538,
      roughness: 0.34,
      clearcoat: 0.35,
    });
    const pouchMat = new THREE.MeshStandardMaterial({
      name: 'Pelican_ThroatPouch',
      color: 0xe68828,
      roughness: 0.58,
    });
    const eyeMat = new THREE.MeshPhysicalMaterial({
      name: 'Pelican_Eye',
      color: 0x101318,
      roughness: 0.08,
      clearcoat: 0.95,
    });
    const eyelidMat = new THREE.MeshStandardMaterial({
      name: 'Pelican_Eyelid',
      color: 0xefe7d8,
      roughness: 0.78,
    });

    const plumageOpts: FurShellOptions = {
      shellCount: 4,
      maxLength: 0.024,
      gravityDroop: 0.5,
      rootColorHex: 0xe5dfd0,
      tipColorHex: 0xfffbf4,
      roughness: 0.88,
    };

    // Sculpted avian torso
    const torsoGroup = new THREE.Group();
    const bodyGeo = createSculptedLathe(
      [
        [0.01, 0.0],
        [0.2, 0.06],
        [0.32, 0.24],
        [0.31, 0.48],
        [0.22, 0.68],
        [0.12, 0.8],
        [0.01, 0.84],
      ],
      24
    );
    const body = new THREE.Mesh(bodyGeo, featherMat);
    body.name = 'Pelican_Torso';
    body.scale.set(0.9, 0.98, 1.24);
    body.position.set(0, 0.02, -0.06);
    this.addVolumetricFurShells(body, plumageOpts);
    torsoGroup.add(body);

    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.38, 12), featherMat);
    tail.rotation.x = -Math.PI * 0.62;
    tail.scale.set(1.25, 1.0, 0.45);
    tail.position.set(0, 0.24, -0.44);
    torsoGroup.add(tail);
    parent.add(torsoGroup);

    // Articulated S-curved neck pivot that bobs rhythmically
    const neckPivot = new THREE.Group();
    neckPivot.position.set(0, 0.68, 0.05);

    const neckCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.16, -0.08),
      new THREE.Vector3(0, 0.34, 0.02),
      new THREE.Vector3(0, 0.48, 0.11),
    ]);
    const neckMesh = new THREE.Mesh(new THREE.TubeGeometry(neckCurve, 18, 0.082, 14, false), featherMat);
    this.addVolumetricFurShells(neckMesh, { ...plumageOpts, maxLength: 0.018, shellCount: 3 });
    neckPivot.add(neckMesh);

    // Sculpted head + crest + tapered beak & breathing throat pouch
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.5, 0.12);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 20, 16), featherMat);
    head.scale.set(0.9, 0.92, 1.15);
    headGroup.add(head);

    const crest = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.18, 10), featherMat);
    crest.rotation.x = -0.95;
    crest.position.set(0, 0.09, -0.11);
    headGroup.add(crest);

    // Broad streamlined flat Pelican upper bill + elongated golden throat pouch underneath
    const upperBeak = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.064, 0.56, 14), beakMat);
    upperBeak.rotation.x = Math.PI / 2 + 0.04;
    upperBeak.scale.set(1.08, 1.0, 0.52);
    upperBeak.position.set(0, 0.012, 0.34);
    headGroup.add(upperBeak);

    const billHook = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.075, 10), beakMat);
    billHook.rotation.x = Math.PI * 0.72;
    billHook.position.set(0, -0.012, 0.625);
    headGroup.add(billHook);

    const pouch = new THREE.Mesh(new THREE.SphereGeometry(0.088, 18, 14), pouchMat);
    pouch.scale.set(0.72, 0.82, 2.75);
    pouch.position.set(0, -0.052, 0.34);
    headGroup.add(pouch);

    let leftEyelid!: THREE.Mesh;
    let rightEyelid!: THREE.Mesh;
    for (const side of [-1, 1]) {
      const eyeRing = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), beakMat);
      eyeRing.position.set(side * 0.112, 0.035, 0.06);
      headGroup.add(eyeRing);

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 10), eyeMat);
      eye.position.set(side * 0.128, 0.035, 0.068);
      headGroup.add(eye);

      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), eyelidMat);
      lid.scale.set(0.9, 0.18, 1.0);
      lid.position.set(side * 0.129, 0.048, 0.07);
      headGroup.add(lid);
      if (side < 0) leftEyelid = lid;
      else rightEyelid = lid;
    }
    neckPivot.add(headGroup);
    parent.add(neckPivot);

    // Articulated feathered wings
    const createWing = (side: -1 | 1): THREE.Group => {
      const wing = new THREE.Group();
      wing.position.set(side * 0.26, 0.5, -0.02);

      const mainBlade = new THREE.Mesh(new THREE.SphereGeometry(0.26, 18, 14), featherMat);
      mainBlade.scale.set(0.32, 0.78, 1.72);
      mainBlade.position.set(side * 0.07, -0.06, -0.08);
      this.addVolumetricFurShells(mainBlade, { ...plumageOpts, maxLength: 0.018, shellCount: 3 });
      wing.add(mainBlade);

      const tipBlade = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), wingTipMat);
      tipBlade.scale.set(0.24, 0.58, 1.55);
      tipBlade.position.set(side * 0.1, -0.14, -0.34);
      wing.add(tipBlade);

      return wing;
    };

    const leftWing = createWing(-1);
    const rightWing = createWing(1);
    parent.add(leftWing, rightWing);

    // Animated pedaling/perching/kicking legs
    let leftLeg!: THREE.Group;
    let rightLeg!: THREE.Group;
    for (const side of [-1, 1]) {
      const legPivot = new THREE.Group();
      legPivot.name = side < 0 ? 'Pelican_LeftLeg' : 'Pelican_RightLeg';
      legPivot.position.set(side * 0.12, 0.08, 0.05);
      legPivot.userData.basePosY = 0.08;
      legPivot.userData.basePosZ = 0.05;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.02, 0.42, 10), beakMat);
      leg.position.set(0, -0.2, 0.05);
      leg.rotation.x = 0.24;
      legPivot.add(leg);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.028, 0.16), pouchMat);
      foot.position.set(0, -0.39, 0.12);
      legPivot.add(foot);

      parent.add(legPivot);
      if (side < 0) leftLeg = legPivot;
      else rightLeg = legPivot;
    }

    parent.parent!.userData.animParts = {
      torso: torsoGroup,
      neck: neckPivot,
      head: headGroup,
      pouch,
      leftWing,
      rightWing,
      leftLeg,
      rightLeg,
      leftEyelid,
      rightEyelid,
    };
  }

  /**
   * Ultra-fluffy Koala (0.80x real size ratio) with 5 volumetric eucalyptus-grey fur shells,
   * twitching fuzzy ears, blinking eyes, breathing belly, and handlebar-hugging paws!
   */
  private buildKoala(parent: THREE.Group): void {
    const furMat = this.pbr.createPhysicalMaterial('fur_koala', {
      name: 'Koala_Fur',
      colorHex: 0x737c88,
      normalScale: 0.48,
    });
    const creamMat = new THREE.MeshStandardMaterial({
      name: 'Koala_CreamFur',
      color: 0xd8dce2,
      roughness: 0.92,
    });
    const noseMat = new THREE.MeshPhysicalMaterial({
      name: 'Koala_Nose',
      color: 0x1b1d22,
      roughness: 0.28,
      clearcoat: 0.35,
    });
    const eyeMat = new THREE.MeshPhysicalMaterial({
      name: 'Koala_Eye',
      color: 0x111317,
      roughness: 0.08,
      clearcoat: 0.95,
    });
    const eyelidMat = new THREE.MeshStandardMaterial({
      name: 'Koala_Eyelid',
      color: 0x727a86,
      roughness: 0.9,
    });

    const koalaFurOpts: FurShellOptions = {
      shellCount: 5,
      maxLength: 0.036,
      gravityDroop: 0.28,
      rootColorHex: 0x545d69,
      tipColorHex: 0xa6aeb9,
      roughness: 0.94,
    };

    const torsoGroup = new THREE.Group();
    const torsoGeo = createSculptedLathe(
      [
        [0.01, 0.0],
        [0.24, 0.06],
        [0.31, 0.22],
        [0.28, 0.44],
        [0.21, 0.62],
        [0.01, 0.68],
      ],
      22
    );
    const torso = new THREE.Mesh(torsoGeo, furMat);
    torso.position.y = 0.02;
    this.addVolumetricFurShells(torso, koalaFurOpts);
    torsoGroup.add(torso);

    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 14), creamMat);
    belly.scale.set(0.82, 1.05, 0.62);
    belly.position.set(0, 0.31, 0.16);
    this.addVolumetricFurShells(belly, { ...koalaFurOpts, maxLength: 0.028, rootColorHex: 0xcfd4dc, tipColorHex: 0xf4f6f9 });
    torsoGroup.add(belly);
    parent.add(torsoGroup);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.72, 0.06);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 22, 18), furMat);
    head.scale.set(1.06, 0.96, 0.98);
    this.addVolumetricFurShells(head, { ...koalaFurOpts, maxLength: 0.032 });
    headGroup.add(head);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.088, 16, 14), noseMat);
    nose.scale.set(0.84, 1.24, 0.76);
    nose.position.set(0, -0.01, 0.225);
    headGroup.add(nose);

    let leftEar!: THREE.Group;
    let rightEar!: THREE.Group;
    let leftEyelid!: THREE.Mesh;
    let rightEyelid!: THREE.Mesh;

    for (const side of [-1, 1]) {
      const earPivot = new THREE.Group();
      earPivot.position.set(side * 0.245, 0.085, -0.02);
      earPivot.rotation.z = -side * 0.24;

      const earOuter = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), furMat);
      earOuter.scale.set(0.95, 1.08, 0.44);
      this.addVolumetricFurShells(earOuter, { ...koalaFurOpts, maxLength: 0.034 });
      earPivot.add(earOuter);

      const earInner = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 10), creamMat);
      earInner.scale.set(0.88, 0.96, 0.32);
      earInner.position.set(side * 0.01, -0.01, 0.03);
      earPivot.add(earInner);

      headGroup.add(earPivot);
      if (side < 0) leftEar = earPivot;
      else rightEar = earPivot;

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), eyeMat);
      eye.position.set(side * 0.1, 0.055, 0.215);
      headGroup.add(eye);

      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.033, 10, 8), eyelidMat);
      lid.scale.set(0.9, 0.18, 1.0);
      lid.position.set(side * 0.1, 0.068, 0.219);
      headGroup.add(lid);
      if (side < 0) leftEyelid = lid;
      else rightEyelid = lid;
    }
    parent.add(headGroup);

    let leftArm!: THREE.Group;
    let rightArm!: THREE.Group;
    for (const side of [-1, 1]) {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * 0.23, 0.48, 0.08);
      armPivot.userData.baseRotX = 0;
      armPivot.userData.baseRotY = 0;

      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(side * 0.04, -0.04, 0.22),
        new THREE.Vector3(side * 0.02, -0.1, 0.4),
      ]);
      const armMesh = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 12, 0.068, 10, false), furMat);
      this.addVolumetricFurShells(armMesh, { ...koalaFurOpts, maxLength: 0.024, shellCount: 3 });
      armPivot.add(armMesh);

      parent.add(armPivot);
      if (side < 0) leftArm = armPivot;
      else rightArm = armPivot;
    }

    // Articulated fluffy koala legs & paws for all 6 vehicle postures
    let leftLeg!: THREE.Group;
    let rightLeg!: THREE.Group;
    for (const side of [-1, 1]) {
      const legPivot = new THREE.Group();
      legPivot.name = side < 0 ? 'Koala_LeftLeg' : 'Koala_RightLeg';
      legPivot.position.set(side * 0.17, 0.14, 0.01);
      legPivot.userData.basePosY = 0.14;
      legPivot.userData.basePosZ = 0.01;

      const thigh = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 10), furMat);
      thigh.scale.set(0.78, 1.05, 1.02);
      thigh.position.set(0, -0.06, 0.01);
      this.addVolumetricFurShells(thigh, { ...koalaFurOpts, maxLength: 0.024, shellCount: 3 });
      legPivot.add(thigh);

      const calf = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.046, 0.2, 10), furMat);
      calf.position.set(0, -0.21, 0.03);
      legPivot.add(calf);

      const paw = new THREE.Mesh(new THREE.SphereGeometry(0.058, 12, 10), noseMat);
      paw.scale.set(0.88, 0.54, 1.32);
      paw.position.set(0, -0.32, 0.07);
      legPivot.add(paw);

      parent.add(legPivot);
      if (side < 0) leftLeg = legPivot;
      else rightLeg = legPivot;
    }

    parent.parent!.userData.animParts = {
      torso: torsoGroup,
      head: headGroup,
      leftEar,
      rightEar,
      leftEyelid,
      rightEyelid,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
    };
  }

  /**
   * Towering 1.88x Monk Bear with 5-shell shaggy dark fur, breathing giant chest,
   * embroidered brocade kasaya robe, swaying 18 sandalwood prayer beads, and blinking eyes!
   */
  private buildMonkBear(parent: THREE.Group): void {
    const bearFurMat = this.pbr.createPhysicalMaterial('fur_bear', {
      name: 'MonkBear_Fur',
      colorHex: 0x262830,
      normalScale: 0.56,
    });
    const muzzleMat = new THREE.MeshStandardMaterial({
      name: 'MonkBear_Muzzle',
      color: 0x5c4738,
      roughness: 0.84,
    });
    const kasayaMat = this.pbr.createPhysicalMaterial('brocade_kasaya', {
      name: 'MonkBear_KasayaBrocade',
      colorHex: 0xb61d24,
      normalScale: 0.45,
    });
    const goldTrimMat = new THREE.MeshPhysicalMaterial({
      name: 'MonkBear_GoldTrim',
      color: 0xf0b83a,
      roughness: 0.28,
      metalness: 0.82,
    });
    const beadMat = new THREE.MeshPhysicalMaterial({
      name: 'MonkBear_SandalwoodBeads',
      color: 0x5a2314,
      roughness: 0.26,
      clearcoat: 0.72,
    });
    const eyeMat = new THREE.MeshPhysicalMaterial({
      name: 'MonkBear_Eye',
      color: 0x101114,
      roughness: 0.08,
      clearcoat: 0.95,
    });
    const eyelidMat = new THREE.MeshStandardMaterial({
      name: 'MonkBear_Eyelid',
      color: 0x2a2c35,
      roughness: 0.9,
    });

    const bearFurOpts: FurShellOptions = {
      shellCount: 5,
      maxLength: 0.036,
      gravityDroop: 0.45,
      rootColorHex: 0x1a1c22,
      tipColorHex: 0x4b4e5a,
      roughness: 0.94,
    };

    const torsoGroup = new THREE.Group();
    const torsoGeo = createSculptedLathe(
      [
        [0.01, 0.0],
        [0.34, 0.06],
        [0.44, 0.26],
        [0.42, 0.54],
        [0.35, 0.78],
        [0.24, 0.94],
        [0.01, 0.98],
      ],
      24
    );
    const torso = new THREE.Mesh(torsoGeo, bearFurMat);
    torso.position.y = 0.02;
    this.addVolumetricFurShells(torso, bearFurOpts);
    torsoGroup.add(torso);

    // Draped brocade kasaya sash
    const kasayaDrape = new THREE.Mesh(
      new THREE.CylinderGeometry(0.415, 0.455, 0.62, 24, 1, true, -Math.PI * 0.18, Math.PI * 1.48),
      kasayaMat
    );
    kasayaDrape.position.set(0, 0.44, 0);
    kasayaDrape.rotation.z = 0.24;
    torsoGroup.add(kasayaDrape);

    const shoulderSash = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.062, 12, 28), kasayaMat);
    shoulderSash.position.set(0.04, 0.62, 0.02);
    shoulderSash.rotation.set(0.55, 0.28, -0.68);
    torsoGroup.add(shoulderSash);

    const goldClasp = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.016, 10, 20), goldTrimMat);
    goldClasp.position.set(-0.22, 0.76, 0.28);
    goldClasp.rotation.y = -0.5;
    torsoGroup.add(goldClasp);

    // Billowing back robe hem
    const robeHem = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.44, 0.05), kasayaMat);
    robeHem.name = 'MonkBear_RobeHem';
    robeHem.position.set(0, 0.26, -0.4);
    robeHem.rotation.x = 0.24;
    torsoGroup.add(robeHem);

    // Exactly 18 large sandalwood prayer beads (checked by unit tests!)
    const beadsGroup = new THREE.Group();
    beadsGroup.name = 'MonkBear_PrayerBeads18';
    const beadGeo = new THREE.SphereGeometry(0.04, 12, 10);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const bead = new THREE.Mesh(beadGeo, beadMat);
      bead.position.set(
        Math.sin(a) * 0.31,
        0.74 - Math.cos(a) * 0.16,
        Math.cos(a) * 0.29 + 0.13
      );
      beadsGroup.add(bead);
    }
    torsoGroup.add(beadsGroup);
    parent.add(torsoGroup);

    // Sculpted Bear Head with blinking eyes & twitching ears
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.08, 0.04);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 22, 18), bearFurMat);
    head.scale.set(1.04, 0.96, 1.0);
    this.addVolumetricFurShells(head, { ...bearFurOpts, maxLength: 0.03 });
    headGroup.add(head);

    const snout = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 12), muzzleMat);
    snout.scale.set(1.08, 0.85, 1.15);
    snout.position.set(0, -0.055, 0.235);
    headGroup.add(snout);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), eyeMat);
    nose.scale.set(1.22, 0.78, 0.85);
    nose.position.set(0, -0.015, 0.345);
    headGroup.add(nose);

    let leftEar!: THREE.Mesh;
    let rightEar!: THREE.Mesh;
    let leftEyelid!: THREE.Mesh;
    let rightEyelid!: THREE.Mesh;
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.088, 14, 12), bearFurMat);
      ear.position.set(side * 0.23, 0.23, -0.02);
      this.addVolumetricFurShells(ear, { ...bearFurOpts, maxLength: 0.02, shellCount: 3 });
      headGroup.add(ear);
      if (side < 0) leftEar = ear;
      else rightEar = ear;

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), eyeMat);
      eye.position.set(side * 0.105, 0.06, 0.248);
      headGroup.add(eye);

      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.031, 10, 8), eyelidMat);
      lid.scale.set(0.9, 0.18, 1.0);
      lid.position.set(side * 0.105, 0.072, 0.252);
      headGroup.add(lid);
      if (side < 0) leftEyelid = lid;
      else rightEyelid = lid;
    }
    parent.add(headGroup);

    // Muscular furry arms gripping handlebar
    let leftArm!: THREE.Group;
    let rightArm!: THREE.Group;
    for (const side of [-1, 1]) {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * 0.36, 0.72, 0.06);
      armPivot.userData.baseRotX = 0;
      armPivot.userData.baseRotY = 0;

      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(side * 0.05, -0.14, 0.24),
        new THREE.Vector3(side * 0.0, -0.26, 0.44),
      ]);
      const armMesh = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 12, 0.095, 12, false), bearFurMat);
      this.addVolumetricFurShells(armMesh, { ...bearFurOpts, maxLength: 0.026, shellCount: 3 });
      armPivot.add(armMesh);
      parent.add(armPivot);
      if (side < 0) leftArm = armPivot;
      else rightArm = armPivot;
    }

    // Articulated sturdy bear legs & woven monk sandals for all 6 vehicle postures
    const sandalMat = new THREE.MeshStandardMaterial({
      name: 'MonkBear_Sandal',
      color: 0x9b7a4b,
      roughness: 0.88,
    });
    let leftLeg!: THREE.Group;
    let rightLeg!: THREE.Group;
    for (const side of [-1, 1]) {
      const legPivot = new THREE.Group();
      legPivot.name = side < 0 ? 'MonkBear_LeftLeg' : 'MonkBear_RightLeg';
      legPivot.position.set(side * 0.25, 0.16, 0.02);
      legPivot.userData.basePosY = 0.16;
      legPivot.userData.basePosZ = 0.02;

      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.092, 0.3, 12), bearFurMat);
      thigh.position.set(0, -0.15, 0.02);
      this.addVolumetricFurShells(thigh, { ...bearFurOpts, maxLength: 0.024, shellCount: 3 });
      legPivot.add(thigh);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.065, 0.22), sandalMat);
      foot.position.set(0, -0.32, 0.07);
      legPivot.add(foot);

      parent.add(legPivot);
      if (side < 0) leftLeg = legPivot;
      else rightLeg = legPivot;
    }

    parent.parent!.userData.animParts = {
      torso: torsoGroup,
      head: headGroup,
      robeHem,
      prayerBeads: beadsGroup,
      leftEar,
      rightEar,
      leftEyelid,
      rightEyelid,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
    };
  }

  /**
   * Stylized Designer Toy Character (1.12x) with expressive blinking eyes, wind-blown
   * silver parted hair locks, denim overalls, steering arms, and orbiting mini basketball!
   */
  private buildKunDesignerToy(parent: THREE.Group): void {
    const vinylSkinMat = new THREE.MeshPhysicalMaterial({
      name: 'KunToy_VinylSkin',
      color: 0xfae1d0,
      roughness: 0.34,
      clearcoat: 0.3,
    });
    const shirtMat = new THREE.MeshStandardMaterial({
      name: 'KunToy_DarkTee',
      color: 0x1b1e28,
      roughness: 0.78,
    });
    const denimMat = this.pbr.createPhysicalMaterial('denim_overalls', {
      name: 'KunToy_DenimOveralls',
      colorHex: 0x2f5a96,
      normalScale: 0.44,
    });
    const silverHairMat = new THREE.MeshPhysicalMaterial({
      name: 'KunToy_SilverHair',
      color: 0xdbe2ec,
      roughness: 0.26,
      metalness: 0.38,
      clearcoat: 0.55,
    });
    const basketballMat = new THREE.MeshStandardMaterial({
      name: 'KunToy_MiniBasketball',
      color: 0xe86c1c,
      roughness: 0.54,
    });
    const eyeMat = new THREE.MeshPhysicalMaterial({
      name: 'KunToy_Eye',
      color: 0x151822,
      roughness: 0.06,
      clearcoat: 1.0,
    });
    const eyelidMat = new THREE.MeshStandardMaterial({
      name: 'KunToy_Eyelid',
      color: 0xf4d5c2,
      roughness: 0.45,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      name: 'KunToy_BrassBuckle',
      color: 0xf0be42,
      roughness: 0.25,
      metalness: 0.88,
    });

    const torsoGroup = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.52, 20), shirtMat);
    torso.position.y = 0.36;
    torsoGroup.add(torso);

    const overallsBody = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.34, 20), denimMat);
    overallsBody.position.y = 0.24;
    torsoGroup.add(overallsBody);

    const bib = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.05), denimMat);
    bib.position.set(0, 0.45, 0.205);
    torsoGroup.add(bib);

    for (const side of [-1, 1]) {
      const strapCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.1, 0.52, 0.2),
        new THREE.Vector3(side * 0.13, 0.65, 0.02),
        new THREE.Vector3(side * 0.11, 0.48, -0.2),
      ]);
      const strap = new THREE.Mesh(new THREE.TubeGeometry(strapCurve, 12, 0.022, 8, false), denimMat);
      torsoGroup.add(strap);

      const button = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.015, 10), brassMat);
      button.rotation.x = Math.PI / 2;
      button.position.set(side * 0.095, 0.51, 0.232);
      torsoGroup.add(button);
    }
    parent.add(torsoGroup);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.87, 0.02);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.265, 24, 20), vinylSkinMat);
    headGroup.add(head);

    // Wind-animated silver parted designer hair locks
    const hairGroup = new THREE.Group();
    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.278, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.62),
      silverHairMat
    );
    hairCap.position.y = 0.015;
    hairGroup.add(hairCap);

    for (const side of [-1, 1]) {
      const lock = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 12), silverHairMat);
      lock.scale.set(0.74, 1.32, 0.84);
      lock.position.set(side * 0.165, 0.09, 0.165);
      lock.rotation.z = side * 0.34;
      hairGroup.add(lock);
    }
    headGroup.add(hairGroup);

    let leftEyelid!: THREE.Mesh;
    let rightEyelid!: THREE.Mesh;
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 14, 10), eyeMat);
      eye.position.set(side * 0.095, -0.02, 0.242);
      headGroup.add(eye);

      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.037, 10, 8), eyelidMat);
      lid.scale.set(0.95, 0.18, 1.0);
      lid.position.set(side * 0.095, -0.004, 0.246);
      headGroup.add(lid);
      if (side < 0) leftEyelid = lid;
      else rightEyelid = lid;
    }
    parent.add(headGroup);

    let leftArm!: THREE.Group;
    let rightArm!: THREE.Group;
    for (const side of [-1, 1]) {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * 0.22, 0.52, 0.04);
      armPivot.userData.baseRotX = 0;
      armPivot.userData.baseRotY = 0;

      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(side * 0.05, -0.08, 0.2),
        new THREE.Vector3(side * 0.03, -0.14, 0.38),
      ]);
      const arm = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 10, 0.054, 10, false), shirtMat);
      armPivot.add(arm);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 10), vinylSkinMat);
      hand.position.set(side * 0.03, -0.14, 0.4);
      armPivot.add(hand);

      parent.add(armPivot);
      if (side < 0) leftArm = armPivot;
      else rightArm = armPivot;
    }

    // Floating spinning mini basketball charm (checked by unit tests!)
    const ballGroup = new THREE.Group();
    ballGroup.name = 'KunToy_FloatingBasketball';
    ballGroup.position.set(0.46, 0.88, -0.04);

    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.12, 20, 16), basketballMat);
    ballGroup.add(ball);

    const seamMat = new THREE.MeshStandardMaterial({ color: 0x16181e, roughness: 0.7 });
    const seam1 = new THREE.Mesh(new THREE.TorusGeometry(0.121, 0.008, 8, 28), seamMat);
    const seam2 = seam1.clone();
    seam2.rotation.y = Math.PI / 2;
    ballGroup.add(seam1, seam2);
    parent.add(ballGroup);

    // Articulated denim trouser legs & street basketball sneakers for all 6 vehicle postures
    const sneakerMat = new THREE.MeshStandardMaterial({
      name: 'KunToy_Sneaker',
      color: 0xeff2f7,
      roughness: 0.42,
    });
    const soleMat = new THREE.MeshStandardMaterial({
      name: 'KunToy_SneakerSole',
      color: 0x1a1e28,
      roughness: 0.78,
    });
    let leftLeg!: THREE.Group;
    let rightLeg!: THREE.Group;
    for (const side of [-1, 1]) {
      const legPivot = new THREE.Group();
      legPivot.name = side < 0 ? 'KunToy_LeftLeg' : 'KunToy_RightLeg';
      legPivot.position.set(side * 0.135, 0.13, 0.02);
      legPivot.userData.basePosY = 0.13;
      legPivot.userData.basePosZ = 0.02;

      const trouser = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.062, 0.28, 12), denimMat);
      trouser.position.set(0, -0.14, 0.02);
      legPivot.add(trouser);

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.068, 0.175), sneakerMat);
      shoe.position.set(0, -0.3, 0.06);
      legPivot.add(shoe);

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.022, 0.18), soleMat);
      sole.position.set(0, -0.335, 0.06);
      legPivot.add(sole);

      parent.add(legPivot);
      if (side < 0) leftLeg = legPivot;
      else rightLeg = legPivot;
    }

    parent.parent!.userData.animParts = {
      torso: torsoGroup,
      head: headGroup,
      hairGroup,
      miniBasketball: ballGroup,
      leftEyelid,
      rightEyelid,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
    };
  }
}
