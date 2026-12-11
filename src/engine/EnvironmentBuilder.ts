import * as THREE from 'three';
import { PbrTextureFactory } from '../assets/PbrTextureFactory';
import { DEFAULT_MAP_ROUTE_ID, getMapRouteConfig } from '../config/catalog';
import type { GameMode, MapRouteId, ScenePresetId } from '../types';
import {
  buildClosedRibbonGeometry,
  ensureCleanNormals,
  type RibbonPoint,
} from './geometryUtils';
import type { TslGpuContext } from './RendererEngine';
import {
  evaluateRouteXZ,
  sampleRouteOutline,
  sampleRoutePoint,
} from './routeMath';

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

const OCEAN_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uSkyColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec3 vWorldPos;

  float waveHeight(vec2 p, float t) {
    float w = 0.0;
    w += sin(p.x * 0.095 + p.y * 0.045 + t * 1.15) * 0.45;
    w += sin(p.x * -0.062 + p.y * 0.115 + t * 0.85) * 0.35;
    w += sin(p.x * 0.21 + p.y * -0.17 + t * 1.65) * 0.18;
    w += sin(p.x * 0.43 + p.y * 0.38 - t * 2.1) * 0.08;
    return w;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float eps = 0.42;
    float h0 = waveHeight(p, uTime);
    float hx = waveHeight(p + vec2(eps, 0.0), uTime);
    float hz = waveHeight(p + vec2(0.0, eps), uTime);

    vec3 N = normalize(vec3((h0 - hx) * 0.28, 1.0, (h0 - hz) * 0.28));
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.0);

    float distFromCenter = length(p * vec2(1.0, 1.28));
    float shoreFactor = smoothstep(138.0, 215.0, distFromCenter);
    vec3 waterBase = mix(uShallowColor, uDeepColor, shoreFactor);

    vec3 R = reflect(-V, N);
    vec3 col = mix(waterBase, uSkyColor, clamp(fresnel * 0.88, 0.0, 0.92));

    // Luminous golden/sunlit reflection highway across the waves
    float specBroad = pow(max(dot(R, L), 0.0), 22.0) * 0.56;
    float specSharp = pow(max(dot(R, L), 0.0), 170.0) * 2.35;
    col += uSunColor * (specBroad + specSharp);

    float foamBand = exp(-pow((distFromCenter - 156.0) / 14.0, 2.0));
    float foamPattern = smoothstep(0.32, 0.72, sin(distFromCenter * 0.45 - uTime * 1.4 + h0 * 2.5) * 0.5 + 0.5);
    col = mix(col, vec3(0.95, 0.97, 1.0) * mix(vec3(1.0), uSunColor, 0.25), foamBand * foamPattern * 0.34);

    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-pow(camDist * uFogDensity, 2.0));
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
  }
