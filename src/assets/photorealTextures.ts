import asphaltRoadUrl from './images/pbr_asphalt_road_1796975702025.jpg';
import limestoneWallUrl from './images/pbr_limestone_wall_1796975702875.jpg';
import capybaraFurUrl from './images/pbr_capybara_fur_1796975703307.jpg';
import pelicanFeathersUrl from './images/pbr_pelican_feathers_1796975703095.jpg';
import coastalGroundUrl from './images/pbr_coastal_ground_1796975703603.jpg';
import carbonWeaveUrl from './images/pbr_carbon_weave_1796975704634.jpg';

export type PhotorealPresetId =
  | 'asphalt_road'
  | 'limestone_wall'
  | 'coastal_ground'
  | 'capybara_fur'
  | 'pelican_feathers'
  | 'carbon_weave';

export interface PhotorealPresetMeta {
  id: PhotorealPresetId;
  label: string;
  url: string;
  normalStrength: number;
  roughnessMin: number;
  roughnessMax: number;
  aoStrength: number;
  invertRoughness: boolean;
}

export const PHOTOREAL_URLS: Record<PhotorealPresetId, string> = {
  asphalt_road: asphaltRoadUrl,
  limestone_wall: limestoneWallUrl,
  coastal_ground: coastalGroundUrl,
  capybara_fur: capybaraFurUrl,
  pelican_feathers: pelicanFeathersUrl,
  carbon_weave: carbonWeaveUrl,
};

export const PHOTOREAL_PRESETS: readonly PhotorealPresetMeta[] = [
  {
    id: 'asphalt_road',
    label: '写实粗颗粒沥青',
    url: asphaltRoadUrl,
    normalStrength: 1.55,
    roughnessMin: 0.64,
    roughnessMax: 0.94,
    aoStrength: 0.52,
    invertRoughness: true,
  },
  {
    id: 'limestone_wall',
    label: '海岸风化石灰岩',
    url: limestoneWallUrl,
    normalStrength: 2.15,
    roughnessMin: 0.72,
    roughnessMax: 0.96,
    aoStrength: 0.65,
    invertRoughness: true,
  },
  {
    id: 'coastal_ground',
    label: '海岛岩石草坡地',
    url: coastalGroundUrl,
    normalStrength: 1.85,
    roughnessMin: 0.78,
    roughnessMax: 0.98,
    aoStrength: 0.6,
    invertRoughness: true,
  },
  {
    id: 'capybara_fur',
    label: '写实水豚粗硬毛发',
    url: capybaraFurUrl,
    normalStrength: 1.9,
    roughnessMin: 0.74,
    roughnessMax: 0.96,
    aoStrength: 0.58,
    invertRoughness: true,
  },
  {
    id: 'pelican_feathers',
    label: '写实鹈鹕层叠羽毛',
    url: pelicanFeathersUrl,
    normalStrength: 1.65,
    roughnessMin: 0.54,
    roughnessMax: 0.86,
    aoStrength: 0.48,
    invertRoughness: true,
  },
  {
    id: 'carbon_weave',
    label: '车规斜纹碳纤维',
    url: carbonWeaveUrl,
    normalStrength: 1.35,
    roughnessMin: 0.2,
    roughnessMax: 0.46,
    aoStrength: 0.45,
    invertRoughness: true,
  },
];

export {
  derivePbrMapsFromRgba,
  type DerivePbrOptions,
  type DerivedPbrBytes,
} from './pbrDerive';
