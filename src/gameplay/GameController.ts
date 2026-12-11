import * as THREE from 'three';
import { CharacterFactory } from '../assets/CharacterFactory';
import { VehicleFactory } from '../assets/VehicleFactory';
import {
  CHARACTERS,
  DEFAULT_CHARACTER_ID,
  DEFAULT_SCENE_PRESET_ID,
  DEFAULT_VEHICLE_ID,
  DESKTOP_ROTATION_INTERVAL_SEC,
  getVehicleConfig,
  RACING_MAX_LAPS,
  RACING_TIMEOUT_SEC,
  SCENE_PRESETS,
  TAKEDOWN_DURATION_SEC,
  VEHICLES,
} from '../config/catalog';
import { EnvironmentBuilder } from '../engine/EnvironmentBuilder';
import { ParticleSystem } from '../engine/ParticleSystem';
import type {
  CameraMode,
  CharacterId,
  GameHudSnapshot,
  GameMode,
  InputState,
  RacerState,
  ScenePresetId,
  TakedownBannerEvent,
  TransformOverride,
  VehicleId,
} from '../types';
import { AudioSynth } from './AudioSynth';

export interface RacerRig {
  state: RacerState;
  root: THREE.Group;
  vehicleRoot: THREE.Group;
  characterRoot: THREE.Group;
}

export interface GameControllerCallbacks {
  onScenePresetChange?: (preset: ScenePresetId) => void;
  onFadeOverlayChange?: (opacity: number) => void;
  onPlayerAssetRebuilt?: (vehicleRoot: THREE.Group, characterRoot: THREE.Group) => void;
}

const AI_NAMES = ['卡皮巴拉·极速', '鹈鹕空军', '考拉贴地飞', '禅师巨熊', '潮玩篮球手'];
const MINIMAP_COLORS = ['#ffbe0b', '#00f5d4', '#ff595e', '#8ac926', '#1982c4', '#c77dff'];

/**
 * Orchestrates Desktop Showcase (180s auto-rotation + Fade-Out -> Swap -> Fade-In),
 * 6-Racer 3-Lap Coastal Racing, and 6-Racer 5-Minute Asphalt-Style Takedown Arena.
 */
export class GameController {
  public readonly racersGroup = new THREE.Group();
  public readonly rigs: RacerRig[] = [];

  private mode: GameMode = 'desktop';
  private cameraMode: CameraMode = 'orbit';
  private hudVisible = true;

  private playerCharacterId: CharacterId = DEFAULT_CHARACTER_ID;
  private playerVehicleId: VehicleId = DEFAULT_VEHICLE_ID;
  private scenePresetId: ScenePresetId = DEFAULT_SCENE_PRESET_ID;

  // Desktop showcase auto-rotation & fade state machine
  private desktopAutoPilot = true;
  private manualIdleTimer = 0;
  private desktopRotationTimer = 0;
  private desktopRotationIndex = 0;
  private fadePhase: 'none' | 'fade_out' | 'fade_in' = 'none';
  private fadeProgress = 0;
  private pendingSwapAction: (() => void) | null = null;

  // Match timers & Asphalt hitstop/shake
  private elapsedTimeSec = 0;
  private matchTimeSec = 0;
  private matchFinished = false;
  private hitstopTimer = 0;
  private cameraShakeIntensity = 0;
  private cameraNeedsSnap = true;
  private lastOrbitPlayerPos = new THREE.Vector3();
  private latestBanner: TakedownBannerEvent | null = null;

  // Optional custom imported meshes for player slot
  private customCharacterNode: THREE.Object3D | null = null;
  private customCharacterTransform: TransformOverride = {
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    scale: 1,
    rotationY: 0,
  };
  private customVehicleNode: THREE.Object3D | null = null;
  private customVehicleTransform: TransformOverride = {
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    scale: 1,
    rotationY: 0,
  };

  private readonly characterFactory: CharacterFactory;
  private readonly vehicleFactory: VehicleFactory;
  private readonly environment: EnvironmentBuilder;
  private readonly particles: ParticleSystem;
  private readonly audio: AudioSynth;
  private readonly callbacks: GameControllerCallbacks;

  constructor(deps: {
    characterFactory: CharacterFactory;
    vehicleFactory: VehicleFactory;
    environment: EnvironmentBuilder;
    particles: ParticleSystem;
    audio: AudioSynth;
    callbacks?: GameControllerCallbacks;
  }) {
    this.characterFactory = deps.characterFactory;
    this.vehicleFactory = deps.vehicleFactory;
    this.environment = deps.environment;
    this.particles = deps.particles;
    this.audio = deps.audio;
    this.callbacks = deps.callbacks ?? {};

    this.racersGroup.name = 'RacersRoot';
    this.setMode('desktop');
  }

  public getMode(): GameMode {
    return this.mode;
  }

  public getPlayerRig(): RacerRig {
    return this.rigs[0];
  }

  public getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  public isHudVisible(): boolean {
    return this.hudVisible;
  }

