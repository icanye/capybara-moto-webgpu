import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PbrTextureFactory } from '../assets/PbrTextureFactory';
import { getCharacterConfig, getVehicleConfig } from '../config/catalog';
import {
  ALL_PBR_CHANNELS,
  type AssetManifest,
  type CharacterId,
  type PbrChannel,
  type PbrChannelMap,
  type ScenePresetId,
  type TransformOverride,
  type VehicleId,
} from '../types';
import { StorageDB } from './StorageDB';

export interface ScannedMaterialEntry {
  meshName: string;
  materialName: string;
  material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
  channels: Record<PbrChannel, boolean>;
}

/**
 * Handles multi-format 3D import (GLB/GLTF/OBJ/FBX with Auto-Normalize),
 * multi-format export (GLB/GLTF/OBJ + 6-channel PNG + manifest.json),
 * and live 6-channel PBR texture hot-swapping backed by IndexedDB.
 */
export class AssetIOManager {
  public readonly db: StorageDB;
  private readonly gltfLoader = new GLTFLoader();
  private readonly objLoader = new OBJLoader();
  private readonly fbxLoader = new FBXLoader();
  private readonly gltfExporter = new GLTFExporter();
  private readonly objExporter = new OBJExporter();

  constructor(db = new StorageDB()) {
    this.db = db;
  }

  public detectFormat(fileName: string): 'glb' | 'gltf' | 'obj' | 'fbx' {
    const ext = fileName.split('.').pop()?.toLowerCase();
    if (ext === 'glb' || ext === 'gltf' || ext === 'obj' || ext === 'fbx') {
      return ext;
    }
    throw new Error(`Unsupported 3D model format: ${fileName}`);
  }

  /**
   * Auto-normalizes any imported 3D Object3D inside a clean alignment pivot so:
   * - Internal GLB/FBX root transforms and pivots are preserved intact
   * - Sideways-authored vehicles (X longer than Z) are auto-rotated 90° to align with driving +Z
   * - Scale matches real vehicle dimensions (e.g. motorcycle ~2.38m long, not shrunken to 1.55m)
   * - Exact post-transform bounding box sits flush on Y=0, centered on X/Z
   * - Suggested rider seat height is recorded for automatic saddle alignment
   */
  public autoNormalizeObject(
    object: THREE.Object3D,
    targetSize: number,
    options?: { slot?: 'character' | 'vehicle'; vehicleId?: VehicleId }
  ): THREE.Group {
    const wrapper = new THREE.Group();
    wrapper.name = 'NormalizedImportedAsset';

    const alignPivot = new THREE.Group();
    alignPivot.name = 'NormalizedAlignPivot';
    alignPivot.add(object);
    wrapper.add(alignPivot);

    wrapper.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(alignPivot);
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);

    const slot = options?.slot;
    const vehicleId = options?.vehicleId ?? 'motorcycle';

    // Auto-orient elongated vehicles exported along X axis to face along driving Z axis
    if (slot === 'vehicle' && vehicleId !== 'unicycle' && rawSize.x > rawSize.z * 1.18) {
      alignPivot.rotation.y = Math.PI / 2;
      wrapper.updateMatrixWorld(true);
    }

    const alignedBox = new THREE.Box3().setFromObject(alignPivot);
    const alignedSize = new THREE.Vector3();
    alignedBox.getSize(alignedSize);

    let scale: number;
    if (slot === 'vehicle') {
      const profile = this.getVehicleTargetProfile(vehicleId);
      if (vehicleId === 'unicycle') {
        scale = profile.height / Math.max(alignedSize.y, 0.001);
      } else {
        const byLength = profile.length / Math.max(alignedSize.z, 0.001);
        const resultingHeight = alignedSize.y * byLength;
        if (resultingHeight > profile.maxHeight) {
          scale = profile.maxHeight / Math.max(alignedSize.y, 0.001);
        } else if (resultingHeight < profile.minHeight && alignedSize.y > 0.001) {
          scale = profile.minHeight / alignedSize.y;
        } else {
          scale = byLength;
        }
      }
    } else {
      const maxDim = Math.max(alignedSize.x, alignedSize.y, alignedSize.z, 0.001);
      scale = targetSize / maxDim;
    }

    alignPivot.scale.setScalar(scale);
    wrapper.updateMatrixWorld(true);

    // Recompute exact world bounds AFTER rotation + scaling to guarantee flush Y=0 grounding
    const finalBox = new THREE.Box3().setFromObject(alignPivot);
    const finalCenter = new THREE.Vector3();
    const finalSize = new THREE.Vector3();
    finalBox.getCenter(finalCenter);
    finalBox.getSize(finalSize);

