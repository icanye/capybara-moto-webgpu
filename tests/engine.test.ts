import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PbrTextureFactory } from '../src/assets/PbrTextureFactory';
import { EnvironmentBuilder } from '../src/engine/EnvironmentBuilder';
import { ParticleSystem } from '../src/engine/ParticleSystem';

describe('EnvironmentBuilder & ParticleSystem', () => {
  it('builds coastal highway track (12 checkpoints, 6 boost pads) and takedown arena (4 pillars, 8 orbs)', () => {
    const pbr = new PbrTextureFactory(16);
    const env = new EnvironmentBuilder(pbr);
    const scene = new THREE.Scene();
    env.attachToScene(scene);

    expect(env.waypoints).toHaveLength(12);
    expect(env.boostPads).toHaveLength(6);
    expect(env.arenaPillars).toHaveLength(4);
    expect(env.energyOrbs).toHaveLength(8);

    // Desktop & Racing show coastal track; Takedown shows octagonal arena
    env.setMode('desktop');
    expect(env.trackGroup.visible).toBe(true);
    expect(env.arenaGroup.visible).toBe(false);

    env.setMode('takedown');
    expect(env.trackGroup.visible).toBe(false);
    expect(env.arenaGroup.visible).toBe(true);

    // Verify every boost pad faces upward (+Y) and its chevron tip (+Y in local plane UV) aligns with rider forward heading
    for (const padData of env.boostPads) {
      const padMesh = env.trackGroup.getObjectByName(`BoostPad_${padData.id}`) as THREE.Mesh;
      expect(padMesh).toBeTruthy();
      padMesh.updateMatrixWorld(true);
      const rotMat = new THREE.Matrix4().extractRotation(padMesh.matrixWorld);
      const worldNormal = new THREE.Vector3(0, 0, 1).applyMatrix4(rotMat).normalize();
      const chevronTipDir = new THREE.Vector3(0, 1, 0).applyMatrix4(rotMat).normalize();
      const riderForward = new THREE.Vector3(
        Math.sin(padData.heading),
        0,
        Math.cos(padData.heading)
      ).normalize();

      expect(worldNormal.y).toBeGreaterThan(0.999);
      expect(chevronTipDir.dot(riderForward)).toBeGreaterThan(0.999);
    }

    // Energy orb respawns after cooldown
    const orb = env.energyOrbs[0];
    orb.active = false;
    orb.respawnTimer = 1.0;
    orb.mesh.visible = false;
    env.update(1.2, 5.0);
    expect(orb.active).toBe(true);
    expect(orb.mesh.visible).toBe(true);

    pbr.dispose();
  });

  it('spawns and ages nitro flames, sparks, and takedown explosion particles', () => {
    const ps = new ParticleSystem(200);
    expect(ps.getActiveCount()).toBe(0);

    ps.emitNitroFlame(0, 0, 0, 0, true);
    ps.emitSparkBurst(1, 0, 1, 10);
    ps.emitTakedownExplosion(2, 0, 2);
    expect(ps.getActiveCount()).toBeGreaterThan(50);

    // Advance past max particle lifetime
    for (let i = 0; i < 40; i++) {
      ps.update(0.05);
    }
    expect(ps.getActiveCount()).toBe(0);
  });

  it('generates WGSL-compliant TSL shaders for Sky Dome and Ocean with no inverted smoothstep and supports clean WebGL2 downgrade', async () => {
    const g = globalThis as Record<string, unknown>;
    if (!g.GPUShaderStage) g.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
    if (!g.GPUColorWrite) g.GPUColorWrite = { RED: 1, GREEN: 2, BLUE: 4, ALPHA: 8, ALL: 15 };
    if (!g.GPUTextureUsage) {
      g.GPUTextureUsage = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
    }
    if (!g.GPUBufferUsage) {
      g.GPUBufferUsage = { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 };
    }
    if (!g.GPUMapMode) g.GPUMapMode = { READ: 1, WRITE: 2 };

    const [webgpuMod, tslMod, { RendererEngine }] = await Promise.all([
      import('three/webgpu'),
      import('three/tsl'),
      import('../src/engine/RendererEngine'),
    ]);

    const tslContext = {
      MeshBasicNodeMaterial: webgpuMod.MeshBasicNodeMaterial,
      tsl: tslMod as unknown as Record<string, unknown>,
    };

    const gpuRenderer = new webgpuMod.WebGPURenderer({ forceWebGL: false });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const library = gpuRenderer.library as any;
    if (!library.getLightNodeClass(THREE.DirectionalLight)) {
      library.addLight(webgpuMod.DirectionalLightNode, THREE.DirectionalLight);
    }
    if (!library.getLightNodeClass(THREE.HemisphereLight)) {
      library.addLight(webgpuMod.HemisphereLightNode, THREE.HemisphereLight);
    }
    if (!library.getLightNodeClass(THREE.PointLight)) {
      library.addLight(webgpuMod.PointLightNode, THREE.PointLight);
    }

    // Verify THREE lights resolve cleanly in WebGPURenderer library
    expect(library.getLightNodeClass(THREE.DirectionalLight)).toBeTruthy();
    expect(library.getLightNodeClass(THREE.HemisphereLight)).toBeTruthy();
    expect(library.getLightNodeClass(THREE.PointLight)).toBeTruthy();

    const engine = new RendererEngine();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (engine as any).upgradeSkyDomeToTsl(tslContext);

    const pbr = new PbrTextureFactory(16);
    const env = new EnvironmentBuilder(pbr, tslContext);

    const skyMesh = engine.scene.getObjectByName('AtmosphericSkyDome') as THREE.Mesh;
    const oceanMesh = env.trackGroup.getObjectByName('CoastalOceanShaderPlane') as THREE.Mesh;
    expect(skyMesh).toBeTruthy();
    expect(oceanMesh).toBeTruthy();

    const cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.2, 1400);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const backend = gpuRenderer.backend as any;
    for (const mesh of [skyMesh, oceanMesh]) {
      const builder = backend.createNodeBuilder(mesh, gpuRenderer);
      builder.scene = engine.scene;
      builder.camera = cam;
      builder.build();
      const wgsl = `${builder.vertexShader}\n${builder.fragmentShader}`;
      expect(wgsl).not.toMatch(/\b(undefined|NaN|null)\b/);

      // WGSL spec forbids smoothstep(low, high, x) where low >= high
      const smoothRe = /smoothstep\(\s*(-?[0-9.]+)\s*,\s*(-?[0-9.]+)\s*,/g;
      let match: RegExpExecArray | null;
      while ((match = smoothRe.exec(wgsl)) !== null) {
        expect(parseFloat(match[1])).toBeLessThan(parseFloat(match[2]));
      }
    }

    // Verify procedural WebGPU equirectangular IBL texture builds cleanly without RoomEnvironment
    engine.backend = 'WebGPU';
    engine.applyScenePreset('golden_sunset');
    expect(engine.scene.environment).toBeTruthy();
    expect(engine.scene.environment?.mapping).toBe(THREE.EquirectangularReflectionMapping);

    // Verify clean downgrade back to WebGL2 GLSL material even if old NodeMaterial.dispose throws (Nodes.delete usedTimes)
    const oldOceanMat = oceanMesh.material as THREE.Material;
    oldOceanMat.dispose = () => {
      throw new TypeError("Cannot read properties of undefined (reading 'usedTimes')");
    };
    expect(() => env.downgradeToWebGL2()).not.toThrow();
    const downgradedMat = oceanMesh.material as THREE.ShaderMaterial;
    expect(downgradedMat.type).toBe('ShaderMaterial');

    pbr.dispose();
  });
});