  public setHudVisible(visible: boolean): void {
    this.hudVisible = visible;
  }

  public cycleCameraMode(): CameraMode {
    const order: CameraMode[] = ['orbit', 'chase', 'hood', 'cinematic'];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    return this.cameraMode;
  }

  public setMode(nextMode: GameMode): void {
    this.mode = nextMode;
    this.matchTimeSec = 0;
    this.matchFinished = false;
    this.hitstopTimer = 0;
    this.cameraShakeIntensity = 0;
    this.latestBanner = null;
    this.desktopRotationTimer = 0;
    this.desktopAutoPilot = nextMode === 'desktop';
    this.cameraMode = nextMode === 'desktop' ? 'orbit' : 'chase';

    this.environment.setMode(nextMode);
    this.environment.resetOrbs();
    this.rebuildRacers();
    this.cameraNeedsSnap = true;
  }

  public setPlayerCharacter(id: CharacterId, clearCustom = false): void {
    this.playerCharacterId = id;
    if (clearCustom) this.customCharacterNode = null;
    if (this.rigs[0]) {
      this.rigs[0].state.characterId = id;
      this.rebuildRigVisual(this.rigs[0]);
    }
  }

  public setPlayerVehicle(id: VehicleId, clearCustom = false): void {
    this.playerVehicleId = id;
    if (clearCustom) this.customVehicleNode = null;
    if (this.rigs[0]) {
      this.rigs[0].state.vehicleId = id;
      this.rebuildRigVisual(this.rigs[0]);
    }
  }

  public setScenePreset(id: ScenePresetId): void {
    this.scenePresetId = id;
    this.callbacks.onScenePresetChange?.(id);
  }

  public setCustomSlotMesh(
    slot: 'character' | 'vehicle',
    node: THREE.Object3D | null,
    transform?: TransformOverride
  ): void {
    if (slot === 'character') {
      this.customCharacterNode = node;
      if (transform) this.customCharacterTransform = { ...transform };
    } else {
      this.customVehicleNode = node;
      if (transform) this.customVehicleTransform = { ...transform };
    }
    if (this.rigs[0]) {
      this.rebuildRigVisual(this.rigs[0]);
    }
  }

  public updateCustomTransform(slot: 'character' | 'vehicle', transform: TransformOverride): void {
    if (slot === 'character') {
      this.customCharacterTransform = { ...transform };
    } else {
      this.customVehicleTransform = { ...transform };
    }
    if (this.rigs[0]) {
      this.applyTransformToRigSlot(this.rigs[0], slot);
    }
  }

  /** Trigger desktop preset rotation with Fade-Out -> Swap -> Fade-In transition */
  public triggerDesktopRotation(): void {
    this.desktopRotationIndex += 1;
    const nextChar = CHARACTERS[this.desktopRotationIndex % CHARACTERS.length].id;
    const nextVeh = VEHICLES[this.desktopRotationIndex % VEHICLES.length].id;
    const nextScene = SCENE_PRESETS[this.desktopRotationIndex % SCENE_PRESETS.length].id;

    this.startFadeTransition(() => {
      this.setPlayerCharacter(nextChar);
      this.setPlayerVehicle(nextVeh);
      this.setScenePreset(nextScene);
    });
  }

  public startFadeTransition(swapAction: () => void): void {
    this.fadePhase = 'fade_out';
    this.fadeProgress = 0;
    this.pendingSwapAction = swapAction;
  }

  public step(rawDt: number, input: InputState): void {
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsedTimeSec += dt;

    if (input.toggleCamera) this.cycleCameraMode();
    if (input.toggleHud) this.hudVisible = !this.hudVisible;

    // Fade-Out -> Swap -> Fade-In transition update
    this.updateFadeTransition(dt);

    // Asphalt Hitstop slow-motion impact freeze
    let simDt = dt;
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      simDt = dt * 0.18;
    }
    if (this.cameraShakeIntensity > 0) {
      this.cameraShakeIntensity = Math.max(0, this.cameraShakeIntensity - dt * 3.2);
    }

    this.environment.update(simDt, this.elapsedTimeSec);

    if (this.mode === 'desktop') {
      this.updateDesktopMode(simDt, input);
    } else if (this.mode === 'racing') {
      this.updateRacingMode(simDt, input);
    } else {
      this.updateTakedownMode(simDt, input);
    }

    // Sync 3D transforms & procedural character/vehicle animations
    for (const rig of this.rigs) {
      const s = rig.state;
      rig.root.position.set(s.x, s.y, s.z);
      rig.root.rotation.y = s.heading + s.spin360Angle;
      rig.vehicleRoot.rotation.z = s.leanAngle;

      this.vehicleFactory.updateAnimation(rig.vehicleRoot, simDt, s.speed, -s.leanAngle * 2);
      this.characterFactory.updateAnimation(
        rig.characterRoot,
        this.elapsedTimeSec,
        s.speed,
        -s.leanAngle * 2
      );

      if (s.shockwaveActive || (s.nitro > 1 && input.nitro && s.isPlayer)) {
        this.particles.emitNitroFlame(s.x, s.y, s.z, s.heading, s.shockwaveActive);
      }
    }

