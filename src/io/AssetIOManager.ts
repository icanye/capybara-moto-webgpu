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
   * Auto-normalizes any imported 3D Object3D so its bounding box sits cleanly
   * on Y=0, centered on X/Z, and scaled to fit the target slot height.
   */
  public autoNormalizeObject(object: THREE.Object3D, targetHeight: number): THREE.Group {
    const wrapper = new THREE.Group();
    wrapper.name = 'NormalizedImportedAsset';
    wrapper.add(object);

    object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = targetHeight / maxDim;

    object.scale.multiplyScalar(scale);
    object.position.set(
      -center.x * scale,
      -box.min.y * scale,
      -center.z * scale
    );
    object.updateMatrixWorld(true);
    return wrapper;
  }

  public async parseModelBuffer(
    buffer: ArrayBuffer,
    fileName: string,
    slot: 'character' | 'vehicle'
  ): Promise<THREE.Group> {
    const format = this.detectFormat(fileName);
    const targetHeight = slot === 'character' ? 1.15 : 1.55;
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

    return this.autoNormalizeObject(parsed, targetHeight);
  }

  public async importModelFile(
    file: File,
    slot: 'character' | 'vehicle',
    targetId: string,
    transform: TransformOverride
  ): Promise<THREE.Group> {
    const buffer = await file.arrayBuffer();
    const format = this.detectFormat(file.name);
    const normalized = await this.parseModelBuffer(buffer, file.name, slot);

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
