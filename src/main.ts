import './style.css';
import { CharacterFactory } from './assets/CharacterFactory';
import { PbrTextureFactory } from './assets/PbrTextureFactory';
import { VehicleFactory } from './assets/VehicleFactory';
import { DEFAULT_SCENE_PRESET_ID } from './config/catalog';
import { EnvironmentBuilder } from './engine/EnvironmentBuilder';
import { FpsTracker } from './engine/fpsTracker';
import { ParticleSystem } from './engine/ParticleSystem';
import { RendererEngine } from './engine/RendererEngine';
import { AudioSynth } from './gameplay/AudioSynth';
import { GameController } from './gameplay/GameController';
import { InputManager } from './gameplay/InputManager';
import { AssetIOManager } from './io/AssetIOManager';
import type { VehicleId } from './types';
import { StudioUI } from './ui/StudioUI';

async function bootstrap(): Promise<void> {
  const canvasContainer = document.getElementById('canvas-container');
  const fadeOverlay = document.getElementById('fade-overlay');
  const uiRoot = document.getElementById('ui-root');

  if (!canvasContainer || !uiRoot) {
    throw new Error('Missing #canvas-container or #ui-root in index.html');
  }

  const rendererEngine = new RendererEngine();
  let activeBackend = await rendererEngine.init(canvasContainer);

  const pbrFactory = new PbrTextureFactory(256);
  pbrFactory.setMaxAnisotropy(rendererEngine.getMaxAnisotropy());

  const characterFactory = new CharacterFactory(pbrFactory);
  const vehicleFactory = new VehicleFactory(pbrFactory);
  const environment = new EnvironmentBuilder(pbrFactory, rendererEngine.tslContext);
  const particles = new ParticleSystem(600);
  const audio = new AudioSynth();
  const input = new InputManager();
  const io = new AssetIOManager();

  rendererEngine.setBackendFallbackHandler((nextBackend) => {
    activeBackend = nextBackend;
    environment.downgradeToWebGL2();
  });

  environment.attachToScene(rendererEngine.scene);
  environment.applyScenePreset(DEFAULT_SCENE_PRESET_ID);
  rendererEngine.scene.add(particles.points);

  let ui: StudioUI | null = null;

  const controller = new GameController({
    characterFactory,
    vehicleFactory,
    environment,
    particles,
    audio,
    callbacks: {
      onScenePresetChange: (preset) => {
        rendererEngine.applyScenePreset(preset);
        environment.applyScenePreset(preset);
        document.body.dataset.scene = preset;
      },
      onFadeOverlayChange: (opacity) => {
        if (fadeOverlay) fadeOverlay.style.opacity = String(opacity);
      },
      onPlayerAssetRebuilt: () => {
        ui?.refreshMaterialList();
      },
    },
  });

  rendererEngine.scene.add(controller.racersGroup);
  input.bind();

  ui = new StudioUI({
    root: uiRoot,
    controller,
    input,
    io,
    audio,
    pbr: pbrFactory,
  });

  document.body.dataset.state = 'playing';
  document.body.dataset.scene = DEFAULT_SCENE_PRESET_ID;
  document.body.dataset.mode = controller.getMode();
  document.body.dataset.appRoute = controller.getMapRouteId();
  document.body.dataset.paused = 'false';
  document.body.dataset.character = controller.getPlayerRig().state.characterId;
  document.body.dataset.vehicle = controller.getPlayerRig().state.vehicleId;
  document.body.dataset.posture = String(controller.getPlayerRig().characterRoot.userData.activePosture ?? '');

  // Restore any persisted custom models from IndexedDB
  try {
    const savedAssets = await io.db.listCustomAssets();
    for (const saved of savedAssets) {
      const normalized = await io.parseModelBuffer(
        saved.data,
        saved.fileName,
        saved.slot,
        saved.slot === 'vehicle' ? (saved.targetId as VehicleId) : undefined
      );
      controller.setCustomSlotMesh(saved.slot, normalized, saved.transform);
      ui.setSlotTransform(saved.slot, saved.transform);
    }
  } catch {
    // Clean first run or IndexedDB disabled in private mode
  }

  const fpsTracker = new FpsTracker(500);
  let lastTime = performance.now();
  let elapsedSec = 0;

  const frameLoop = (now: number) => {
    const dt = Math.min(Math.max((now - lastTime) / 1000, 0.001), 0.05);
    lastTime = now;

    const inputState = input.poll();
    controller.step(dt, inputState);

    if (!controller.isPaused()) {
      elapsedSec += dt;
      rendererEngine.update(elapsedSec);
    }

    const playerState = controller.getPlayerRig()?.state;
    if (playerState) {
      rendererEngine.updateFocusPosition(playerState.x, playerState.z);
    }

    if (rendererEngine.controls) {
      rendererEngine.controls.enabled = controller.getCameraMode() === 'orbit';
      controller.updateCamera(rendererEngine.camera, rendererEngine.controls.target, dt);
      if (rendererEngine.controls.enabled) {
        rendererEngine.controls.update();
      }
    } else {
      controller.updateCamera(rendererEngine.camera, undefined, dt);
    }

    rendererEngine.render();

    const fps = fpsTracker.sample(now);
    const snapshot = controller.getHudSnapshot(activeBackend, fps);
    if (document.body.dataset.fps !== String(fps)) {
      document.body.dataset.fps = String(fps);
    }
    if (document.body.dataset.mode !== snapshot.mode) {
      document.body.dataset.mode = snapshot.mode;
    }
    if (document.body.dataset.scene !== snapshot.scenePresetId) {
      document.body.dataset.scene = snapshot.scenePresetId;
    }
    if (document.body.dataset.appRoute !== snapshot.mapRouteId) {
      document.body.dataset.appRoute = snapshot.mapRouteId;
    }
    if (document.body.dataset.paused !== String(snapshot.paused)) {
      document.body.dataset.paused = String(snapshot.paused);
    }
    if (playerState && typeof playerState.routeT === 'number') {
      document.body.dataset.routeT = playerState.routeT.toFixed(4);
    }
    if (document.body.dataset.character !== snapshot.characterId) {
      document.body.dataset.character = snapshot.characterId;
    }
    if (document.body.dataset.vehicle !== snapshot.vehicleId) {
      document.body.dataset.vehicle = snapshot.vehicleId;
    }
    const activePosture = String(controller.getPlayerRig()?.characterRoot.userData.activePosture ?? '');
    if (document.body.dataset.posture !== activePosture) {
      document.body.dataset.posture = activePosture;
    }
    ui?.update(snapshot);

    rendererEngine.scheduleNextFrame(frameLoop);
  };

  rendererEngine.scheduleNextFrame(frameLoop);
}

void bootstrap();
