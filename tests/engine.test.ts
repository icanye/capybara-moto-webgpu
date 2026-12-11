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
});