    this.particles.update(simDt);

    // Update Web Audio engine hum
    const player = this.rigs[0]?.state;
    if (player) {
      const stats = getVehicleConfig(player.vehicleId).stats;
      this.audio.updateEngine(Math.abs(player.speed) / stats.maxSpeed, player.shockwaveActive);
    }
  }

  public updateCamera(camera: THREE.PerspectiveCamera, orbitTarget?: THREE.Vector3): void {
    const player = this.rigs[0]?.state;
    if (!player) return;

    const shakeX = (Math.random() - 0.5) * this.cameraShakeIntensity;
    const shakeY = (Math.random() - 0.5) * this.cameraShakeIntensity;

    if (this.cameraMode === 'orbit') {
      const forwardX = Math.sin(player.heading);
      const forwardZ = Math.cos(player.heading);
      const rightX = Math.cos(player.heading);
      const rightZ = -Math.sin(player.heading);

      if (this.cameraNeedsSnap) {
        // Place camera at a heroic 3/4 front-side showcase angle right beside Capybara + Motorcycle
        camera.position.set(
          player.x + forwardX * 4.2 + rightX * 3.8,
          player.y + 2.35,
          player.z + forwardZ * 4.2 + rightZ * 3.8
        );
        if (orbitTarget) {
          orbitTarget.set(player.x, player.y + 1.1, player.z);
        }
        camera.lookAt(player.x, player.y + 1.1, player.z);
        this.lastOrbitPlayerPos.set(player.x, player.y, player.z);
        this.cameraNeedsSnap = false;
        return;
      }

      // Translate camera along with the cruising rider so user can orbit 360° smoothly
      const dx = player.x - this.lastOrbitPlayerPos.x;
      const dz = player.z - this.lastOrbitPlayerPos.z;
      camera.position.x += dx;
      camera.position.z += dz;
      this.lastOrbitPlayerPos.set(player.x, player.y, player.z);

      if (orbitTarget) {
        orbitTarget.set(player.x, player.y + 1.1, player.z);
      }
      return;
    }

    const forwardX = Math.sin(player.heading);
    const forwardZ = Math.cos(player.heading);

    if (this.cameraMode === 'chase') {
      const dist = player.shockwaveActive ? 8.8 : 7.4;
      const height = 3.2;
      const desiredPos = new THREE.Vector3(
        player.x - forwardX * dist + shakeX,
        player.y + height + shakeY,
        player.z - forwardZ * dist
      );
      camera.position.lerp(desiredPos, 0.12);
      camera.lookAt(player.x + forwardX * 6, player.y + 1.1, player.z + forwardZ * 6);
    } else if (this.cameraMode === 'hood') {
      camera.position.set(
        player.x + forwardX * 0.45 + shakeX * 0.3,
        player.y + 1.65 + shakeY * 0.3,
        player.z + forwardZ * 0.45
      );
      camera.lookAt(player.x + forwardX * 25, player.y + 1.3, player.z + forwardZ * 25);
    } else {
      // Cinematic sweeping angle
      const angle = this.elapsedTimeSec * 0.35;
      const desiredPos = new THREE.Vector3(
        player.x + Math.cos(angle) * 7.5 + shakeX,
        player.y + 2.8 + Math.sin(angle * 0.7) * 0.8 + shakeY,
        player.z + Math.sin(angle) * 7.5
      );
      camera.position.lerp(desiredPos, 0.08);
      camera.lookAt(player.x, player.y + 1.0, player.z);
    }
  }

  public getHudSnapshot(rendererBackend: 'WebGPU' | 'WebGL2'): GameHudSnapshot {
    const player = this.rigs[0]?.state;
    const standings = this.computeStandings();
    const playerStanding = standings.find((s) => s.isPlayer);

    const remainingTimeSec =
      this.mode === 'takedown'
        ? Math.max(0, TAKEDOWN_DURATION_SEC - this.matchTimeSec)
        : this.mode === 'racing'
          ? Math.max(0, RACING_TIMEOUT_SEC - this.matchTimeSec)
          : Math.max(0, DESKTOP_ROTATION_INTERVAL_SEC - this.desktopRotationTimer);

    return {
      mode: this.mode,
      rendererBackend,
      characterId: this.playerCharacterId,
      vehicleId: this.playerVehicleId,
      scenePresetId: this.scenePresetId,
      cameraMode: this.cameraMode,
      hudVisible: this.hudVisible,
      desktopAutoPilot: this.desktopAutoPilot,
      desktopCountdownSec: Math.max(0, DESKTOP_ROTATION_INTERVAL_SEC - this.desktopRotationTimer),
      speedKmh: Math.round(Math.abs(player?.speed ?? 0) * 3.6),
      nitro: Math.round(player?.nitro ?? 0),
      shockwaveReady: (player?.nitro ?? 0) >= 99,
      shockwaveActive: Boolean(player?.shockwaveActive),
      spin360Active: (player?.spin360Timer ?? 0) > 0,
      lap: Math.min(RACING_MAX_LAPS, (player?.lap ?? 0) + 1),
      maxLaps: RACING_MAX_LAPS,
      rank: playerStanding?.rank ?? 1,
      totalRacers: this.rigs.length,
      remainingTimeSec,
      elapsedTimeSec: this.matchTimeSec,
      score: player?.takedowns ?? 0,
      combo: player?.comboCount ?? 0,
      matchFinished: this.matchFinished,
      standings,
      latestBanner: this.latestBanner,
      minimapPoints: this.rigs.map((r, i) => ({
        x: r.state.x,
        z: r.state.z,
        isPlayer: r.state.isPlayer,
        color: MINIMAP_COLORS[i % MINIMAP_COLORS.length],
      })),
    };
  }

  private updateFadeTransition(dt: number): void {
    if (this.fadePhase === 'none') return;
    const duration = 0.55;
    this.fadeProgress += dt / duration;

    if (this.fadePhase === 'fade_out') {
      const opacity = Math.min(1, this.fadeProgress);
      this.callbacks.onFadeOverlayChange?.(opacity);
      if (this.fadeProgress >= 1) {
        this.pendingSwapAction?.();
        this.pendingSwapAction = null;
        this.fadePhase = 'fade_in';
        this.fadeProgress = 0;
      }
    } else if (this.fadePhase === 'fade_in') {
      const opacity = Math.max(0, 1 - this.fadeProgress);
      this.callbacks.onFadeOverlayChange?.(opacity);
      if (this.fadeProgress >= 1) {
        this.fadePhase = 'none';
        this.fadeProgress = 0;
        this.callbacks.onFadeOverlayChange?.(0);
      }
    }
  }

  private updateDesktopMode(dt: number, input: InputState): void {
    this.desktopRotationTimer += dt;
    if (this.desktopRotationTimer >= DESKTOP_ROTATION_INTERVAL_SEC) {
      this.desktopRotationTimer = 0;
      this.triggerDesktopRotation();
    }

    const player = this.rigs[0]?.state;
    if (!player) return;

    if (input.anyManualInput) {
      this.desktopAutoPilot = false;
      this.manualIdleTimer = 0;
      this.applyVehiclePhysics(player, dt, input);
    } else {
      if (!this.desktopAutoPilot) {
        this.manualIdleTimer += dt;
        if (this.manualIdleTimer >= 5.0) {
          this.desktopAutoPilot = true;
        }
      }
      if (this.desktopAutoPilot) {
        const aiInput = this.computeTrackAIInput(player, 0.52);
        this.applyVehiclePhysics(player, dt, aiInput);
      } else {
        this.applyVehiclePhysics(player, dt, input);
      }
    }

    this.constrainToTrack(player);
  }

  private updateRacingMode(dt: number, input: InputState): void {
    if (!this.matchFinished) {
      this.matchTimeSec += dt;
      if (this.matchTimeSec >= RACING_TIMEOUT_SEC) {
        this.matchFinished = true;
      }
    }

    for (const rig of this.rigs) {
      const s = rig.state;
      const ctrl =
        s.isPlayer && !this.matchFinished
          ? input
          : this.computeTrackAIInput(s, s.finished ? 0.45 : 0.94);

      this.applyVehiclePhysics(s, dt, ctrl);
      this.constrainToTrack(s);
      this.checkBoostPads(s);
      this.updateTrackCheckpoints(s);
    }

    this.resolveRacerCollisions(false);

    const player = this.rigs[0]?.state;
    if (player && player.finished) {
      this.matchFinished = true;
    }
  }

  private updateTakedownMode(dt: number, input: InputState): void {
    if (!this.matchFinished) {
      this.matchTimeSec += dt;
      if (this.matchTimeSec >= TAKEDOWN_DURATION_SEC) {
        this.matchFinished = true;
      }
    }

    for (const rig of this.rigs) {
      const s = rig.state;
      if (s.respawnTimer > 0) {
        s.respawnTimer = Math.max(0, s.respawnTimer - dt);
        continue;
      }

      if (s.comboTimer > 0) {
        s.comboTimer = Math.max(0, s.comboTimer - dt);
        if (s.comboTimer === 0) s.comboCount = 0;
      }
      if (s.hitInvulnTimer > 0) {
        s.hitInvulnTimer = Math.max(0, s.hitInvulnTimer - dt);
      }

      const ctrl =
        s.isPlayer && !this.matchFinished ? input : this.computeArenaAIInput(s);

      this.applyVehiclePhysics(s, dt, ctrl);
      this.checkArenaOrbs(s);
      this.constrainToArena(s);
    }

    this.resolveRacerCollisions(true);
  }

  private applyVehiclePhysics(s: RacerState, dt: number, input: InputState): void {
    const cfg = getVehicleConfig(s.vehicleId);
    const stats = cfg.stats;

    // Trigger 360° spin takedown
    if (input.spin360 && s.spin360Timer <= 0) {
      s.spin360Timer = 0.65;
      s.spin360Angle = 0;
    }
    if (s.spin360Timer > 0) {
      s.spin360Timer = Math.max(0, s.spin360Timer - dt);
      const progress = 1 - s.spin360Timer / 0.65;
      s.spin360Angle = progress * Math.PI * 2;
    } else {
      s.spin360Angle = 0;
    }

    // Trigger Purple Shockwave when nitro is full
    if (input.nitro && s.nitro >= 99 && !s.shockwaveActive) {
      s.shockwaveActive = true;
      s.shockwaveTimer = 4.2;
      if (s.isPlayer) this.audio.playShockwave();
    }

    let speedMult = 1.0;
    if (s.shockwaveActive) {
      speedMult = stats.nitroMultiplier * 1.18;
      s.shockwaveTimer -= dt;
      s.nitro = Math.max(0, (s.shockwaveTimer / 4.2) * 100);
      if (s.shockwaveTimer <= 0) {
        s.shockwaveActive = false;
        s.nitro = 0;
      }
    } else if (input.nitro && s.nitro > 2) {
      speedMult = stats.nitroMultiplier;
      s.nitro = Math.max(0, s.nitro - dt * 26);
    } else {
      // Passive drift / high-speed nitro charge
      const driftBonus = Math.abs(input.steer) > 0.45 && s.speed > 16 ? 12 : 3.2;
      s.nitro = Math.min(100, s.nitro + dt * driftBonus);
    }

    const effectiveMax = stats.maxSpeed * speedMult;

    if (input.throttle > 0.01) {
      s.speed += stats.acceleration * input.throttle * speedMult * dt;
    } else if (input.brake > 0.01) {
      s.speed -= stats.brakeForce * input.brake * dt;
    } else {
      // Natural rolling drag
      s.speed *= Math.max(0, 1 - dt * 1.15);
    }

    s.speed = Math.max(-effectiveMax * 0.35, Math.min(effectiveMax, s.speed));

    // Steering & authentic vehicle lean angle
    const speedFactor = Math.min(1, Math.abs(s.speed) / 10);
    const reverseSign = s.speed < -0.5 ? -1 : 1;
    s.heading -= input.steer * stats.turnRate * (0.35 + 0.65 * speedFactor) * reverseSign * dt;

    const targetLean = -input.steer * stats.maxLeanAngle * speedFactor;
    s.leanAngle += (targetLean - s.leanAngle) * Math.min(1, dt * 8);

    // Velocity integration with knockback blend
    const desiredVx = Math.sin(s.heading) * s.speed;
    const desiredVz = Math.cos(s.heading) * s.speed;
    const grip = Math.min(1, dt * (6 + stats.driftGrip * 6));
    s.vx += (desiredVx - s.vx) * grip;
    s.vz += (desiredVz - s.vz) * grip;

    s.x += s.vx * dt;
    s.z += s.vz * dt;
  }

  private computeTrackAIInput(s: RacerState, paceRatio: number): InputState {
    const waypoints = this.environment.waypoints;
    const nextIdx = (s.checkpointIndex + 1) % waypoints.length;
    const wp = waypoints[nextIdx];

    const targetX = wp.x + Math.cos(wp.heading) * s.aiTargetOffset;
    const targetZ = wp.z - Math.sin(wp.heading) * s.aiTargetOffset;

    const desiredHeading = Math.atan2(targetX - s.x, targetZ - s.z);
    let diff = desiredHeading - s.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const steer = Math.max(-1, Math.min(1, -diff * 1.8));
    const maxTarget = getVehicleConfig(s.vehicleId).stats.maxSpeed * paceRatio;
    const throttle = s.speed < maxTarget ? 1 : 0.25;
    const nitro = this.mode === 'racing' && s.nitro > 80 && Math.abs(diff) < 0.22;

    return {
      throttle,
      brake: 0,
      steer,
      nitro,
      spin360: false,
      toggleCamera: false,
      toggleHud: false,
      anyManualInput: false,
      activeDevice: 'keyboard',
    };
  }

  private computeArenaAIInput(s: RacerState): InputState {
    // Target nearest opponent or active energy orb
    let targetX = 0;
    let targetZ = 0;
    let bestDist = Infinity;

    if (s.nitro < 50) {
      for (const orb of this.environment.energyOrbs) {
        if (!orb.active) continue;
        const d = Math.hypot(orb.x - s.x, orb.z - s.z);
        if (d < bestDist) {
          bestDist = d;
          targetX = orb.x;
          targetZ = orb.z;
        }
      }
    }

    if (bestDist === Infinity) {
      for (const other of this.rigs) {
        if (other.state.id === s.id || other.state.respawnTimer > 0) continue;
        const d = Math.hypot(other.state.x - s.x, other.state.z - s.z);
        if (d < bestDist) {
          bestDist = d;
          targetX = other.state.x;
          targetZ = other.state.z;
        }
      }
    }

    const desiredHeading = Math.atan2(targetX - s.x, targetZ - s.z);
    let diff = desiredHeading - s.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    return {
      throttle: 0.92,
      brake: 0,
      steer: Math.max(-1, Math.min(1, -diff * 2.1)),
      nitro: s.nitro >= 95 || (bestDist < 18 && s.nitro > 45),
      spin360: bestDist < 5.5 && s.aiAggression > 0.55 && s.spin360Timer <= 0,
      toggleCamera: false,
      toggleHud: false,
      anyManualInput: false,
      activeDevice: 'keyboard',
    };
  }

  private constrainToTrack(s: RacerState): void {
    // Keep vehicle smoothly bounded near coastal circuit centerline
    const angle = Math.atan2(s.z / this.environment.trackRadiusZ, s.x / this.environment.trackRadiusX);
    const t = ((angle / (Math.PI * 2)) % 1 + 1) % 1;
    const center = this.environment.getTrackPoint(t);
    const dx = s.x - center.x;
    const dz = s.z - center.z;
    const dist = Math.hypot(dx, dz);
    const maxOffset = this.environment.trackWidth * 0.48;

    if (dist > maxOffset && dist > 0.001) {
      const scale = maxOffset / dist;
      s.x = center.x + dx * scale;
      s.z = center.z + dz * scale;
      s.speed *= 0.88;
      if (s.isPlayer) this.audio.playCollision(0.4);
    }
  }

  private checkBoostPads(s: RacerState): void {
    for (const pad of this.environment.boostPads) {
      const d = Math.hypot(s.x - pad.x, s.z - pad.z);
      if (d < pad.radius) {
        const stats = getVehicleConfig(s.vehicleId).stats;
        s.speed = Math.min(stats.maxSpeed * 1.45, Math.max(s.speed + 12, stats.maxSpeed * 1.15));
        s.nitro = Math.min(100, s.nitro + 18);
      }
    }
  }

  private updateTrackCheckpoints(s: RacerState): void {
    const waypoints = this.environment.waypoints;
    const nextIdx = (s.checkpointIndex + 1) % waypoints.length;
    const wp = waypoints[nextIdx];
    const dist = Math.hypot(s.x - wp.x, s.z - wp.z);

    if (dist < 15.5) {
      s.checkpointIndex = nextIdx;
      if (nextIdx === 0) {
        s.lap += 1;
        if (s.lap >= RACING_MAX_LAPS && !s.finished) {
          s.finished = true;
          s.finishTime = this.matchTimeSec;
        }
      }
    }

    // Continuous progress score for accurate 1st-6th ranking
    const nextWp = waypoints[(s.checkpointIndex + 1) % waypoints.length];
    const distToNext = Math.hypot(s.x - nextWp.x, s.z - nextWp.z);
    s.totalProgress = s.lap * waypoints.length + s.checkpointIndex + Math.max(0, 1 - distToNext / 60);
  }

  private checkArenaOrbs(s: RacerState): void {
    for (const orb of this.environment.energyOrbs) {
      if (!orb.active) continue;
      if (Math.hypot(s.x - orb.x, s.z - orb.z) < orb.radius + 1.2) {
        orb.active = false;
        orb.respawnTimer = 8.0;
        orb.mesh.visible = false;
        s.nitro = Math.min(100, s.nitro + 38);
      }
    }
  }

  private constrainToArena(s: RacerState): void {
    // 1. Octagonal outer wall check (Wall-Slam trigger)
    const maxR = this.environment.arenaRadius - 2.2;
    const dist = Math.hypot(s.x, s.z);
    if (dist > maxR) {
      const nx = s.x / dist;
      const nz = s.z / dist;
      s.x = nx * maxR;
      s.z = nz * maxR;

      const impactSpeed = Math.abs(s.vx * nx + s.vz * nz);
      s.vx = -s.vx * 0.55;
      s.vz = -s.vz * 0.55;
      s.speed *= 0.6;

      if (impactSpeed > 18) {
        this.particles.emitSparkBurst(s.x, s.y, s.z, 18);
        if (s.isPlayer) this.audio.playCollision(0.9);
      }
    }

    // 2. 4 Bumper Pillars collision
    for (const pillar of this.environment.arenaPillars) {
      const dx = s.x - pillar.x;
      const dz = s.z - pillar.z;
      const d = Math.hypot(dx, dz);
      const minDist = pillar.radius + 1.4;
      if (d < minDist && d > 0.001) {
        const nx = dx / d;
        const nz = dz / d;
        s.x = pillar.x + nx * minDist;
        s.z = pillar.z + nz * minDist;
        s.vx = nx * Math.max(12, Math.abs(s.speed) * 0.7);
        s.vz = nz * Math.max(12, Math.abs(s.speed) * 0.7);
        this.particles.emitSparkBurst(s.x, s.y, s.z, 12);
      }
    }
  }

  private resolveRacerCollisions(enableTakedowns: boolean): void {
    const minSep = 2.4;
    for (let i = 0; i < this.rigs.length; i++) {
      const a = this.rigs[i].state;
      if (a.respawnTimer > 0) continue;

      for (let j = i + 1; j < this.rigs.length; j++) {
        const b = this.rigs[j].state;
        if (b.respawnTimer > 0) continue;

        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= minSep || dist < 0.0001) continue;

        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = (minSep - dist) * 0.52;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;

        const massA = getVehicleConfig(a.vehicleId).stats.mass;
        const massB = getVehicleConfig(b.vehicleId).stats.mass;
        const relSpeed = Math.hypot(a.vx - b.vx, a.vz - b.vz);

        const powerA =
          massA *
          (Math.abs(a.speed) + 8) *
          (a.shockwaveActive ? 2.4 : 1) *
          (a.spin360Timer > 0 ? 2.6 : 1);
        const powerB =
          massB *
          (Math.abs(b.speed) + 8) *
          (b.shockwaveActive ? 2.4 : 1) *
          (b.spin360Timer > 0 ? 2.6 : 1);

        const impulse = Math.max(10, relSpeed * 0.85);
        a.vx -= nx * impulse * (powerB / (powerA + powerB));
        a.vz -= nz * impulse * (powerB / (powerA + powerB));
        b.vx += nx * impulse * (powerA / (powerA + powerB));
        b.vz += nz * impulse * (powerA / (powerA + powerB));

        this.particles.emitSparkBurst((a.x + b.x) * 0.5, 0.7, (a.z + b.z) * 0.5, 20);
        if (a.isPlayer || b.isPlayer) {
          this.audio.playCollision(Math.min(1, relSpeed / 28));
        }

        if (enableTakedowns) {
          this.evaluateTakedownHit(a, b, powerA, powerB, relSpeed);
        }
      }
    }
  }

  private evaluateTakedownHit(
    a: RacerState,
    b: RacerState,
    powerA: number,
    powerB: number,
    relSpeed: number
  ): void {
    const attacker = powerA >= powerB ? a : b;
    const victim = attacker === a ? b : a;
    if (victim.hitInvulnTimer > 0) return;

    const nearWall = Math.hypot(victim.x, victim.z) > this.environment.arenaRadius - 9.5;
    let kind: TakedownBannerEvent['kind'] = 'TAKEDOWN';
    let damage = relSpeed * 1.4;

    if (attacker.shockwaveActive) {
      damage += 85;
      kind = 'SHOCKWAVE';
    } else if (attacker.spin360Timer > 0) {
      damage += 75;
      kind = 'SPIN_360';
    } else if (nearWall && relSpeed > 12) {
      damage += 90;
      kind = 'WALL_SLAM';
    }

    victim.health -= damage;
    victim.hitInvulnTimer = 0.45;

    if (victim.health <= 0) {
      this.registerTakedown(attacker, victim, kind);
    }
  }

  public registerTakedown(
    attacker: RacerState,
    victim: RacerState,
    kind: TakedownBannerEvent['kind']
  ): void {
    attacker.takedowns += 1;
    attacker.comboCount += 1;
    attacker.comboTimer = 8.0;
    attacker.nitro = Math.min(100, attacker.nitro + 35);

    victim.takenDownCount += 1;
    victim.health = 100;
    victim.respawnTimer = 1.6;
    victim.speed = 0;
    victim.vx = 0;
    victim.vz = 0;

    // Respawn victim near center with random offset
    const angle = Math.random() * Math.PI * 2;
    victim.x = Math.cos(angle) * 14;
    victim.z = Math.sin(angle) * 14;

    this.particles.emitTakedownExplosion(victim.x, victim.y, victim.z);

    if (attacker.isPlayer || victim.isPlayer) {
      this.hitstopTimer = 0.22; // Asphalt impact slow-motion hitstop
      this.cameraShakeIntensity = 0.85;
      this.audio.playTakedown();
    }

    this.latestBanner = {
      attackerName: attacker.name,
      victimName: victim.name,
      kind,
      combo: attacker.comboCount,
      timestamp: this.elapsedTimeSec,
    };
  }

  private computeStandings(): GameHudSnapshot['standings'] {
    const sorted = [...this.rigs].sort((ra, rb) => {
      const a = ra.state;
      const b = rb.state;
      if (this.mode === 'takedown') {
        if (b.takedowns !== a.takedowns) return b.takedowns - a.takedowns;
        return a.takenDownCount - b.takenDownCount;
      }
      if (a.finished && b.finished) {
        return (a.finishTime ?? 0) - (b.finishTime ?? 0);
      }
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.totalProgress - a.totalProgress;
    });

    return sorted.map((r, index) => ({
      id: r.state.id,
      name: r.state.name,
      isPlayer: r.state.isPlayer,
      rank: index + 1,
      lap: Math.min(RACING_MAX_LAPS, r.state.lap + 1),
      takedowns: r.state.takedowns,
      finished: r.state.finished,
    }));
  }

  private rebuildRacers(): void {
    this.racersGroup.clear();
    this.rigs.length = 0;

    const count = this.mode === 'desktop' ? 1 : 6;
    for (let i = 0; i < count; i++) {
      const isPlayer = i === 0;
      const charId: CharacterId = isPlayer
        ? this.playerCharacterId
        : CHARACTERS[i % CHARACTERS.length].id;
      const vehId: VehicleId = isPlayer
        ? this.playerVehicleId
        : VEHICLES[i % VEHICLES.length].id;

      let x = 0;
      let z = 0;
      let heading = 0;

      if (this.mode === 'takedown') {
        const angle = (i / count) * Math.PI * 2;
        x = Math.cos(angle) * 28;
        z = Math.sin(angle) * 28;
        heading = Math.atan2(-x, -z);
      } else {
        const t = 1 - i * 0.012;
        const pt = this.environment.getTrackPoint(t);
        const lateral = (i % 2 === 0 ? -1 : 1) * 3.2;
        x = pt.x + Math.cos(pt.heading) * lateral;
        z = pt.z - Math.sin(pt.heading) * lateral;
        heading = pt.heading;
      }

      const state: RacerState = {
        id: isPlayer ? 'player' : `ai_${i}`,
        name: isPlayer ? '玩家 (YOU)' : AI_NAMES[(i - 1) % AI_NAMES.length],
        isPlayer,
        characterId: charId,
        vehicleId: vehId,
        x,
        y: 0,
        z,
        vx: 0,
        vz: 0,
        heading,
        speed: this.mode === 'desktop' ? 18 : 0,
        leanAngle: 0,
        nitro: this.mode === 'takedown' ? 50 : 25,
        shockwaveActive: false,
        shockwaveTimer: 0,
        spin360Timer: 0,
        spin360Angle: 0,
        hitInvulnTimer: 0,
        respawnTimer: 0,
        lap: 0,
        checkpointIndex: 0,
        totalProgress: 0,
        finished: false,
        finishTime: null,
        takedowns: 0,
        takenDownCount: 0,
        comboCount: 0,
        comboTimer: 0,
        health: 100,
        aiTargetOffset: ((i % 3) - 1) * 3.8,
        aiAggression: 0.4 + (i % 4) * 0.18,
      };

      const root = new THREE.Group();
      root.name = `Racer_${state.id}`;
      root.position.set(x, 0, z);
      root.rotation.y = heading;

      const rig: RacerRig = {
        state,
        root,
        vehicleRoot: new THREE.Group(),
        characterRoot: new THREE.Group(),
      };
      this.rebuildRigVisual(rig);
      this.racersGroup.add(root);
      this.rigs.push(rig);
    }
  }

  private rebuildRigVisual(rig: RacerRig): void {
    rig.root.clear();

    const vehBuild = this.vehicleFactory.create(rig.state.vehicleId);
    const charBuild = this.characterFactory.create(rig.state.characterId);

    // If player has an imported custom vehicle or character mesh, mount it cleanly
    if (rig.state.isPlayer && this.customVehicleNode) {
      const customWrap = new THREE.Group();
      customWrap.name = 'CustomVehicleWrapper';
      customWrap.add(this.customVehicleNode.clone(true));
      vehBuild.root.clear();
      vehBuild.root.add(customWrap);
      vehBuild.root.add(vehBuild.seatSocket);
      vehBuild.root.add(vehBuild.handlebarSocket);
    }

    if (rig.state.isPlayer && this.customCharacterNode) {
      charBuild.root.clear();
      charBuild.root.add(this.customCharacterNode.clone(true));
    }

    vehBuild.seatSocket.add(charBuild.root);
    rig.vehicleRoot = vehBuild.root;
    rig.characterRoot = charBuild.root;
    rig.root.add(vehBuild.root);

    if (rig.state.isPlayer) {
      this.applyTransformToRigSlot(rig, 'vehicle');
      this.applyTransformToRigSlot(rig, 'character');
      this.callbacks.onPlayerAssetRebuilt?.(rig.vehicleRoot, rig.characterRoot);
    }
  }

  private applyTransformToRigSlot(rig: RacerRig, slot: 'character' | 'vehicle'): void {
    if (slot === 'character' && this.customCharacterNode) {
      const t = this.customCharacterTransform;
      rig.characterRoot.position.set(t.offsetX, t.offsetY, t.offsetZ);
      rig.characterRoot.scale.setScalar(t.scale);
      rig.characterRoot.rotation.y = THREE.MathUtils.degToRad(t.rotationY);
    } else if (slot === 'vehicle' && this.customVehicleNode) {
      const t = this.customVehicleTransform;
      const customWrap = rig.vehicleRoot.getObjectByName('CustomVehicleWrapper');
      if (customWrap) {
        customWrap.position.set(t.offsetX, t.offsetY, t.offsetZ);
        customWrap.scale.setScalar(t.scale);
        customWrap.rotation.y = THREE.MathUtils.degToRad(t.rotationY);
      }
    }
  }
}