    alignPivot.position.set(-finalCenter.x, -finalBox.min.y, -finalCenter.z);
    wrapper.updateMatrixWorld(true);

    wrapper.userData.normalizedSize = {
      x: finalSize.x,
      y: finalSize.y,
      z: finalSize.z,
    };

    if (slot === 'vehicle') {
      const seatRatioByVehicle: Record<VehicleId, number> = {
        motorcycle: 0.68,
        sports_car: 0.56,
        scooter: 0.5,
        twist_car: 0.64,
        bicycle: 0.82,
        unicycle: 0.92,
      };
      const defaultSeatY = getVehicleConfig(vehicleId).seatOffset[1];
      const estimatedSeat = finalSize.y * seatRatioByVehicle[vehicleId];
      wrapper.userData.suggestedSeatY = Math.max(
        defaultSeatY * 0.65,
        Math.min(defaultSeatY * 1.35, estimatedSeat)
      );
    }

    return wrapper;
  }

  private getVehicleTargetProfile(vehicleId: VehicleId): {
    length: number;
    height: number;
    minHeight: number;
    maxHeight: number;
  } {
    switch (vehicleId) {
      case 'motorcycle':
        return { length: 2.38, height: 1.24, minHeight: 0.95, maxHeight: 1.56 };
      case 'sports_car':
        return { length: 3.45, height: 1.15, minHeight: 0.9, maxHeight: 1.55 };
      case 'scooter':
        return { length: 1.55, height: 1.2, minHeight: 0.9, maxHeight: 1.45 };
      case 'twist_car':
        return { length: 1.42, height: 0.72, minHeight: 0.52, maxHeight: 1.05 };
      case 'bicycle':
        return { length: 2.08, height: 1.12, minHeight: 0.92, maxHeight: 1.38 };
      case 'unicycle':
        return { length: 0.95, height: 1.04, minHeight: 0.85, maxHeight: 1.28 };
    }
  }

  public async parseModelBuffer(
    buffer: ArrayBuffer,
    fileName: string,
    slot: 'character' | 'vehicle',
    vehicleId?: VehicleId
  ): Promise<THREE.Group> {
    const format = this.detectFormat(fileName);
    const targetHeight = slot === 'character' ? 1.15 : 2.38;
    let parsed: THREE.Object3D;

    if (format === 'glb' || format === 'gltf') {
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        this.gltfLoader.parse(
          buffer,
          '',
          (res) => resolve(res),
          (err) => reject(err)
        );
      });
      parsed = gltf.scene;
    } else if (format === 'obj') {
      const text = new TextDecoder().decode(buffer);
      parsed = this.objLoader.parse(text);
    } else {
      parsed = this.fbxLoader.parse(buffer, '');
    }

    return this.autoNormalizeObject(parsed, targetHeight, {
      slot,
      vehicleId: slot === 'vehicle' ? (vehicleId ?? 'motorcycle') : undefined,
    });
  }

  public async importModelFile(
    file: File,
    slot: 'character' | 'vehicle',
    targetId: string,
    transform: TransformOverride
  ): Promise<THREE.Group> {
    const buffer = await file.arrayBuffer();
    const format = this.detectFormat(file.name);
    const normalized = await this.parseModelBuffer(
      buffer,
      file.name,
      slot,
      slot === 'vehicle' ? (targetId as VehicleId) : undefined
    );

    await this.db.saveCustomAsset({
      slot,
      targetId,
      fileName: file.name,
      format,
      data: buffer,
      transform,
      updatedAt: Date.now(),
    });

    return normalized;
  }

  public async updateCustomAssetTransform(
    slot: 'character' | 'vehicle',
    transform: TransformOverride
  ): Promise<void> {
    const existing = await this.db.getCustomAsset(slot).catch(() => null);
    if (!existing) return;
    await this.db.saveCustomAsset({
      ...existing,
      transform: { ...transform },
      updatedAt: Date.now(),
    });
  }

  public scanMaterials(root: THREE.Object3D): ScannedMaterialEntry[] {
    const results: ScannedMaterialEntry[] = [];
    const seen = new Set<string>();

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];

      for (const m of mats) {
        if (
          !(m instanceof THREE.MeshStandardMaterial) &&
          !(m instanceof THREE.MeshPhysicalMaterial)
        ) {
          continue;
        }
        const matName = m.name || `${mesh.name || 'Mesh'}_Material`;
        if (seen.has(matName)) continue;
        seen.add(matName);

        const channels = {} as Record<PbrChannel, boolean>;
        for (const ch of ALL_PBR_CHANNELS) {
          channels[ch] = PbrTextureFactory.getChannelTexture(m, ch) !== null;
        }

        results.push({
          meshName: mesh.name || 'UnnamedMesh',
          materialName: matName,
          material: m,
          channels,
        });
      }
    });

    return results;
  }

  public async hotSwapPbrChannel(
    material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
    channel: PbrChannel,
    texture: THREE.Texture,
    dataUrl?: string
  ): Promise<void> {
    texture.colorSpace =
      channel === 'albedo' || channel === 'emissive'
        ? THREE.SRGBColorSpace
        : THREE.NoColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.needsUpdate = true;

    PbrTextureFactory.applyChannelTexture(material, channel, texture);

    if (dataUrl) {
      const matName = material.name || 'UnnamedMaterial';
      await this.db.saveTextureOverride({
        key: `${matName}:${channel}`,
        materialName: matName,
        channel,
        dataUrl,
        updatedAt: Date.now(),
      });
    }
  }

  public async restoreDefaultChannel(
    material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
    channel: PbrChannel
  ): Promise<boolean> {
    const bundle = material.userData?.defaultBundle as PbrChannelMap | undefined;
    const matName = material.name || 'UnnamedMaterial';
    await this.db.deleteTextureOverride(`${matName}:${channel}`).catch(() => undefined);

    if (!bundle) {
      PbrTextureFactory.applyChannelTexture(material, channel, null);
      return false;
    }

    PbrTextureFactory.applyChannelTexture(material, channel, bundle[channel]);
    return true;
  }

  public async exportGLB(root: THREE.Object3D): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      this.gltfExporter.parse(
        root,
        (result) => {
          if (result instanceof ArrayBuffer) {
            resolve(result);
          } else {
            const json = JSON.stringify(result);
            resolve(new TextEncoder().encode(json).buffer);
          }
        },
        (err) => reject(err),
        { binary: true }
      );
    });
  }

  public async exportGLTF(root: THREE.Object3D): Promise<string> {
    return new Promise((resolve, reject) => {
      this.gltfExporter.parse(
        root,
        (result) => resolve(JSON.stringify(result, null, 2)),
        (err) => reject(err),
        { binary: false }
      );
    });
  }

  public exportOBJ(root: THREE.Object3D): string {
    return this.objExporter.parse(root);
  }

  public buildManifest(params: {
    root: THREE.Object3D;
    characterId: CharacterId;
    vehicleId: VehicleId;
    scenePresetId: ScenePresetId;
  }): AssetManifest {
    const charCfg = getCharacterConfig(params.characterId);
    const vehCfg = getVehicleConfig(params.vehicleId);
    const scanned = this.scanMaterials(params.root);

    return {
      version: '2.0.0',
      exportedAt: new Date().toISOString(),
      characterId: params.characterId,
      vehicleId: params.vehicleId,
      scenePresetId: params.scenePresetId,
      sockets: {
        Socket_Seat: [...vehCfg.seatOffset],
        Socket_Handlebar: [...vehCfg.handlebarOffset],
      },
      characterScale: charCfg.sizeMultiplier,
      materials: scanned.map((entry) => ({
        meshName: entry.meshName,
        materialName: entry.materialName,
        channels: entry.channels,
        roughness: entry.material.roughness,
        metalness: entry.material.metalness,
        clearcoat:
          entry.material instanceof THREE.MeshPhysicalMaterial
            ? entry.material.clearcoat
            : undefined,
      })),
    };
  }

  public async exportTextureChannelPng(
    material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
    channel: PbrChannel
  ): Promise<Blob | null> {
    const tex = PbrTextureFactory.getChannelTexture(material, channel);
    if (!tex || typeof document === 'undefined') return null;

    const img = tex.image as { width?: number; height?: number; data?: Uint8Array | Uint8ClampedArray } | HTMLImageElement | HTMLCanvasElement | undefined;
    if (!img) return null;

    const width = img.width || 128;
    const height = img.height || 128;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if ('data' in img && img.data) {
      const clamped = new Uint8ClampedArray(img.data);
      const imageData = new ImageData(clamped, width, height);
      ctx.putImageData(imageData, 0, 0);
    } else if (img instanceof HTMLImageElement || img instanceof HTMLCanvasElement) {
      ctx.drawImage(img, 0, 0, width, height);
    }

    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
  }

  public static triggerBrowserDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
