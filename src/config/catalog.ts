import type {
  CharacterConfig,
  CharacterId,
  MapRouteConfig,
  MapRouteId,
  ScenePresetConfig,
  ScenePresetId,
  VehicleConfig,
  VehicleId,
} from '../types';

export const DEFAULT_CHARACTER_ID: CharacterId = 'capybara';
export const DEFAULT_VEHICLE_ID: VehicleId = 'motorcycle';
export const DEFAULT_SCENE_PRESET_ID: ScenePresetId = 'sunny_coast';
export const DEFAULT_MAP_ROUTE_ID: MapRouteId = 'coast_loop';

/** Desktop mode rotates every 180 seconds (3 minutes) */
export const DESKTOP_ROTATION_INTERVAL_SEC = 180;

/** Racing mode: 6 racers, 3 laps, 5-minute timeout */
export const RACING_MAX_LAPS = 3;
export const RACING_TIMEOUT_SEC = 300;

/** Takedown mode: 6 racers, 5-minute countdown */
export const TAKEDOWN_DURATION_SEC = 300;

export const CHARACTERS: readonly CharacterConfig[] = [
  {
    id: 'capybara',
    name: '水豚',
    englishName: 'Capybara',
    isDefault: true,
    sizeMultiplier: 1.0,
    description: '写实短毛皮法线贴图、淡定眯眼、头顶光泽小橘子，行驶时淡定微点头。',
    materialPreset: 'fur_capybara',
    accentColor: 0xff8c1a, // glossy tangerine
    secondaryColor: 0x6b4c35,
  },
  {
    id: 'pelican',
    name: '鹈鹕',
    englishName: 'Pelican',
    isDefault: false,
    sizeMultiplier: 1.24,
    description: '层叠羽毛 PBR 贴图、长喙与大喉囊，行驶时双翼随风微振。',
    materialPreset: 'feathers_pelican',
    accentColor: 0xf2a93b,
    secondaryColor: 0xf4f1ea,
  },
  {
    id: 'koala',
    name: '考拉',
    englishName: 'Koala',
    isDefault: false,
    sizeMultiplier: 0.8,
    description: '灰白绒毛 PBR、大黑鼻与绒毛大耳，紧抱车把呈现娇小体格反差。',
    materialPreset: 'fur_koala',
    accentColor: 0x1e2024,
    secondaryColor: 0x9aa0a6,
  },
  {
    id: 'monk_bear',
    name: '穿袈裟的黑熊',
    englishName: 'Monk Bear',
    isDefault: false,
    sizeMultiplier: 1.88,
    description: '粗黑毛皮 + 金边织锦袈裟 PBR + 18 颗紫檀佛珠，巨型体格骑小车强反差。',
    materialPreset: 'fur_bear',
    accentColor: 0xd99b26,
    secondaryColor: 0x9e1b1b,
  },
  {
    id: 'kun_toy',
    name: '背带裤蔡徐坤 (Q版潮玩)',
    englishName: 'Overalls Designer Toy',
    isDefault: false,
    sizeMultiplier: 1.12,
    description: '抽象 Q 版潮玩玩偶造型、银色中分发型、写实牛仔背带裤与悬浮自转迷你篮球挂件。',
    materialPreset: 'denim_overalls',
    accentColor: 0xd96b27, // mini basketball
    secondaryColor: 0xd8dce3, // silver hair
  },
] as const;

