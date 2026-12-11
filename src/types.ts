import type * as THREE from 'three';

export type CharacterId = 'capybara' | 'pelican' | 'koala' | 'monk_bear' | 'kun_toy';

export type VehicleId =
  | 'motorcycle'
  | 'sports_car'
  | 'scooter'
  | 'twist_car'
  | 'bicycle'
  | 'unicycle';

export type ScenePresetId = 'sunny_coast' | 'golden_sunset' | 'neon_cyber';

export type MapRouteId = 'coast_loop' | 's_bay_circuit' | 'skyline_causeway';

export type GameMode = 'desktop' | 'racing' | 'takedown';

export type CameraMode = 'orbit' | 'chase' | 'hood' | 'cinematic';

export type PbrChannel =
  | 'albedo'
  | 'normal'
  | 'roughness'
  | 'metalness'
  | 'ao'
  | 'emissive';

export const ALL_PBR_CHANNELS: readonly PbrChannel[] = [
  'albedo',
  'normal',
  'roughness',
  'metalness',
  'ao',
  'emissive',
] as const;

export type PbrMaterialPreset =
  | 'fur_capybara'
  | 'feathers_pelican'
  | 'fur_koala'
  | 'fur_bear'
  | 'brocade_kasaya'
  | 'denim_overalls'
  | 'car_paint'
  | 'brushed_metal'
  | 'carbon_fiber'
  | 'rubber_tire'
  | 'asphalt_road'
  | 'neon_panel';

export interface PbrChannelMap {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
  metalness: THREE.DataTexture;
  ao: THREE.DataTexture;
  emissive: THREE.DataTexture;
}

export interface CharacterConfig {
  id: CharacterId;
  name: string;
  englishName: string;
  isDefault: boolean;
  sizeMultiplier: number;
  description: string;
  materialPreset: PbrMaterialPreset;
  accentColor: number;
  secondaryColor: number;
}

export interface VehiclePhysicsStats {
  maxSpeed: number; // m/s
  acceleration: number; // m/s^2
  brakeForce: number; // m/s^2
  mass: number; // kg equivalent for collision impulse
  durability: number; // resistance to takedown
  turnRate: number; // rad/s
  maxLeanAngle: number; // rad
  driftGrip: number; // 0..1
  nitroMultiplier: number;
}

export interface VehicleConfig {
  id: VehicleId;
  name: string;
  englishName: string;
  isDefault: boolean;
  ridePose: 'seated' | 'standing' | 'low_seated';
  wheelCount: number;
  paintColor: number;
  accentColor: number;
  description: string;
  seatOffset: [number, number, number];
  handlebarOffset: [number, number, number];
  stats: VehiclePhysicsStats;
}

export interface ScenePresetConfig {
  id: ScenePresetId;
  name: string;
  englishName: string;
  isDefault: boolean;
  skyTopColor: number;
  skyBottomColor: number;
  fogColor: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  sunPosition: [number, number, number];
  hemiSkyColor: number;
  hemiGroundColor: number;
  hemiIntensity: number;
  emissiveBoost: number;
  exposure: number;
  oceanColor: number;
}

export interface MapRouteConfig {
  id: MapRouteId;
  name: string;
  englishName: string;
  isDefault: boolean;
  description: string;
  trackWidth: number;
  hasBridgeTowers: boolean;
}

export interface InputState {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1 (left negative, right positive)
  nitro: boolean;
  spin360: boolean;
  toggleCamera: boolean;
  toggleHud: boolean;
  togglePause?: boolean;
  anyManualInput: boolean;
  activeDevice: 'keyboard' | 'gamepad' | 'touch';
}

export interface TransformOverride {
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  scale: number;
  rotationY: number; // degrees
}

export interface StoredCustomAsset {
  slot: 'character' | 'vehicle';
  targetId: string;
  fileName: string;
  format: 'glb' | 'gltf' | 'obj' | 'fbx';
  data: ArrayBuffer;
  transform: TransformOverride;
  updatedAt: number;
}

export interface StoredTextureOverride {
  key: string; // `${materialName}:${channel}`
  materialName: string;
  channel: PbrChannel;
  dataUrl: string;
  updatedAt: number;
}

export interface AssetManifest {
  version: string;
  exportedAt: string;
  characterId: CharacterId;
  vehicleId: VehicleId;
  scenePresetId: ScenePresetId;
  sockets: {
    Socket_Seat: [number, number, number];
    Socket_Handlebar: [number, number, number];
  };
  characterScale: number;
  materials: Array<{
    meshName: string;
    materialName: string;
    channels: Record<PbrChannel, boolean>;
    roughness: number;
    metalness: number;
    clearcoat?: number;
  }>;
}

export interface RacerState {
  id: string;
  name: string;
  isPlayer: boolean;
  characterId: CharacterId;
  vehicleId: VehicleId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  speed: number;
  leanAngle: number;
  nitro: number; // 0..100
  shockwaveActive: boolean;
  shockwaveTimer: number;
  spin360Timer: number; // > 0 while performing 360 takedown spin
  spin360Angle: number;
  hitInvulnTimer: number;
  respawnTimer: number;
  lap: number;
  checkpointIndex: number;
  routeT?: number;
  totalProgress: number;
  finished: boolean;
  finishTime: number | null;
  takedowns: number;
  takenDownCount: number;
  comboCount: number;
  comboTimer: number;
  health: number; // 0..100 for takedown mode
  aiTargetOffset: number;
  aiAggression: number;
}

export interface TakedownBannerEvent {
  attackerName: string;
  victimName: string;
  kind: 'SHOCKWAVE' | 'SPIN_360' | 'WALL_SLAM' | 'TAKEDOWN';
  combo: number;
  timestamp: number;
}

export interface GameHudSnapshot {
  mode: GameMode;
  rendererBackend: 'WebGPU' | 'WebGL2';
  fps?: number;
  characterId: CharacterId;
  vehicleId: VehicleId;
  scenePresetId: ScenePresetId;
  mapRouteId: MapRouteId;
  cameraMode: CameraMode;
  hudVisible: boolean;
  paused: boolean;
  desktopAutoPilot: boolean;
  desktopCountdownSec: number;
  speedKmh: number;
  nitro: number;
  shockwaveReady: boolean;
  shockwaveActive: boolean;
  spin360Active: boolean;
  lap: number;
  maxLaps: number;
  rank: number;
  totalRacers: number;
  remainingTimeSec: number;
  elapsedTimeSec: number;
  score: number;
  combo: number;
  matchFinished: boolean;
  standings: Array<{
    id: string;
    name: string;
    isPlayer: boolean;
    rank: number;
    lap: number;
    takedowns: number;
    finished: boolean;
  }>;
  latestBanner: TakedownBannerEvent | null;
  minimapPoints: Array<{
    x: number;
    z: number;
    isPlayer: boolean;
    color: string;
  }>;
  routeOutline: Array<{ x: number; z: number }>;
}