`;

interface OceanPresetColors {
  deep: number;
  shallow: number;
  sky: number;
  sun: number;
  sunDir: [number, number, number];
  fogColor: number;
  fogDensity: number;
}

const OCEAN_PRESETS: Record<ScenePresetId, OceanPresetColors> = {
  sunny_coast: {
    deep: 0x0a4a78,
    shallow: 0x1694b8,
    sky: 0xaad8f7,
    sun: 0xfff5d4,
    sunDir: [0.84, 0.28, -0.46],
    fogColor: 0xcbe4f5,
    fogDensity: 0.00145,
  },
  golden_sunset: {
    deep: 0x192340,
    shallow: 0x454f6b,
    sky: 0xffa85a,
    sun: 0xffe8a6,
    sunDir: [0.89, 0.13, -0.43],
    fogColor: 0xe8965d,
    fogDensity: 0.00175,
  },
  neon_cyber: {
    deep: 0x050b1f,
    shallow: 0x102854,
    sky: 0x3c2b78,
    sun: 0x70e4ff,
    sunDir: [0.82, 0.2, -0.53],
    fogColor: 0x111533,
    fogDensity: 0.0021,
  },
};

interface OceanUniformSet {
  uTime: { value: number };
  uDeepColor: { value: THREE.Color };
  uShallowColor: { value: THREE.Color };
  uSkyColor: { value: THREE.Color };
  uSunColor: { value: THREE.Color };
  uSunDir: { value: THREE.Vector3 };
  uFogColor: { value: THREE.Color };
  uFogDensity: { value: number };
}

/**
 * Builds the 3 selectable AAA Coastal Island Circuits (continuous spline-extruded asphalt,
 * FIA curbs, Mediterranean limestone seawall, WebGPU TSL / WebGL2 GLSL specular ocean,
 * curved coconut palms, sculpted headlands, lighthouse & ocean suspension bridge towers)
 * plus the Octagonal Neon Takedown Arena.
 */
export class EnvironmentBuilder {
  public readonly trackGroup = new THREE.Group();
  public readonly arenaGroup = new THREE.Group();

  public readonly trackRadiusX = 115;
  public readonly trackRadiusZ = 78;
  public trackWidth = 18;
  public readonly arenaRadius = 56;

  public readonly waypoints: TrackWaypoint[] = [];
  public readonly boostPads: BoostPadData[] = [];
  public readonly arenaPillars: ArenaPillarData[] = [];
  public readonly energyOrbs: EnergyOrbData[] = [];

  private mapRouteId: MapRouteId = DEFAULT_MAP_ROUTE_ID;
  private currentPresetId: ScenePresetId = 'sunny_coast';
  private routeOutlineCache: Array<{ x: number; z: number }> = [];

  private readonly pbr: PbrTextureFactory;
  private tslContext: TslGpuContext | null;
  private oceanMesh: THREE.Mesh | null = null;
  private oceanUniforms: OceanUniformSet | null = null;
  private roadMat: THREE.MeshPhysicalMaterial | null = null;
  private boostPadMat: THREE.MeshStandardMaterial | null = null;
  private lighthouseBeam: THREE.Object3D | null = null;
  private readonly pillarRings: THREE.Object3D[] = [];

  constructor(pbr: PbrTextureFactory, tslContext: TslGpuContext | null = null) {
    this.pbr = pbr;
    this.tslContext = tslContext;
    this.trackGroup.name = 'CoastalTrackEnvironment';
    this.arenaGroup.name = 'NeonTakedownArena';

    this.buildCoastalTrack(this.mapRouteId);
    this.buildTakedownArena();
  }

  public getMapRouteId(): MapRouteId {
    return this.mapRouteId;
  }

  public getRouteOutline(): Array<{ x: number; z: number }> {
    return this.routeOutlineCache;
  }

  /**
   * Switches the active coastal island circuit route and rebuilds the track geometry,
   * terrain, landmarks, waypoints, and boost pads cleanly without memory leaks.
   */
  public setMapRoute(routeId: MapRouteId): void {
    if (this.mapRouteId === routeId && this.trackGroup.children.length > 0) return;
    this.mapRouteId = routeId;
    this.clearGroupGeometries(this.trackGroup);
    this.waypoints.length = 0;
    this.boostPads.length = 0;
    this.lighthouseBeam = null;
    this.oceanMesh = null;
    this.oceanUniforms = null;
    this.roadMat = null;
    this.boostPadMat = null;

    this.buildCoastalTrack(routeId);
    this.applyScenePreset(this.currentPresetId);
  }

  public downgradeToWebGL2(): void {
    this.tslContext = null;
    if (this.oceanMesh) {
      const oldMat = this.oceanMesh.material as THREE.Material;
      this.oceanMesh.material = this.createOceanMaterial();
      try {
        oldMat.dispose();
      } catch {
        // Guard against WebGPURenderer Nodes.delete if backend already tore down
      }
      this.applyScenePreset(this.currentPresetId);
    }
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

  public applyScenePreset(presetId: ScenePresetId): void {
    this.currentPresetId = presetId;
    const oc = OCEAN_PRESETS[presetId];
    if (this.oceanUniforms) {
      this.oceanUniforms.uDeepColor.value.setHex(oc.deep);
      this.oceanUniforms.uShallowColor.value.setHex(oc.shallow);
      this.oceanUniforms.uSkyColor.value.setHex(oc.sky);
      this.oceanUniforms.uSunColor.value.setHex(oc.sun);
      this.oceanUniforms.uSunDir.value.set(...oc.sunDir).normalize();
      this.oceanUniforms.uFogColor.value.setHex(oc.fogColor);
      this.oceanUniforms.uFogDensity.value = oc.fogDensity;
    }

    // Subtle twilight coastal dew sheen on asphalt during Golden Sunset & Neon Cyber
    if (this.roadMat) {
      if (presetId === 'golden_sunset') {
        this.roadMat.clearcoat = 0.24;
        this.roadMat.clearcoatRoughness = 0.26;
        this.roadMat.roughness = 0.84;
        this.roadMat.envMapIntensity = 0.85;
      } else if (presetId === 'neon_cyber') {
        this.roadMat.clearcoat = 0.3;
        this.roadMat.clearcoatRoughness = 0.22;
        this.roadMat.roughness = 0.78;
        this.roadMat.envMapIntensity = 0.95;
      } else {
        this.roadMat.clearcoat = 0.03;
        this.roadMat.clearcoatRoughness = 0.65;
        this.roadMat.roughness = 0.94;
        this.roadMat.envMapIntensity = 0.52;
      }
    }
  }

  public getTrackPoint(t: number): { x: number; z: number; heading: number } {
    const pt = sampleRoutePoint(this.mapRouteId, t);
    return { x: pt.x, z: pt.z, heading: pt.heading };
  }

  public update(dt: number, elapsedSec: number): void {
    if (this.oceanUniforms) {
      this.oceanUniforms.uTime.value = elapsedSec;
    }

    if (this.lighthouseBeam) {
      this.lighthouseBeam.rotation.y = elapsedSec * 0.9;
    }

    if (this.boostPadMat) {
      this.boostPadMat.emissiveIntensity = 1.25 + Math.sin(elapsedSec * 4.5) * 0.3;
    }

    for (let i = 0; i < this.pillarRings.length; i++) {
      this.pillarRings[i].rotation.z = elapsedSec * (1.2 + (i % 2) * 0.4);
    }

    for (const orb of this.energyOrbs) {
      if (!orb.active) {
        orb.respawnTimer -= dt;
        if (orb.respawnTimer <= 0) {
          orb.active = true;
          orb.mesh.visible = true;
        }
      } else {
        orb.mesh.position.y = 1.05 + Math.sin(elapsedSec * 3.2 + orb.id) * 0.24;
        orb.mesh.rotation.y = elapsedSec * 2.2;
        orb.mesh.rotation.x = Math.sin(elapsedSec * 1.5 + orb.id) * 0.3;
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

  private clearGroupGeometries(group: THREE.Group): void {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose();
      }
    });
    group.clear();
  }

  private createOceanMaterial(): THREE.Material {
    const initOcean = OCEAN_PRESETS[this.currentPresetId];

    // Native WebGPU TSL Specular Ocean Shader when running on WebGPURenderer!
    if (this.tslContext) {
      const {
        uniform,
        positionWorld,
        cameraPosition,
        normalize,
        sub,
        add,
        mul,
        sin,
        dot,
        reflect,
        pow,
        clamp,
        mix,
        max,
        exp,
        length,
        smoothstep,
        vec3,
      } = this.tslContext.tsl;

      const uTime = uniform(0);
      const uDeepColor = uniform(new THREE.Color(initOcean.deep));
      const uShallowColor = uniform(new THREE.Color(initOcean.shallow));
      const uSkyColor = uniform(new THREE.Color(initOcean.sky));
      const uSunColor = uniform(new THREE.Color(initOcean.sun));
      const uSunDir = uniform(new THREE.Vector3(...initOcean.sunDir).normalize());
      const uFogColor = uniform(new THREE.Color(initOcean.fogColor));
      const uFogDensity = uniform(initOcean.fogDensity);

      const wx = positionWorld.x;
      const wz = positionWorld.z;

      // Analytical wave gradient normals in WGSL
      const w1 = sin(add(add(mul(wx, 0.095), mul(wz, 0.045)), mul(uTime, 1.15)));
      const w2 = sin(add(add(mul(wx, -0.062), mul(wz, 0.115)), mul(uTime, 0.85)));
      const w3 = sin(add(add(mul(wx, 0.21), mul(wz, -0.17)), mul(uTime, 1.65)));

      const nx = mul(add(mul(w1, 0.14), mul(w3, 0.09)), 0.75);
      const nz = mul(add(mul(w2, 0.14), mul(w3, -0.08)), 0.75);
      const N = normalize(vec3(nx, 1.0, nz));

      const V = normalize(sub(cameraPosition, positionWorld));
      const L = normalize(uSunDir);

      const ndotv = clamp(dot(N, V), 0.0, 1.0);
      const fresnel = add(0.04, mul(0.96, pow(max(sub(1.0, ndotv), 0.0001), 4.0)));

      const distFromCenter = length(vec3(wx, 0.0, mul(wz, 1.25)));
      const shoreFactor = smoothstep(138.0, 215.0, distFromCenter);
      const waterBase = mix(uShallowColor, uDeepColor, shoreFactor);

      const R = reflect(mul(V, -1.0), N);
      const baseCol = mix(waterBase, uSkyColor, clamp(mul(fresnel, 0.88), 0.0, 0.92));

      const rdotl = max(dot(R, L), 0.0001);
      const specBroad = mul(pow(rdotl, 22.0), 0.56);
      const specSharp = mul(pow(rdotl, 170.0), 2.35);
      const litWater = add(baseCol, mul(uSunColor, add(specBroad, specSharp)));

      const camDist = length(sub(cameraPosition, positionWorld));
      const fogDist = mul(camDist, uFogDensity);
      const fogAmount = clamp(sub(1.0, exp(mul(mul(fogDist, fogDist), -1.0))), 0.0, 1.0);
      const finalCol = mix(litWater, uFogColor, fogAmount);

      const nodeMat = new this.tslContext.MeshBasicNodeMaterial({ fog: false });
      nodeMat.name = 'CoastalOcean_WebGPU_TSL';
      nodeMat.colorNode = finalCol;

      this.oceanUniforms = {
        uTime,
        uDeepColor,
        uShallowColor,
        uSkyColor,
        uSunColor,
        uSunDir,
        uFogColor,
        uFogDensity,
      };
      return nodeMat;
    }

    // WebGL2 GLSL Specular Ocean Shader fallback
    const glslMat = new THREE.ShaderMaterial({
      name: 'CoastalOcean_GLSL',
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uDeepColor: { value: new THREE.Color(initOcean.deep) },
        uShallowColor: { value: new THREE.Color(initOcean.shallow) },
        uSkyColor: { value: new THREE.Color(initOcean.sky) },
        uSunColor: { value: new THREE.Color(initOcean.sun) },
        uSunDir: { value: new THREE.Vector3(...initOcean.sunDir).normalize() },
        uFogColor: { value: new THREE.Color(initOcean.fogColor) },
        uFogDensity: { value: initOcean.fogDensity },
      },
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
    });
    this.oceanUniforms = glslMat.uniforms as unknown as OceanUniformSet;
    return glslMat;
  }

  private buildCoastalTrack(routeId: MapRouteId): void {
    const routeCfg = getMapRouteConfig(routeId);
    this.trackWidth = routeCfg.trackWidth;
    this.routeOutlineCache = sampleRouteOutline(routeId, 72);

    // 1. Animated Specular Ocean Plane stretching to horizon
    const oceanMat = this.createOceanMaterial();
    const oceanGeo = new THREE.PlaneGeometry(2400, 2400, 1, 1);
    const ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.name = 'CoastalOceanShaderPlane';
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -2.0;
    this.oceanMesh = ocean;
    this.trackGroup.add(ocean);

    // 2. Sculpted Coastal Island Terrain matched organically to active route contour
    this.buildCoastalTerrain(routeId);

    // 3. Continuous Spline-Extruded Coastal Highway Ribbon (180 segments — smooth curves!)
    const segCount = 180;
    const ribbonPoints: RibbonPoint[] = [];
    for (let i = 0; i < segCount; i++) {
      const pt = this.getTrackPoint(i / segCount);
      ribbonPoints.push({ x: pt.x, z: pt.z, heading: pt.heading });
    }

    // 12 evenly spaced racing/navigation checkpoints
    for (let i = 0; i < 12; i++) {
      const pt = this.getTrackPoint(i / 12);
      this.waypoints.push({ x: pt.x, z: pt.z, heading: pt.heading });
    }

    const roadTex = this.pbr.getCoastalRoadTextures();
    const roadFallback = this.pbr.getBundle('asphalt_road');
    this.roadMat = new THREE.MeshPhysicalMaterial({
      name: 'Coastal_AsphaltRoad',
      color: 0xffffff,
      map: roadTex.map ?? roadFallback.albedo,
      normalMap: roadTex.normalMap ?? roadFallback.normal,
      normalScale: new THREE.Vector2(0.72, 0.72),
      roughnessMap: roadTex.roughnessMap ?? roadFallback.roughness,
      aoMap: roadTex.aoMap ?? roadFallback.ao,
      aoMapIntensity: 0.48,
      roughness: 0.96,
      metalness: 0.02,
      clearcoat: 0.04,
      clearcoatRoughness: 0.58,
      envMapIntensity: 0.48,
    });

    const halfW = this.trackWidth * 0.5;
    const roadGeo = buildClosedRibbonGeometry(ribbonPoints, {
      innerOffset: -halfW,
      outerOffset: halfW,
      yInner: 0.0,
      yOuter: 0.0,
      uvRepeatPerMeter: 0.075,
      thickness: 0.45,
    });
    const roadMesh = new THREE.Mesh(roadGeo, this.roadMat);
    roadMesh.name = 'CoastalHighwayRibbon';
    roadMesh.receiveShadow = true;
    this.trackGroup.add(roadMesh);

    // 4. Continuous FIA Red/White Racing Curbs
    const curbTex = this.pbr.getCurbTexture();
    const curbMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_RacingCurb',
      color: 0xffffff,
      map: curbTex ?? null,
      roughness: 0.82,
      metalness: 0.02,
    });

    const innerCurbGeo = buildClosedRibbonGeometry(ribbonPoints, {
      innerOffset: -(halfW + 0.85),
      outerOffset: -halfW,
      yInner: 0.08,
      yOuter: 0.03,
      uvRepeatPerMeter: 0.22,
      thickness: 0.25,
    });
    const outerCurbGeo = buildClosedRibbonGeometry(ribbonPoints, {
      innerOffset: halfW,
      outerOffset: halfW + 0.85,
      yInner: 0.03,
      yOuter: 0.08,
      uvRepeatPerMeter: 0.22,
      thickness: 0.25,
    });
    const innerCurb = new THREE.Mesh(innerCurbGeo, curbMat);
    const outerCurb = new THREE.Mesh(outerCurbGeo, curbMat);
    innerCurb.receiveShadow = true;
    outerCurb.receiveShadow = true;
    this.trackGroup.add(innerCurb, outerCurb);

    // 5. Mediterranean Limestone Coastal Seawall Parapet (low 0.68m height keeping ocean vista wide open!)
    const seawallTex = this.pbr.getSeawallTextures();
    const seawallMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_SeawallLimestone',
      color: seawallTex.map ? 0xffffff : 0xd0c6b6,
      map: seawallTex.map ?? null,
      normalMap: seawallTex.normalMap ?? null,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: seawallTex.roughnessMap ?? null,
      aoMap: seawallTex.aoMap ?? null,
      aoMapIntensity: 0.55,
      roughness: 0.94,
      metalness: 0.02,
    });

    const outerWallGeo = buildClosedRibbonGeometry(ribbonPoints, {
      innerOffset: halfW + 0.85,
      outerOffset: halfW + 1.55,
      yInner: 0.68,
      yOuter: 0.68,
      uvRepeatPerMeter: 0.28,
      thickness: 1.55,
    });
    const outerWall = new THREE.Mesh(outerWallGeo, seawallMat);
    outerWall.name = 'CoastalSeawallOuter';
    outerWall.castShadow = true;
    outerWall.receiveShadow = true;
    this.trackGroup.add(outerWall);

    const innerRetainingGeo = buildClosedRibbonGeometry(ribbonPoints, {
      innerOffset: -(halfW + 1.55),
      outerOffset: -(halfW + 0.85),
      yInner: 0.52,
      yOuter: 0.52,
      uvRepeatPerMeter: 0.28,
      thickness: 1.0,
    });
    const innerWall = new THREE.Mesh(innerRetainingGeo, seawallMat);
    innerWall.name = 'CoastalSeawallInner';
    innerWall.castShadow = true;
    innerWall.receiveShadow = true;
    this.trackGroup.add(innerWall);

    // 6. Motorsport Start/Finish Gantry Arch (placed slightly ahead of spawn for unobstructed opening vista)
    this.buildStartGantryArch();

    // 7. Route-specific signature landmarks (Suspension Bridge Towers for skyline_causeway!)
    if (routeCfg.hasBridgeTowers) {
      this.buildSuspensionBridgeTowers();
    }

    // 8. 6 Flush Illuminated Chevron Boost Pads
    const boostTex = this.pbr.getBoostPadTexture();
    this.boostPadMat = new THREE.MeshStandardMaterial({
      name: 'Track_BoostPad',
      color: 0xffffff,
      map: boostTex ?? null,
      emissive: new THREE.Color(0x00e5ff),
      emissiveMap: boostTex ?? null,
      emissiveIntensity: 1.35,
      roughness: 0.25,
      metalness: 0.15,
      transparent: Boolean(boostTex),
    });
    this.boostPadMat.userData.isNeonEmissive = true;
    this.boostPadMat.userData.baseEmissiveIntensity = 1.35;

    const padGeo = new THREE.PlaneGeometry(3.8, 7.6);
    for (let i = 0; i < 6; i++) {
      const t = (i + 0.5) / 6;
      const pt = this.getTrackPoint(t);
      const pad = new THREE.Mesh(padGeo, this.boostPadMat);
      pad.name = `BoostPad_${i + 1}`;
      pad.rotation.order = 'YXZ';
      // PlaneGeometry +Y (canvas top / chevron tips) maps to -Z under Rx(-PI/2),
      // so adding Math.PI aligns chevron tips cleanly along forward (+sin(heading), 0, +cos(heading))
      pad.rotation.y = pt.heading + Math.PI;
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(pt.x, 0.045, pt.z);
      this.trackGroup.add(pad);

      this.boostPads.push({
        id: i + 1,
        x: pt.x,
        z: pt.z,
        radius: 4.5,
        heading: pt.heading,
      });
    }

    // 9. Coastal Flora (28 organic curved palms), Boulevard Streetlamps, Rocks & Lighthouse
    this.buildCoastalScenery(routeId);
  }

  private buildCoastalTerrain(routeId: MapRouteId): void {
    const isCauseway = routeId === 'skyline_causeway';
    const segR = 30;
    const segA = 80;
    const geo = new THREE.BufferGeometry();
    const positions: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    // Light calibrated elevation tinting so photorealistic ground map detail shines vividly
    const sandColor = new THREE.Color(0xeae0c8);
    const grassColor = new THREE.Color(0xbdcaa8);
    const meadowColor = new THREE.Color(0xd2d6ba);
    const rockColor = new THREE.Color(0xc5beb4);
    const wetSandColor = new THREE.Color(0xc2b49a);
    const tmpColor = new THREE.Color();

    for (let ir = 0; ir <= segR; ir++) {
      const rf = ir / segR;
      for (let ia = 0; ia <= segA; ia++) {
        const t = ia / segA;
        const routePt = evaluateRouteXZ(routeId, t);

        // Scale radially from island center along each angle's exact route point!
        const rScale = rf * 1.44;
        const x = routePt.x * rScale;
        const z = routePt.z * rScale;

        let y = -0.28;
        if (isCauseway) {
          // Causeway runs over open turquoise sea with sculpted islands on east & west tips
          const endIsland = Math.pow(Math.abs(Math.cos(t * Math.PI * 2)), 2.5);
          if (rScale < 0.72) {
            const hillT = 1 - rScale / 0.72;
            y = -2.8 + endIsland * (Math.pow(hillT, 1.3) * 15.0 + 3.2);
          } else if (rScale <= 1.08) {
            y = -2.6 + endIsland * 2.35;
          } else {
            y = -3.8;
          }
        } else {
          if (rScale < 0.8) {
            const hillT = 1 - rScale / 0.8;
            const a = t * Math.PI * 2;
            const ridge =
              Math.sin(a * 3 + 0.6) * 2.2 +
              Math.cos(a * 5 - 1.1) * 1.2 +
              Math.sin(x * 0.045) * Math.cos(z * 0.045) * 1.8;
            y = -0.2 + Math.pow(hillT, 1.55) * 14.2 + ridge * hillT * hillT;
          } else if (rScale <= 1.08) {
            y = -0.28;
          } else {
            const dropT = (rScale - 1.08) / 0.36;
            y = -0.28 - Math.pow(dropT, 1.35) * 4.8;
          }
        }

        positions.push(x, y, z);
        uvs.push(x * 0.055, z * 0.055);

        if (y < -0.7) {
          tmpColor.copy(wetSandColor);
        } else if (y < 0.45) {
          tmpColor.copy(sandColor);
        } else if (y < 5.5) {
          tmpColor.copy(meadowColor).lerp(grassColor, (y - 0.45) / 5.05);
        } else {
          tmpColor.copy(grassColor).lerp(rockColor, Math.min(1, (y - 5.5) / 7.5));
        }

        const grain = 0.94 + Math.sin(x * 0.35 + z * 0.28) * 0.06;
        colors.push(tmpColor.r * grain, tmpColor.g * grain, tmpColor.b * grain);
      }
    }

    const ringStride = segA + 1;
    for (let ir = 0; ir < segR; ir++) {
      for (let ia = 0; ia < segA; ia++) {
        const a = ir * ringStride + ia;
        const b = a + 1;
        const c = a + ringStride;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    ensureCleanNormals(geo);

    const terrainTex = this.pbr.getCoastalTerrainTextures();
    const terrainMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_IslandTerrain',
      vertexColors: true,
      map: terrainTex.map ?? null,
      normalMap: terrainTex.normalMap ?? null,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: terrainTex.roughnessMap ?? null,
      aoMap: terrainTex.aoMap ?? null,
      aoMapIntensity: 0.45,
      roughness: 0.96,
      metalness: 0.0,
    });
    const island = new THREE.Mesh(geo, terrainMat);
    island.name = 'CoastalIslandMesh';
    island.receiveShadow = true;
    this.trackGroup.add(island);

    // Distant sculpted coastal headlands with photographic rock/scrub surface relief
    const mountainMat = new THREE.MeshStandardMaterial({
      name: 'Distant_Headland',
      vertexColors: true,
      map: terrainTex.map ?? null,
      normalMap: terrainTex.normalMap ?? null,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.97,
      metalness: 0.0,
    });
    const distantPeaks: Array<[number, number, number, number, number]> = [
      [-360, -210, 125, 36, 90],
      [-260, -310, 150, 44, 105],
      [340, -300, 145, 34, 95],
      [390, 210, 130, 30, 90],
      [-340, 250, 120, 32, 85],
      [70, -380, 165, 46, 110],
    ];
    const baseCliff = new THREE.Color(0x7c8e99);
    const midSlope = new THREE.Color(0x889e92);
    const ridgeTop = new THREE.Color(0xa6b2aa);
    const colTmp = new THREE.Color();
    for (const [mx, mz, rx, ry, rz] of distantPeaks) {
      const peakGeo = new THREE.SphereGeometry(1, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52);
      const pos = peakGeo.attributes.position;
      const uvAttr = peakGeo.attributes.uv;
      const vCols: number[] = [];
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        const ridge =
          1 +
          Math.sin(vx * 3.2 + mx * 0.02) * 0.18 +
          Math.cos(vz * 2.8 + mz * 0.02) * 0.14;
        const slope = Math.pow(Math.max(0, vy), 1.35);
        const px = vx * rx * ridge;
        const py = slope * ry * ridge;
        const pz = vz * rz * ridge;
        pos.setXYZ(i, px, py, pz);
        if (uvAttr) {
          uvAttr.setXY(i, (px + mx) * 0.022, (pz + mz) * 0.022);
        }
        const hNorm = Math.min(1, slope * 1.15);
        if (hNorm < 0.45) {
          colTmp.copy(baseCliff).lerp(midSlope, hNorm / 0.45);
        } else {
          colTmp.copy(midSlope).lerp(ridgeTop, (hNorm - 0.45) / 0.55);
        }
        vCols.push(colTmp.r, colTmp.g, colTmp.b);
      }
      peakGeo.setAttribute('color', new THREE.Float32BufferAttribute(vCols, 3));
      peakGeo.computeVertexNormals();
      ensureCleanNormals(peakGeo);
      const peak = new THREE.Mesh(peakGeo, mountainMat);
      peak.position.set(mx, -3.5, mz);
      this.trackGroup.add(peak);
    }
  }

  private buildSuspensionBridgeTowers(): void {
    const towerMat = new THREE.MeshStandardMaterial({
      name: 'Causeway_BridgeSteel',
      color: 0xe63946,
      roughness: 0.42,
      metalness: 0.62,
    });
    const cableMat = new THREE.MeshStandardMaterial({
      name: 'Causeway_BridgeCable',
      color: 0xdbe4ee,
      roughness: 0.35,
      metalness: 0.85,
    });
    const beaconMat = new THREE.MeshStandardMaterial({
      name: 'Causeway_TowerBeacon',
      color: 0xffe066,
      emissive: 0xff9f1c,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    beaconMat.userData.isNeonEmissive = true;
    beaconMat.userData.baseEmissiveIntensity = 2.2;

    // Place dramatic twin cable-stayed towers right ahead of spawn (t=0.055, 0.135) & on the opposite strait!
    const towerTs = [0.055, 0.135, 0.48, 0.56];
    const halfSpan = this.trackWidth * 0.5 + 1.5;

    for (const t of towerTs) {
      const pt = this.getTrackPoint(t);
      const tower = new THREE.Group();
      tower.position.set(pt.x, 0, pt.z);
      tower.rotation.y = pt.heading;

      const pylonGeo = new THREE.BoxGeometry(1.4, 28, 1.8);
      for (const side of [-1, 1]) {
        const pylon = new THREE.Mesh(pylonGeo, towerMat);
        pylon.position.set(side * halfSpan, 12, 0);
        pylon.castShadow = true;
        tower.add(pylon);

        const capLight = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), beaconMat);
        capLight.position.set(side * halfSpan, 26.2, 0);
        tower.add(capLight);

        // Diagonal stay cables radiating down to deck
        for (const dz of [-14, -9, -4.5, 4.5, 9, 14]) {
          const hStart = 24 - Math.abs(dz) * 0.42;
          const len = Math.hypot(dz, hStart);
          const cable = new THREE.Mesh(
            new THREE.CylinderGeometry(0.06, 0.06, len, 6),
            cableMat
          );
          cable.position.set(side * halfSpan, hStart * 0.5, dz * 0.5);
          cable.rotation.x = Math.atan2(dz, hStart);
          tower.add(cable);
        }
      }

      // Crossbeams connecting twin pylons high above road
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 1.4, 1.5, 1.5), towerMat);
      topBeam.position.set(0, 23.5, 0);
      const midBeam = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 1.4, 1.1, 1.3), towerMat);
      midBeam.position.set(0, 14.5, 0);
      tower.add(topBeam, midBeam);

      this.trackGroup.add(tower);
    }
  }

  private buildStartGantryArch(): void {
    const startPt = this.getTrackPoint(0.045);
    const archGroup = new THREE.Group();
    archGroup.name = 'StartFinishGantry';
    archGroup.position.set(startPt.x, 0, startPt.z);
    archGroup.rotation.y = startPt.heading;

    const steelMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'StartArch_Steel',
      colorHex: 0x334155,
      roughness: 0.36,
      metalness: 0.82,
    });
    const trimMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'StartArch_ChromeTrim',
      colorHex: 0xe2e8f0,
      roughness: 0.22,
      metalness: 0.9,
    });
    const bannerTex = this.pbr.getStartBannerTexture();
    const bannerMat = new THREE.MeshStandardMaterial({
      name: 'StartArch_Banner',
      color: 0xffffff,
      map: bannerTex ?? null,
      roughness: 0.42,
      metalness: 0.12,
    });

    const span = this.trackWidth + 2.4;
    const height = 8.4;

    for (const side of [-1, 1]) {
      const x = side * (span * 0.5);
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.2, 1.8), steelMat);
      plinth.position.set(x, 0.6, 0);
      archGroup.add(plinth);

      for (const dz of [-0.42, 0.42]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, height, 12), trimMat);
        col.position.set(x, height * 0.5 + 0.5, dz);
        col.castShadow = true;
        archGroup.add(col);
      }

      for (let r = 1.8; r < height; r += 1.8) {
        const brace = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.92), steelMat);
        brace.position.set(x, r, 0);
        archGroup.add(brace);
      }
    }

    const truss = new THREE.Mesh(new THREE.BoxGeometry(span + 0.8, 0.7, 0.9), steelMat);
    truss.position.set(0, height + 0.55, 0);
    archGroup.add(truss);

    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(span - 0.8, 2.2, 0.36), bannerMat);
    signBoard.position.set(0, height - 0.5, 0);
    signBoard.castShadow = true;
    archGroup.add(signBoard);

    const lightRedMat = new THREE.MeshStandardMaterial({
      name: 'StartArch_RedLight',
      color: 0xff2a4b,
      emissive: 0xff1e42,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    lightRedMat.userData.isNeonEmissive = true;
    lightRedMat.userData.baseEmissiveIntensity = 2.2;

    const podBox = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.65, 0.45), steelMat);
    podBox.position.set(0, height - 1.95, 0);
    archGroup.add(podBox);

    for (let i = -2; i <= 2; i++) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), lightRedMat);
      lamp.position.set(i * 0.82, height - 1.95, -0.22);
      archGroup.add(lamp);
    }

    this.trackGroup.add(archGroup);
  }

  private buildCoastalScenery(routeId: MapRouteId): void {
    const isCauseway = routeId === 'skyline_causeway';

    // 1. Coastal Lighthouse Landmark
    if (!isCauseway) {
      this.buildLighthouseLandmark(-26, 11.4, -14);
    } else {
      this.buildLighthouseLandmark(-102, 1.5, 0);
    }

    // 2. Sculpted Curved Coastal Coconut Palm Trees with veined pinnate fronds & fibrous bark normals
    const barkTex = this.pbr.getPalmBarkTextures();
    const trunkMat = new THREE.MeshStandardMaterial({
      name: 'Palm_TrunkBark',
      color: barkTex.map ? 0xffffff : 0x7c5a3e,
      map: barkTex.map ?? null,
      normalMap: barkTex.normalMap ?? null,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.94,
      metalness: 0.0,
    });
    const frondTex = this.pbr.getPalmFrondTextures();
    const frondMat = new THREE.MeshStandardMaterial({
      name: 'Palm_FrondLeaf',
      color: frondTex.map ? 0xffffff : 0x3b7634,
      map: frondTex.map ?? null,
      normalMap: frondTex.normalMap ?? null,
      normalScale: new THREE.Vector2(0.65, 0.65),
      alphaTest: frondTex.map ? 0.35 : 0.0,
      roughness: 0.68,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const coconutMat = new THREE.MeshStandardMaterial({
      name: 'Palm_Coconut',
      color: 0x4f3520,
      roughness: 0.84,
    });

    const frondGeo = this.createPalmFrondGeometry();

    const createPalmTree = (x: number, y: number, z: number, scale: number, yaw: number) => {
      const tree = new THREE.Group();
      tree.position.set(x, y, z);
      tree.rotation.y = yaw;
      tree.scale.setScalar(scale);

      const h = 8.4;
      const lean = 1.65;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(lean * 0.22, h * 0.35, 0.15),
        new THREE.Vector3(lean * 0.68, h * 0.72, -0.1),
        new THREE.Vector3(lean, h, 0),
      ]);
      const trunkGeo = new THREE.TubeGeometry(curve, 12, 0.28, 8, false);
      const pos = trunkGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vy = pos.getY(i);
        const t = Math.max(0, Math.min(1, vy / h));
        const center = curve.getPoint(t);
        const taper = 1.38 - t * 0.62;
        pos.setXYZ(
          i,
          center.x + (pos.getX(i) - center.x) * taper,
          vy,
          center.z + (pos.getZ(i) - center.z) * taper
        );
      }
      trunkGeo.computeVertexNormals();
      ensureCleanNormals(trunkGeo);

      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      tree.add(trunk);

      const crown = new THREE.Group();
      crown.position.set(lean, h - 0.05, 0);

      for (let c = 0; c < 3; c++) {
        const ca = (c / 3) * Math.PI * 2;
        const nut = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), coconutMat);
        nut.position.set(Math.cos(ca) * 0.28, -0.22, Math.sin(ca) * 0.28);
        crown.add(nut);
      }

      const frondCount = 9;
      for (let f = 0; f < frondCount; f++) {
        const fa = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.16;
        const frond = new THREE.Mesh(frondGeo, frondMat);
        frond.rotation.order = 'YXZ';
        frond.rotation.y = fa;
        frond.rotation.z = f % 2 === 0 ? 0.14 : -0.06;
        frond.castShadow = true;
        crown.add(frond);
      }

      tree.add(crown);
      this.trackGroup.add(tree);
    };

    const palmCount = isCauseway ? 14 : 28;
    for (let i = 0; i < palmCount; i++) {
      const t = (i + 0.35) / palmCount;
      // On causeway, place palms on the scenic east/west peninsula ends
      if (isCauseway && Math.abs(Math.sin(t * Math.PI * 2)) > 0.65) continue;
      const pt = this.getTrackPoint(t);
      const isInland = i % 3 !== 0;
      const side = isInland ? -1 : 1;
      const offset = this.trackWidth * 0.5 + (isInland ? 6.8 + (i % 4) * 3.2 : 5.4 + (i % 2) * 2.2);
      const px = pt.x + Math.cos(pt.heading) * offset * side;
      const pz = pt.z - Math.sin(pt.heading) * offset * side;
      const py = isInland ? -0.18 : -0.36;
      createPalmTree(px, py, pz, 0.85 + (i % 4) * 0.15, i * 1.7);
    }

    // 3. Coastal Boulevard Streetlamps
    const poleMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_LampPole',
      color: 0x263140,
      roughness: 0.38,
      metalness: 0.82,
    });
    const lampGlowMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_LampGlow',
      color: 0xfff3d6,
      emissive: new THREE.Color(0xffbe55),
      emissiveIntensity: 0.2,
      roughness: 0.2,
    });
    lampGlowMat.userData.isStreetLampGlow = true;

    const poleGeo = new THREE.CylinderGeometry(0.075, 0.12, 6.2, 10);
    const armGeo = new THREE.CylinderGeometry(0.055, 0.065, 1.9, 8);
    const headGeo = new THREE.BoxGeometry(0.65, 0.14, 0.32);

    for (let i = 0; i < 24; i++) {
      const t = i / 24;
      const pt = this.getTrackPoint(t);
      const offset = -(this.trackWidth * 0.5 + 2.2);
      const lx = pt.x + Math.cos(pt.heading) * offset;
      const lz = pt.z - Math.sin(pt.heading) * offset;

      const lamp = new THREE.Group();
      lamp.position.set(lx, 0, lz);
      lamp.rotation.y = pt.heading;

      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = 3.1;
      lamp.add(pole);

      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.rotation.z = -Math.PI / 2 + 0.18;
      arm.position.set(0.88, 6.1, 0);
      lamp.add(arm);

      const housing = new THREE.Mesh(headGeo, poleMat);
      housing.position.set(1.78, 6.22, 0);
      lamp.add(housing);

      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.06, 0.24), lampGlowMat);
      bulb.position.set(1.78, 6.13, 0);
      lamp.add(bulb);

      this.trackGroup.add(lamp);
    }

    // 4. Weathered Coastal Shoreline Boulders with photorealistic granite/limestone relief
    const rockTex = this.pbr.getBoulderTextures();
    const rockMat = new THREE.MeshStandardMaterial({
      name: 'Coastal_Boulder',
      color: rockTex.map ? 0xd4cdc0 : 0x867f73,
      map: rockTex.map ?? null,
      normalMap: rockTex.normalMap ?? null,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: rockTex.roughnessMap ?? null,
      aoMap: rockTex.aoMap ?? null,
      aoMapIntensity: 0.55,
      roughness: 0.95,
      metalness: 0.02,
    });
    const rockGeo = ensureCleanNormals(new THREE.IcosahedronGeometry(2.3, 2));
    const rPos = rockGeo.attributes.position;
    for (let i = 0; i < rPos.count; i++) {
      const vx = rPos.getX(i);
      const vy = rPos.getY(i);
      const vz = rPos.getZ(i);
      const deform = 0.85 + Math.sin(vx * 2.1 + vz * 1.7) * 0.18 + Math.cos(vy * 2.3) * 0.12;
      rPos.setXYZ(i, vx * deform, vy * deform * 0.68, vz * deform);
    }
    rockGeo.computeVertexNormals();

    for (let i = 0; i < 18; i++) {
      const t = (i + 0.4) / 18;
      const pt = sampleRoutePoint(routeId, t);
      const distOut = this.trackWidth * 0.5 + 14 + (i % 3) * 7;
      const rock = new THREE.Mesh(rockGeo, rockMat);
      rock.position.set(
        pt.x + pt.rightX * distOut,
        -1.65 + (i % 2) * 0.2,
        pt.z + pt.rightZ * distOut
      );
      rock.scale.set(1.1 + (i % 3) * 0.4, 0.52 + (i % 3) * 0.18, 1.0 + (i % 2) * 0.35);
      rock.rotation.set(i * 0.3, i * 1.1, 0);
      rock.castShadow = true;
      rock.receiveShadow = true;
      this.trackGroup.add(rock);
    }
  }

  private createPalmFrondGeometry(): THREE.BufferGeometry {
    const segs = 9;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const x = t * 3.75;
      const y = Math.sin(t * Math.PI * 0.82) * 0.78 - t * t * 1.45;
      const halfWidth = Math.sin(Math.pow(t, 0.65) * Math.PI) * 0.68;
      const droopZ = halfWidth * 0.35;

      positions.push(x, y - droopZ, -halfWidth);
      uvs.push(0, t);

      positions.push(x, y + 0.08, 0);
      uvs.push(0.5, t);

      positions.push(x, y - droopZ, halfWidth);
      uvs.push(1, t);
    }

    for (let i = 0; i < segs; i++) {
      const r0 = i * 3;
      const r1 = (i + 1) * 3;
      indices.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
      indices.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return ensureCleanNormals(geo);
  }

  private buildLighthouseLandmark(x: number, y: number, z: number): void {
    const group = new THREE.Group();
    group.name = 'CoastalLighthouse';
    group.position.set(x, y, z);

    const seawallTex = this.pbr.getSeawallTextures();
    const whiteMat = new THREE.MeshStandardMaterial({
      name: 'Lighthouse_Stucco',
      color: 0xf0ece2,
      normalMap: seawallTex.normalMap ?? null,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughness: 0.86,
    });
    const crimsonMat = new THREE.MeshStandardMaterial({
      name: 'Lighthouse_Stripe',
      color: 0xb82430,
      normalMap: seawallTex.normalMap ?? null,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughness: 0.72,
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      name: 'Lighthouse_Roof',
      color: 0x1e293b,
      roughness: 0.42,
      metalness: 0.75,
    });
    const beaconMat = new THREE.MeshStandardMaterial({
      name: 'Lighthouse_Beacon',
      color: 0xfff5c0,
      emissive: 0xffd166,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });
    beaconMat.userData.isNeonEmissive = true;
    beaconMat.userData.baseEmissiveIntensity = 2.2;

    const base = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 5.2, 2.2, 16), darkMetalMat);
    base.position.y = 1.1;
    group.add(base);

    const tier1 = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.1, 6.0, 16), whiteMat);
    tier1.position.y = 5.0;
    const tier2 = new THREE.Mesh(new THREE.CylinderGeometry(2.85, 3.4, 4.5, 16), crimsonMat);
    tier2.position.y = 10.25;
    const tier3 = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.85, 5.2, 16), whiteMat);
    tier3.position.y = 15.1;
    group.add(tier1, tier2, tier3);

    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 2.55, 0.7, 16), darkMetalMat);
    gallery.position.y = 18.0;
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.85, 2.6, 16), beaconMat);
    lantern.position.y = 19.6;
    const dome = new THREE.Mesh(new THREE.ConeGeometry(2.35, 2.5, 16), crimsonMat);
    dome.position.y = 22.1;
    group.add(gallery, lantern, dome);

    const beamPivot = new THREE.Group();
    beamPivot.position.y = 19.6;
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe8a3,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const beamCone = new THREE.Mesh(new THREE.ConeGeometry(3.8, 34, 16, 1, true), beamMat);
    beamCone.rotation.z = Math.PI / 2;
    beamCone.position.x = 18;
    beamPivot.add(beamCone);
    group.add(beamPivot);
    this.lighthouseBeam = beamPivot;

    this.trackGroup.add(group);
  }

  private buildTakedownArena(): void {
    const arenaTex = this.pbr.getArenaFloorTextures();
    const asphaltBundle = this.pbr.getBundle('asphalt_road');
    const floorMat = new THREE.MeshPhysicalMaterial({
      name: 'Arena_AsphaltFloor',
      color: 0x8aa0be,
      map: arenaTex.map ?? asphaltBundle.albedo,
      normalMap: arenaTex.normalMap ?? asphaltBundle.normal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: arenaTex.roughnessMap ?? asphaltBundle.roughness,
      roughness: 0.78,
      metalness: 0.18,
      clearcoat: 0.14,
      clearcoatRoughness: 0.36,
      envMapIntensity: 0.65,
    });

    const wallBaseMat = this.pbr.createPhysicalMaterial('brushed_metal', {
      name: 'Arena_WallArmor',
      colorHex: 0x1e2536,
      roughness: 0.38,
      metalness: 0.78,
    });
    const wallNeonMat = new THREE.MeshStandardMaterial({
      name: 'Arena_NeonRail',
      color: 0xff2a85,
      emissive: 0xff007f,
      emissiveIntensity: 2.0,
      roughness: 0.2,
    });
    wallNeonMat.userData.isNeonEmissive = true;
    wallNeonMat.userData.baseEmissiveIntensity = 2.0;

    const pillarArmorMat = this.pbr.createPhysicalMaterial('carbon_fiber', {
      name: 'Arena_PillarCore',
    });
    const pillarRingMat = new THREE.MeshStandardMaterial({
      name: 'Arena_PillarHalo',
      color: 0x00f0ff,
      emissive: 0x00e5ff,
      emissiveIntensity: 2.2,
      roughness: 0.18,
    });
    pillarRingMat.userData.isNeonEmissive = true;
    pillarRingMat.userData.baseEmissiveIntensity = 2.2;

    const orbMat = new THREE.MeshPhysicalMaterial({
      name: 'Arena_ShockwaveOrb',
      color: 0xc026d3,
      emissive: 0xb517ff,
      emissiveIntensity: 2.6,
      roughness: 0.14,
      metalness: 0.2,
      clearcoat: 1.0,
    });
    orbMat.userData.isNeonEmissive = true;
    orbMat.userData.baseEmissiveIntensity = 2.6;

    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(this.arenaRadius + 2, this.arenaRadius + 3.5, 0.8, 8),
      floorMat
    );
    floor.position.y = -0.4;
    floor.receiveShadow = true;
    this.arenaGroup.add(floor);

    const centerRing = new THREE.Mesh(new THREE.RingGeometry(11.4, 12.2, 48), pillarRingMat);
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.y = 0.03;
    this.arenaGroup.add(centerRing);

    const sides = 8;
    const sideLen = 2 * this.arenaRadius * Math.tan(Math.PI / sides);
    const baseWallGeo = new THREE.BoxGeometry(sideLen + 1.4, 3.8, 1.5);
    const railGeo = new THREE.BoxGeometry(sideLen + 0.6, 0.26, 1.72);
    for (let i = 0; i < sides; i++) {
      const angle = (i / sides) * Math.PI * 2 + Math.PI / sides;
      const wallGroup = new THREE.Group();
      wallGroup.name = `ArenaWall_${i + 1}`;
      wallGroup.position.set(
        Math.cos(angle) * this.arenaRadius,
        0,
        Math.sin(angle) * this.arenaRadius
      );
      wallGroup.rotation.y = -angle + Math.PI / 2;

      const armor = new THREE.Mesh(baseWallGeo, wallBaseMat);
      armor.position.y = 1.9;
      const lowRail = new THREE.Mesh(railGeo, wallNeonMat);
      lowRail.position.y = 1.05;
      const highRail = new THREE.Mesh(railGeo, wallNeonMat);
      highRail.position.y = 3.25;

      wallGroup.add(armor, lowRail, highRail);
      this.arenaGroup.add(wallGroup);
    }

    const pillarOffset = 22;
    const pillarCoords: Array<[number, number]> = [
      [-pillarOffset, -pillarOffset],
      [pillarOffset, -pillarOffset],
      [-pillarOffset, pillarOffset],
      [pillarOffset, pillarOffset],
    ];
    pillarCoords.forEach(([px, pz], idx) => {
      const pylon = new THREE.Group();
      pylon.name = `ArenaPillar_${idx + 1}`;
      pylon.position.set(px, 0, pz);

      const core = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.75, 6.4, 16), pillarArmorMat);
      core.position.y = 3.2;
      core.castShadow = true;
      pylon.add(core);

      const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.4, 0.55, 16), wallBaseMat);
      cap.position.y = 6.5;
      pylon.add(cap);

      const ring1 = new THREE.Mesh(new THREE.TorusGeometry(2.72, 0.16, 12, 32), pillarRingMat);
      ring1.rotation.x = Math.PI / 2;
      ring1.position.y = 1.8;
      const ring2 = ring1.clone();
      ring2.position.y = 4.6;
      pylon.add(ring1, ring2);
      this.pillarRings.push(ring1, ring2);

      this.arenaGroup.add(pylon);
      this.arenaPillars.push({
        id: idx + 1,
        x: px,
        z: pz,
        radius: 3.0,
      });
    });

    const orbGeo = new THREE.OctahedronGeometry(0.68, 0);
    const orbRingRadius = 29;
    for (let i = 0; i < 8; i++) {
      const angle = ((i + 0.5) / 8) * Math.PI * 2;
      const ox = Math.cos(angle) * orbRingRadius;
      const oz = Math.sin(angle) * orbRingRadius;
      const orbMesh = new THREE.Mesh(orbGeo, orbMat);
      orbMesh.name = `EnergyOrb_${i + 1}`;
      orbMesh.position.set(ox, 1.05, oz);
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