export const VEHICLES: readonly VehicleConfig[] = [
  {
    id: 'motorcycle',
    name: '摩托车',
    englishName: 'Superbike Motorcycle',
    isDefault: true,
    ridePose: 'seated',
    wheelCount: 2,
    paintColor: 0x47c224, // Kawasaki Ninja lime-emerald racing clearcoat
    accentColor: 0xe6b84c, // inverted gold front fork
    description: '忍者风多段导流罩、双LED头灯、倒置金色前叉、编织车架、高速压弯悬架联动。',
    seatOffset: [0, 0.9, -0.22],
    handlebarOffset: [0, 1.06, 0.56],
    stats: {
      maxSpeed: 54,
      acceleration: 28,
      brakeForce: 34,
      mass: 240,
      durability: 100,
      turnRate: 2.35,
      maxLeanAngle: 0.55,
      driftGrip: 0.86,
      nitroMultiplier: 1.42,
    },
  },
  {
    id: 'sports_car',
    name: '跑车',
    englishName: 'Open-Top GT Sports Car',
    isDefault: false,
    ridePose: 'low_seated',
    wheelCount: 4,
    paintColor: 0x1668e3,
    accentColor: 0x1e2229, // carbon fiber GT wing
    description: '碳纤维 GT 尾翼、敞篷座舱（骑手完整可见）、低重心四轮漂移。',
    seatOffset: [0, 0.68, -0.15],
    handlebarOffset: [0, 0.88, 0.45],
    stats: {
      maxSpeed: 62,
      acceleration: 32,
      brakeForce: 38,
      mass: 1280,
      durability: 165,
      turnRate: 2.0,
      maxLeanAngle: 0.1,
      driftGrip: 0.9,
      nitroMultiplier: 1.48,
    },
  },
  {
    id: 'scooter',
    name: '滑板车',
    englishName: 'CNC Kick Scooter',
    isDefault: false,
    ridePose: 'standing',
    wheelCount: 2,
    paintColor: 0x12b886,
    accentColor: 0xc0c8d2, // CNC aluminum stem
    description: 'CNC 铝合金立杆、站立骑姿、极小转弯半径。',
    seatOffset: [0, 0.56, -0.12],
    handlebarOffset: [0, 1.18, 0.44],
    stats: {
      maxSpeed: 34,
      acceleration: 24,
      brakeForce: 30,
      mass: 65,
      durability: 60,
      turnRate: 3.4,
      maxLeanAngle: 0.32,
      driftGrip: 0.8,
      nitroMultiplier: 1.38,
    },
  },
  {
    id: 'twist_car',
    name: '溜溜车（扭扭车）',
    englishName: 'Wiggle Twist Car',
    isDefault: false,
    ridePose: 'low_seated',
    wheelCount: 4,
    paintColor: 0xffb703,
    accentColor: 0xfb5607,
    description: '贴地胶囊车壳、蝴蝶方向盘、低矮搞笑视角。',
    seatOffset: [0, 0.42, -0.16],
    handlebarOffset: [0, 0.68, 0.34],
    stats: {
      maxSpeed: 38,
      acceleration: 25,
      brakeForce: 28,
      mass: 90,
      durability: 72,
      turnRate: 3.1,
      maxLeanAngle: 0.16,
      driftGrip: 0.78,
      nitroMultiplier: 1.36,
    },
  },
  {
    id: 'bicycle',
    name: '自行车',
    englishName: 'Carbon Road Bicycle',
    isDefault: false,
    ridePose: 'seated',
    wheelCount: 2,
    paintColor: 0xf4f6f8,
    accentColor: 0xe8590c,
    description: '菱形公路车架、脚踏曲柄与轮组联动旋转、双轮轻盈压弯。',
    seatOffset: [0, 0.96, -0.22],
    handlebarOffset: [0, 1.02, 0.48],
    stats: {
      maxSpeed: 44,
      acceleration: 23,
      brakeForce: 32,
      mass: 85,
      durability: 75,
      turnRate: 2.75,
      maxLeanAngle: 0.44,
      driftGrip: 0.84,
      nitroMultiplier: 1.4,
    },
  },
  {
    id: 'unicycle',
    name: '独轮车',
    englishName: 'Stunt Unicycle',
    isDefault: false,
    ridePose: 'seated',
    wheelCount: 1,
    paintColor: 0x9c36b5,
    accentColor: 0xffd43b,
    description: '单轮重心控制、原地高灵活性转向、极强喜剧反差效果。',
    seatOffset: [0, 0.98, 0.0],
    handlebarOffset: [0, 1.06, 0.24],
    stats: {
      maxSpeed: 42,
      acceleration: 26,
      brakeForce: 26,
      mass: 60,
      durability: 55,
      turnRate: 3.6,
      maxLeanAngle: 0.38,
      driftGrip: 0.75,
      nitroMultiplier: 1.45,
    },
  },
] as const;

