import * as THREE from 'three';
import { getCharacterConfig } from '../config/catalog';
import type { CharacterId } from '../types';
import { PbrTextureFactory } from './PbrTextureFactory';

export interface CharacterBuildResult {
  root: THREE.Group;
  characterId: CharacterId;
  sizeMultiplier: number;
}

/**
 * Builds the 5 procedural multi-part PBR characters while strictly preserving
 * real-world size ratios (e.g., Monk Bear 1.88x vs Koala 0.80x).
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

    // Preserve authentic size difference
    root.scale.setScalar(config.sizeMultiplier);
    root.userData.characterId = characterId;
    root.userData.sizeMultiplier = config.sizeMultiplier;

    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    return {
      root,
      characterId,
      sizeMultiplier: config.sizeMultiplier,
    };
  }

  public updateAnimation(
    root: THREE.Group,
    elapsedSec: number,
    speed: number,
    steer: number
  ): void {
    const id = root.userData.characterId as CharacterId | undefined;
    const anim = root.userData.animParts as Record<string, THREE.Object3D> | undefined;
    if (!id || !anim) return;

    const speedFactor = Math.min(1, Math.abs(speed) / 40);

    if (id === 'capybara') {
      if (anim.head) {
        anim.head.rotation.x = Math.sin(elapsedSec * 2.2) * 0.045;
        anim.head.rotation.y = steer * 0.18;
      }
      if (anim.tangerine) {
        anim.tangerine.rotation.z = Math.sin(elapsedSec * (3.5 + speedFactor * 4)) * (0.06 + speedFactor * 0.12);
        anim.tangerine.position.y = 1.07 + Math.abs(Math.sin(elapsedSec * 5)) * 0.012 * speedFactor;
      }
    } else if (id === 'pelican') {
      const flap = Math.sin(elapsedSec * (5 + speedFactor * 9)) * (0.12 + speedFactor * 0.28);
      if (anim.leftWing) anim.leftWing.rotation.z = 0.25 + flap;
      if (anim.rightWing) anim.rightWing.rotation.z = -0.25 - flap;
    } else if (id === 'koala') {
      if (anim.head) {
        anim.head.rotation.y = steer * 0.22;
        anim.head.rotation.z = -steer * 0.1;
      }
    } else if (id === 'monk_bear') {
      if (anim.robeHem) {
        anim.robeHem.rotation.x = 0.15 + speedFactor * 0.55 + Math.sin(elapsedSec * 8) * 0.08 * speedFactor;
      }
      if (anim.head) {
        anim.head.rotation.y = steer * 0.15;
      }
    } else if (id === 'kun_toy') {
      if (anim.miniBasketball) {
        anim.miniBasketball.rotation.y = elapsedSec * 3.4;
        anim.miniBasketball.rotation.x = elapsedSec * 1.9;
        anim.miniBasketball.position.y = 0.85 + Math.sin(elapsedSec * 3.2) * 0.07;
      }
      if (anim.head) {
        anim.head.rotation.y = steer * 0.25;
      }
    }
  }

  private buildCapybara(parent: THREE.Group): void {
    const furMat = this.pbr.createPhysicalMaterial('fur_capybara', {
      name: 'Capybara_Fur',
      colorHex: 0x8b6242,
    });
    const darkMat = new THREE.MeshPhysicalMaterial({
      name: 'Capybara_DarkAccent',
      color: 0x261d17,
      roughness: 0.55,
      metalness: 0.05,
    });
    const tangerineMat = new THREE.MeshPhysicalMaterial({
      name: 'Capybara_Tangerine',
      color: 0xff7b00,
      roughness: 0.22,
      metalness: 0.0,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
    });
    const leafMat = new THREE.MeshPhysicalMaterial({
      name: 'Capybara_TangerineLeaf',
      color: 0x2f8f2f,
      roughness: 0.45,
    });

    // Plump seated torso
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.34, 10, 18), furMat);
    torso.name = 'Capybara_Torso';
    torso.position.set(0, 0.4, -0.02);
    torso.rotation.x = 0.18;
    parent.add(torso);

    // Head group with iconic rectangular capybara snout
    const headGroup = new THREE.Group();
    headGroup.name = 'Capybara_Head';
    headGroup.position.set(0, 0.78, 0.12);

    const cranium = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.27, 0.42), furMat);
    cranium.position.set(0, 0.04, 0.06);
    headGroup.add(cranium);

    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.2, 0.22), furMat);
    snout.position.set(0, 0.0, 0.28);
    headGroup.add(snout);

    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.05), darkMat);
    nose.position.set(0, 0.04, 0.39);
    headGroup.add(nose);

    // Calm half-closed squinted eyes
    const leftEye = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.022, 0.08), darkMat);
    leftEye.position.set(-0.155, 0.09, 0.14);
    const rightEye = leftEye.clone();
    rightEye.position.x = 0.155;
    headGroup.add(leftEye, rightEye);

    // Rounded small ears
    const earGeo = new THREE.SphereGeometry(0.055, 10, 10);
    const leftEar = new THREE.Mesh(earGeo, furMat);
    leftEar.position.set(-0.14, 0.18, -0.04);
    const rightEar = leftEar.clone();
    rightEar.position.x = 0.14;
    headGroup.add(leftEar, rightEar);

    parent.add(headGroup);

    // Glossy tangerine on top of head
    const tangerineGroup = new THREE.Group();
    tangerineGroup.name = 'Capybara_TangerineGroup';
    tangerineGroup.position.set(0, 1.07, 0.14);

    const orange = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 14), tangerineMat);
    orange.scale.set(1.08, 0.88, 1.08);
    tangerineGroup.add(orange);

    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.015, 0.035), leafMat);
    leaf.position.set(0.035, 0.09, 0);
    leaf.rotation.z = 0.35;
    tangerineGroup.add(leaf);
    parent.add(tangerineGroup);

    // Arms reaching forward to handlebars
    const armGeo = new THREE.CapsuleGeometry(0.075, 0.3, 6, 12);
    const leftArm = new THREE.Mesh(armGeo, furMat);
    leftArm.position.set(-0.22, 0.5, 0.24);
    leftArm.rotation.x = 1.15;
    const rightArm = leftArm.clone();
    rightArm.position.x = 0.22;
    parent.add(leftArm, rightArm);

    parent.parent!.userData.animParts = {
      head: headGroup,
      tangerine: tangerineGroup,
    };
  }

  private buildPelican(parent: THREE.Group): void {
    const featherMat = this.pbr.createPhysicalMaterial('feathers_pelican', {
      name: 'Pelican_Feathers',
      colorHex: 0xf4f0e6,
    });
    const beakMat = new THREE.MeshPhysicalMaterial({
      name: 'Pelican_Beak',
      color: 0xf09c2b,
      roughness: 0.35,
      clearcoat: 0.3,
    });
    const eyeMat = new THREE.MeshStandardMaterial({
      name: 'Pelican_Eyes',
      color: 0x16191f,
      roughness: 0.2,
    });

    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 14), featherMat);
    torso.scale.set(0.95, 1.25, 1.05);
    torso.position.set(0, 0.4, 0);
    parent.add(torso);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.36, 12), featherMat);
    neck.position.set(0, 0.76, 0.06);
    neck.rotation.x = 0.22;
    parent.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), featherMat);
    head.position.set(0, 0.96, 0.12);
    parent.add(head);

    // Long beak + throat pouch
    const upperBeak = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.42), beakMat);
    upperBeak.position.set(0, 0.97, 0.36);
    parent.add(upperBeak);

    const pouch = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 12), beakMat);
    pouch.scale.set(0.65, 0.95, 1.85);
    pouch.position.set(0, 0.87, 0.34);
    parent.add(pouch);

    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), eyeMat);
    eyeL.position.set(-0.11, 1.0, 0.19);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.11;
    parent.add(eyeL, eyeR);

    // Layered wings for wind vibration animation
    const wingGeo = new THREE.BoxGeometry(0.08, 0.34, 0.46);
    const leftWing = new THREE.Mesh(wingGeo, featherMat);
    leftWing.name = 'Pelican_LeftWing';
    leftWing.position.set(-0.31, 0.48, 0.02);
    leftWing.rotation.z = 0.25;

    const rightWing = new THREE.Mesh(wingGeo, featherMat);
    rightWing.name = 'Pelican_RightWing';
    rightWing.position.set(0.31, 0.48, 0.02);
    rightWing.rotation.z = -0.25;
    parent.add(leftWing, rightWing);

    parent.parent!.userData.animParts = {
      leftWing,
      rightWing,
    };
  }

  private buildKoala(parent: THREE.Group): void {
    const furMat = this.pbr.createPhysicalMaterial('fur_koala', {
      name: 'Koala_Fur',
      colorHex: 0x8d959e,
    });
    const innerEarMat = new THREE.MeshStandardMaterial({
      name: 'Koala_InnerEar',
      color: 0xe6e8eb,
      roughness: 0.92,
    });
    const noseMat = new THREE.MeshPhysicalMaterial({
      name: 'Koala_Nose',
      color: 0x1a1c20,
      roughness: 0.35,
      clearcoat: 0.25,
    });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.28, 10, 16), furMat);
    torso.position.set(0, 0.36, 0.02);
    torso.rotation.x = 0.28;
    parent.add(torso);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.72, 0.12);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 14), furMat);
    headGroup.add(head);

    // Iconic big oval black koala nose
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), noseMat);
    nose.scale.set(0.75, 1.25, 0.7);
    nose.position.set(0, -0.01, 0.21);
    headGroup.add(nose);

    // Big fluffy ears
    const earOuterGeo = new THREE.SphereGeometry(0.11, 12, 10);
    const earInnerGeo = new THREE.SphereGeometry(0.075, 10, 8);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earOuterGeo, furMat);
      ear.position.set(side * 0.23, 0.09, -0.02);
      const inner = new THREE.Mesh(earInnerGeo, innerEarMat);
      inner.position.set(side * 0.22, 0.08, 0.03);
      headGroup.add(ear, inner);
    }

    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), noseMat);
    eyeL.position.set(-0.09, 0.06, 0.18);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.09;
    headGroup.add(eyeL, eyeR);

    parent.add(headGroup);

    // Arms hugging handlebar tightly
    const armGeo = new THREE.CapsuleGeometry(0.065, 0.28, 6, 10);
    const armL = new THREE.Mesh(armGeo, furMat);
    armL.position.set(-0.18, 0.48, 0.24);
    armL.rotation.x = 1.22;
    const armR = armL.clone();
    armR.position.x = 0.18;
    parent.add(armL, armR);

    parent.parent!.userData.animParts = {
      head: headGroup,
    };
  }

  private buildMonkBear(parent: THREE.Group): void {
    const bearFurMat = this.pbr.createPhysicalMaterial('fur_bear', {
      name: 'MonkBear_Fur',
      colorHex: 0x1b1d22,
    });
    const kasayaMat = this.pbr.createPhysicalMaterial('brocade_kasaya', {
      name: 'MonkBear_Kasaya',
      colorHex: 0xa4161a,
    });
    const beadMat = new THREE.MeshPhysicalMaterial({
      name: 'MonkBear_RosewoodBeads',
      color: 0x4a1911,
      roughness: 0.28,
      clearcoat: 0.75,
    });
    const snoutMat = new THREE.MeshStandardMaterial({
      name: 'MonkBear_Snout',
      color: 0x3b3531,
      roughness: 0.75,
    });

    // Massive bear torso
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.38, 10, 18), bearFurMat);
    torso.position.set(0, 0.44, -0.02);
    parent.add(torso);

    // Brocade Kasaya sash draped diagonally across chest
    const kasayaTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.35, 0.46, 16), kasayaMat);
    kasayaTorso.position.set(0, 0.43, -0.01);
    kasayaTorso.rotation.z = 0.14;
    parent.add(kasayaTorso);

    // Flowing robe hem behind torso
    const robeHem = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.36, 0.08), kasayaMat);
    robeHem.name = 'MonkBear_RobeHem';
    robeHem.position.set(0, 0.34, -0.32);
    robeHem.rotation.x = 0.2;
    parent.add(robeHem);

    // 18 rosewood prayer beads around neck
    const beadsGroup = new THREE.Group();
    beadsGroup.name = 'MonkBear_PrayerBeads18';
    const beadGeo = new THREE.SphereGeometry(0.036, 10, 8);
    const beadCount = 18;
    for (let i = 0; i < beadCount; i++) {
      const angle = (i / beadCount) * Math.PI * 2;
      const bead = new THREE.Mesh(beadGeo, beadMat);
      bead.position.set(
        Math.cos(angle) * 0.24,
        0.66 - Math.sin(angle) * 0.14,
        Math.sin(angle) * 0.24 + 0.06
      );
      beadsGroup.add(bead);
    }
    parent.add(beadsGroup);

    // Bear head
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.88, 0.06);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 14), bearFurMat);
    headGroup.add(head);

    const snout = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), snoutMat);
    snout.scale.set(1.0, 0.82, 1.15);
    snout.position.set(0, -0.04, 0.2);
    headGroup.add(snout);

    const earGeo = new THREE.SphereGeometry(0.07, 10, 10);
    const earL = new THREE.Mesh(earGeo, bearFurMat);
    earL.position.set(-0.18, 0.2, 0);
    const earR = earL.clone();
    earR.position.x = 0.18;
    headGroup.add(earL, earR);

    parent.add(headGroup);

    // Bear arms
    const armGeo = new THREE.CapsuleGeometry(0.1, 0.32, 6, 12);
    const armL = new THREE.Mesh(armGeo, bearFurMat);
    armL.position.set(-0.32, 0.56, 0.22);
    armL.rotation.x = 1.1;
    const armR = armL.clone();
    armR.position.x = 0.32;
    parent.add(armL, armR);

    parent.parent!.userData.animParts = {
      head: headGroup,
      robeHem,
    };
  }

  private buildKunDesignerToy(parent: THREE.Group): void {
    // Compliant abstract Q-version designer vinyl toy silhouette
    const denimMat = this.pbr.createPhysicalMaterial('denim_overalls', {
      name: 'KunToy_DenimOveralls',
      colorHex: 0x2a4d7c,
    });
    const shirtMat = new THREE.MeshPhysicalMaterial({
      name: 'KunToy_VinylShirt',
      color: 0x20232b,
      roughness: 0.42,
      clearcoat: 0.35,
    });
    const vinylSkinMat = new THREE.MeshPhysicalMaterial({
      name: 'KunToy_VinylHead',
      color: 0xf6e3d4,
      roughness: 0.32,
      clearcoat: 0.45,
    });
    const silverHairMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'KunToy_SilverHair',
      colorHex: 0xd4dae4,
    });
    const brassMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'KunToy_BrassBuckle',
      colorHex: 0xe3b341,
    });
    const basketballMat = new THREE.MeshPhysicalMaterial({
      name: 'KunToy_MiniBasketball',
      color: 0xd96b27,
      roughness: 0.58,
      clearcoat: 0.15,
    });

    // Stylized Q-toy torso + denim overalls
    const shirt = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.26, 8, 14), shirtMat);
    shirt.position.set(0, 0.4, 0);
    parent.add(shirt);

    const overalls = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.32, 14), denimMat);
    overalls.position.set(0, 0.33, 0);
    parent.add(overalls);

    // Overalls straps + brass buckles
    for (const side of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.28, 0.24), denimMat);
      strap.position.set(side * 0.11, 0.5, 0);
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.04), brassMat);
      buckle.position.set(side * 0.11, 0.46, 0.14);
      parent.add(strap, buckle);
    }

    // Abstract Q-toy vinyl head with silver middle-parted hairstyle
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.82, 0.04);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 16), vinylSkinMat);
    headGroup.add(head);

    // Abstract minimalist vinyl toy dot eyes (non-photorealistic compliance)
    const dotMat = new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.2 });
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), dotMat);
    eyeL.position.set(-0.08, 0.02, 0.22);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.08;
    headGroup.add(eyeL, eyeR);

    // Iconic silver middle-part hair wings
    const hairL = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 12), silverHairMat);
    hairL.scale.set(0.85, 1.1, 1.1);
    hairL.position.set(-0.12, 0.12, 0.01);
    hairL.rotation.z = 0.3;

    const hairR = hairL.clone();
    hairR.position.x = 0.12;
    hairR.rotation.z = -0.3;

    const hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.23, 14, 12), silverHairMat);
    hairBack.position.set(0, 0.06, -0.08);
    headGroup.add(hairL, hairR, hairBack);
    parent.add(headGroup);

    // Arms
    const armGeo = new THREE.CapsuleGeometry(0.06, 0.26, 6, 10);
    const armL = new THREE.Mesh(armGeo, shirtMat);
    armL.position.set(-0.22, 0.48, 0.2);
    armL.rotation.x = 1.15;
    const armR = armL.clone();
    armR.position.x = 0.22;
    parent.add(armL, armR);

    // Floating spinning mini basketball charm on the side
    const miniBasketball = new THREE.Group();
    miniBasketball.name = 'KunToy_FloatingBasketball';
    miniBasketball.position.set(0.46, 0.85, 0.1);

    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 14), basketballMat);
    miniBasketball.add(ball);

    const seamMat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.6 });
    const seam1 = new THREE.Mesh(new THREE.TorusGeometry(0.111, 0.006, 6, 24), seamMat);
    const seam2 = seam1.clone();
    seam2.rotation.y = Math.PI / 2;
    miniBasketball.add(seam1, seam2);
    parent.add(miniBasketball);

    parent.parent!.userData.animParts = {
      head: headGroup,
      miniBasketball,
    };
  }
}
