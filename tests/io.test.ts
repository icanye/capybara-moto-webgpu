import 'fake-indexeddb/auto';
import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { CharacterFactory } from '../src/assets/CharacterFactory';
import { PbrTextureFactory } from '../src/assets/PbrTextureFactory';
import { VehicleFactory } from '../src/assets/VehicleFactory';
import { AssetIOManager } from '../src/io/AssetIOManager';
import { StorageDB } from '../src/io/StorageDB';

describe('StorageDB (IndexedDB) & AssetIOManager (Multi-Format I/O + 6-Channel PBR)', () => {
  let db: StorageDB;
  let io: AssetIOManager;

  beforeEach(async () => {
    db = new StorageDB();
    await db.clearAll();
    io = new AssetIOManager(db);
  });

  it('persists custom 3D assets and 6-channel PBR texture overrides in IndexedDB', async () => {
    const sampleBuf = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n').buffer;
    await db.saveCustomAsset({
      slot: 'character',
      targetId: 'capybara',
      fileName: 'custom_capy.obj',
      format: 'obj',
      data: sampleBuf,
      transform: { offsetX: 0.1, offsetY: 0.2, offsetZ: -0.1, scale: 1.2, rotationY: 45 },
      updatedAt: Date.now(),
    });

    const loaded = await db.getCustomAsset('character');
    expect(loaded).not.toBeNull();
    expect(loaded?.fileName).toBe('custom_capy.obj');
    expect(loaded?.transform.scale).toBe(1.2);

    await db.saveTextureOverride({
      key: 'Moto_ClearcoatPaint:albedo',
      materialName: 'Moto_ClearcoatPaint',
      channel: 'albedo',
      dataUrl: 'data:image/png;base64,AAAA',
      updatedAt: Date.now(),
    });

    const texOverrides = await db.listTextureOverrides();
    expect(texOverrides).toHaveLength(1);
    expect(texOverrides[0].channel).toBe('albedo');
  });

  it('parses and auto-normalizes OBJ models, exports OBJ/GLTF/manifest.json, and hot-swaps 6-channel PBR', async () => {
    expect(io.detectFormat('hero.glb')).toBe('glb');
    expect(io.detectFormat('hero.GLTF')).toBe('gltf');
    expect(io.detectFormat('bike.obj')).toBe('obj');
    expect(io.detectFormat('rider.fbx')).toBe('fbx');
    expect(() => io.detectFormat('invalid.stl')).toThrow();

    // Parse & Auto-Normalize a giant 10-unit cube OBJ to fit character slot (~1.15m)
    const cubeObj = `
      v -5 2 -5
      v 5 2 -5
      v 5 12 -5
      v -5 12 -5
      v -5 2 5
      v 5 2 5
      v 5 12 5
      v -5 12 5
      f 1 2 3 4
      f 5 6 7 8
    `;
    const buf = new TextEncoder().encode(cubeObj).buffer;
    const normalized = await io.parseModelBuffer(buf, 'giant_cube.obj', 'character');
    const box = new THREE.Box3().setFromObject(normalized);
    const size = new THREE.Vector3();
    box.getSize(size);
    expect(Math.max(size.x, size.y, size.z)).toBeCloseTo(1.15, 2);
    expect(box.min.y).toBeCloseTo(0, 2);

    // Export OBJ & manifest.json on Capybara + Motorcycle rig
    const pbr = new PbrTextureFactory(16);
    const veh = new VehicleFactory(pbr).create('motorcycle');
    const char = new CharacterFactory(pbr).create('capybara');
    veh.seatSocket.add(char.root);

    const objOut = io.exportOBJ(veh.root);
    expect(objOut.length).toBeGreaterThan(200);
    expect(objOut).toContain('v ');

    const manifest = io.buildManifest({
      root: veh.root,
      characterId: 'capybara',
      vehicleId: 'motorcycle',
      scenePresetId: 'sunny_coast',
    });
    expect(manifest.characterScale).toBe(1.0);
    expect(manifest.sockets.Socket_Seat).toHaveLength(3);
    expect(manifest.materials.length).toBeGreaterThan(3);

    // 6-channel PBR hot-swap and restore default
    const scanned = io.scanMaterials(veh.root);
    const paintEntry = scanned.find((m) => m.materialName === 'Moto_ClearcoatPaint')!;
    expect(paintEntry).toBeDefined();
    expect(paintEntry.channels.albedo).toBe(true);
    expect(paintEntry.channels.normal).toBe(true);
    expect(paintEntry.channels.roughness).toBe(true);
    expect(paintEntry.channels.metalness).toBe(true);
    expect(paintEntry.channels.ao).toBe(true);
    expect(paintEntry.channels.emissive).toBe(true);

    const origAlbedo = paintEntry.material.map;
    const replacement = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
    await io.hotSwapPbrChannel(paintEntry.material, 'albedo', replacement, 'data:image/png;base64,test');
    expect(paintEntry.material.map).toBe(replacement);

    const restored = await io.restoreDefaultChannel(paintEntry.material, 'albedo');
    expect(restored).toBe(true);
    expect(paintEntry.material.map).toBe(origAlbedo);

    pbr.dispose();
  });
});