export const SCENE_PRESETS: readonly ScenePresetConfig[] = [
  {
    id: 'sunny_coast',
    name: '阳光海岸公路',
    englishName: 'Sunny Coastal Highway',
    isDefault: true,
    skyTopColor: 0x1e88e5,
    skyBottomColor: 0xb3e5fc,
    fogColor: 0xc9e9f6,
    fogDensity: 0.0022,
    sunColor: 0xfff3d6,
    sunIntensity: 3.1,
    sunPosition: [70, 95, 45],
    hemiSkyColor: 0x90d5ff,
    hemiGroundColor: 0x8d7b68,
    hemiIntensity: 1.15,
    emissiveBoost: 0.7,
    exposure: 1.08,
    oceanColor: 0x0b7fab,
  },
  {
    id: 'golden_sunset',
    name: '落日黄金湾',
    englishName: 'Golden Sunset Bay',
    isDefault: false,
    skyTopColor: 0x3b1d5e,
    skyBottomColor: 0xff8a4c,
    fogColor: 0xf4976c,
    fogDensity: 0.0028,
    sunColor: 0xff944d,
    sunIntensity: 3.5,
    sunPosition: [-110, 26, -60],
    hemiSkyColor: 0xffb37a,
    hemiGroundColor: 0x4b2e39,
    hemiIntensity: 0.95,
    emissiveBoost: 1.1,
    exposure: 1.12,
    oceanColor: 0x2d4a6b,
  },
  {
    id: 'neon_cyber',
    name: '霓虹赛博港湾',
    englishName: 'Neon Cyber Harbor',
    isDefault: false,
    skyTopColor: 0x050816,
    skyBottomColor: 0x141b3d,
    fogColor: 0x0c1129,
    fogDensity: 0.0034,
    sunColor: 0x6ea8ff,
    sunIntensity: 1.15,
    sunPosition: [40, 65, -70],
    hemiSkyColor: 0x3a4d8f,
    hemiGroundColor: 0x130c24,
    hemiIntensity: 0.65,
    emissiveBoost: 2.6,
    exposure: 1.2,
    oceanColor: 0x071329,
  },
] as const;

export const MAP_ROUTES: readonly MapRouteConfig[] = [
  {
    id: 'coast_loop',
    name: '黄金环海大道',
    englishName: 'Golden Coast Loop',
    isDefault: true,
    description: '经典开阔环岛滨海公路，俯瞰灯塔岬角与落日海面。',
    trackWidth: 18,
    hasBridgeTowers: false,
  },
  {
    id: 's_bay_circuit',
    name: '弯月海湾 S弯',
    englishName: 'Crescent Bay S-Circuit',
    isDefault: false,
    description: '起伏多弯的月牙海岸线与连续高速 S 弯道，压弯体验拉满。',
    trackWidth: 18,
    hasBridgeTowers: false,
  },
  {
    id: 'skyline_causeway',
    name: '跨海大桥环线',
    englishName: 'Ocean Causeway Circuit',
    isDefault: false,
    description: '横跨碧蓝海湾的双塔斜拉跨海长直道与半岛发卡弯。',
    trackWidth: 19,
    hasBridgeTowers: true,
  },
] as const;

export function getCharacterConfig(id: CharacterId): CharacterConfig {
  const found = CHARACTERS.find((c) => c.id === id);
  return found ?? CHARACTERS[0];
}

export function getVehicleConfig(id: VehicleId): VehicleConfig {
  const found = VEHICLES.find((v) => v.id === id);
  return found ?? VEHICLES[0];
}

export function getScenePresetConfig(id: ScenePresetId): ScenePresetConfig {
  const found = SCENE_PRESETS.find((s) => s.id === id);
  return found ?? SCENE_PRESETS[0];
}

export function getMapRouteConfig(id: MapRouteId): MapRouteConfig {
  const found = MAP_ROUTES.find((r) => r.id === id);
  return found ?? MAP_ROUTES[0];
}
