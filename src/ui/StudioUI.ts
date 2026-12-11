import * as THREE from 'three';
import { CHARACTERS, SCENE_PRESETS, VEHICLES } from '../config/catalog';
import { AudioSynth } from '../gameplay/AudioSynth';
import { GameController } from '../gameplay/GameController';
import { InputManager } from '../gameplay/InputManager';
import { AssetIOManager, type ScannedMaterialEntry } from '../io/AssetIOManager';
import {
  ALL_PBR_CHANNELS,
  type CharacterId,
  type GameHudSnapshot,
  type GameMode,
  type PbrChannel,
  type ScenePresetId,
  type TransformOverride,
  type VehicleId,
} from '../types';

const CHANNEL_LABELS: Record<PbrChannel, string> = {
  albedo: 'Albedo / BaseColor',
  normal: 'Normal (切线空间)',
  roughness: 'Roughness (粗糙度)',
  metalness: 'Metalness (金属度)',
  ao: 'AO (环境光遮蔽)',
  emissive: 'Emissive (自发光)',
};

/**
 * Renders the top navigation bar, character/vehicle hot-switcher, racing/takedown HUD,
 * collapsible 3D Asset Studio drawer, and mobile touch virtual joystick & action buttons.
 */
export class StudioUI {
  private readonly root: HTMLElement;
  private readonly controller: GameController;
  private readonly input: InputManager;
  private readonly io: AssetIOManager;
  private readonly audio: AudioSynth;

  private studioOpen = false;
  private activeImportSlot: 'character' | 'vehicle' = 'character';
  private scannedMaterials: ScannedMaterialEntry[] = [];
  private selectedMaterialIndex = 0;

  private readonly transformBySlot: Record<'character' | 'vehicle', TransformOverride> = {
    character: { offsetX: 0, offsetY: 0, offsetZ: 0, scale: 1, rotationY: 0 },
    vehicle: { offsetX: 0, offsetY: 0, offsetZ: 0, scale: 1, rotationY: 0 },
  };

  // Cached DOM references for fast per-frame HUD updates
  private hudWrapper!: HTMLElement;
  private restoreHudBtn!: HTMLButtonElement;
  private backendBadge!: HTMLElement;
  private speedValueEl!: HTMLElement;
  private nitroFillEl!: HTMLElement;
  private nitroLabelEl!: HTMLElement;
  private modeStatsEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private studioDrawer!: HTMLElement;
  private materialSelectEl!: HTMLSelectElement;
  private channelListEl!: HTMLElement;
  private statusToastEl!: HTMLElement;

  constructor(deps: {
    root: HTMLElement;
    controller: GameController;
    input: InputManager;
    io: AssetIOManager;
    audio: AudioSynth;
  }) {
    this.root = deps.root;
    this.controller = deps.controller;
    this.input = deps.input;
    this.io = deps.io;
    this.audio = deps.audio;

    this.mount();
    this.refreshMaterialList();
  }

  public showToast(message: string): void {
    this.statusToastEl.textContent = message;
    this.statusToastEl.classList.add('visible');
    window.setTimeout(() => {
      this.statusToastEl.classList.remove('visible');
    }, 2600);
  }

  public refreshMaterialList(): void {
    const rig = this.controller.getPlayerRig();
    if (!rig) return;
    this.scannedMaterials = this.io.scanMaterials(rig.root);
    this.materialSelectEl.innerHTML = '';

    this.scannedMaterials.forEach((entry, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${entry.materialName} (${entry.meshName})`;
      this.materialSelectEl.appendChild(opt);
    });

    this.selectedMaterialIndex = 0;
    this.renderChannelRows();
  }

  public update(snapshot: GameHudSnapshot): void {
    this.hudWrapper.style.display = snapshot.hudVisible ? 'block' : 'none';
    this.restoreHudBtn.style.display = snapshot.hudVisible ? 'none' : 'inline-flex';
    this.backendBadge.textContent = snapshot.rendererBackend;
    this.backendBadge.className = `badge ${snapshot.rendererBackend === 'WebGPU' ? 'badge-gpu' : 'badge-gl'}`;

    this.speedValueEl.textContent = String(snapshot.speedKmh);
    this.nitroFillEl.style.width = `${snapshot.nitro}%`;
    this.nitroFillEl.classList.toggle('shockwave', snapshot.shockwaveActive || snapshot.shockwaveReady);
    this.nitroLabelEl.textContent = snapshot.shockwaveActive
      ? 'SHOCKWAVE 紫喷!'
      : snapshot.shockwaveReady
        ? '紫喷就绪 [Space]'
        : `氮气 ${snapshot.nitro}%`;

    // Mode-specific telemetry
    if (snapshot.mode === 'desktop') {
      const mins = Math.floor(snapshot.desktopCountdownSec / 60);
      const secs = Math.floor(snapshot.desktopCountdownSec % 60)
        .toString()
        .padStart(2, '0');
      this.modeStatsEl.innerHTML = `
        <div class="stat-pill">模式: <strong>桌面巡航 (${snapshot.desktopAutoPilot ? '自动巡航' : '手动接管'})</strong></div>
        <div class="stat-pill">下次轮换: <strong>${mins}:${secs}</strong></div>
        <button class="mini-btn" data-action="rotate-now">立即切换组合</button>
      `;
    } else if (snapshot.mode === 'racing') {
      const mins = Math.floor(snapshot.remainingTimeSec / 60);
      const secs = Math.floor(snapshot.remainingTimeSec % 60)
        .toString()
        .padStart(2, '0');
      this.modeStatsEl.innerHTML = `
        <div class="stat-pill">名次: <strong>${snapshot.rank} / ${snapshot.totalRacers}</strong></div>
        <div class="stat-pill">圈数: <strong>Lap ${snapshot.lap}/${snapshot.maxLaps}</strong></div>
        <div class="stat-pill">剩余时间: <strong>${mins}:${secs}</strong></div>
        ${snapshot.matchFinished ? '<div class="stat-pill highlight">比赛结束!</div>' : ''}
      `;
    } else {
      const mins = Math.floor(snapshot.remainingTimeSec / 60);
      const secs = Math.floor(snapshot.remainingTimeSec % 60)
        .toString()
        .padStart(2, '0');
      this.modeStatsEl.innerHTML = `
        <div class="stat-pill">排名: <strong>#${snapshot.rank}</strong></div>
        <div class="stat-pill">击毁积分: <strong>${snapshot.score}</strong></div>
        <div class="stat-pill">连击: <strong>x${snapshot.combo}</strong></div>
        <div class="stat-pill">倒计时: <strong>${mins}:${secs}</strong></div>
      `;
    }

    // Takedown banner
    if (snapshot.latestBanner && snapshot.mode === 'takedown') {
      const b = snapshot.latestBanner;
      const labelMap: Record<typeof b.kind, string> = {
        SHOCKWAVE: '紫喷冲击波击毁!',
        SPIN_360: '360° 旋风击毁!',
        WALL_SLAM: '贴墙碾压击毁!',
        TAKEDOWN: 'TAKEDOWN!',
      };
      this.bannerEl.textContent = `${labelMap[b.kind]} ${b.attackerName} 击毁 ${b.victimName} (x${b.combo})`;
      this.bannerEl.classList.add('visible');
    } else {
      this.bannerEl.classList.remove('visible');
    }

    // Active button states
    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === snapshot.mode);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-scene]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.scene === snapshot.scenePresetId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-char]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.char === snapshot.characterId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-veh]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.veh === snapshot.vehicleId);
    });

    this.drawMinimap(snapshot);
  }

  private drawMinimap(snapshot: GameHudSnapshot): void {
    const ctx = this.minimapCanvas.getContext('2d');
    if (!ctx) return;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(10, 14, 24, 0.72)';
    ctx.fillRect(0, 0, w, h);

    const scale = snapshot.mode === 'takedown' ? 0.88 : 0.42;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (snapshot.mode === 'takedown') {
      ctx.arc(w / 2, h / 2, 50, 0, Math.PI * 2);
    } else {
      ctx.ellipse(w / 2, h / 2, 48, 33, 0, 0, Math.PI * 2);
    }
    ctx.stroke();

    for (const pt of snapshot.minimapPoints) {
      const px = w / 2 + pt.x * scale;
      const py = h / 2 + pt.z * scale;
      ctx.fillStyle = pt.isPlayer ? '#ffbe0b' : pt.color;
      ctx.beginPath();
      ctx.arc(px, py, pt.isPlayer ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private mount(): void {
    this.root.innerHTML = `
      <button id="restore-hud-btn" class="floating-restore-btn" style="display:none">显示 HUD (H)</button>
      <div id="hud-wrapper" class="hud-wrapper">
        <header class="top-bar glass">
          <div class="brand">
            <span class="brand-title">水豚骑摩托车 3D</span>
            <span id="backend-badge" class="badge">WebGPU</span>
          </div>
          <nav class="mode-tabs">
            <button data-mode="desktop" class="tab-btn active">桌面巡航</button>
            <button data-mode="racing" class="tab-btn">竞速 3圈</button>
            <button data-mode="takedown" class="tab-btn">撞击擂台 5分钟</button>
          </nav>
          <div class="scene-tabs">
            ${SCENE_PRESETS.map(
              (s) => `<button data-scene="${s.id}" class="pill-btn">${s.name}</button>`
            ).join('')}
          </div>
          <div class="top-actions">
            <button id="btn-camera" class="icon-btn" title="切换视角 (C)">视角 C</button>
            <button id="btn-mute" class="icon-btn" title="静音切换">音效</button>
            <button id="btn-studio" class="icon-btn accent">资产工作室</button>
            <button id="btn-hide-hud" class="icon-btn" title="隐藏 HUD (H)">隐藏</button>
          </div>
        </header>

        <div id="takedown-banner" class="takedown-banner"></div>
        <div id="status-toast" class="status-toast"></div>

        <aside class="quick-panel glass">
          <div class="panel-title">主角 (保留真实体型差)</div>
          <div class="chip-grid">
            ${CHARACTERS.map(
              (c) =>
                `<button data-char="${c.id}" class="chip-btn">${c.name} <small>${c.sizeMultiplier.toFixed(2)}x</small></button>`
            ).join('')}
          </div>
          <div class="panel-title" style="margin-top:10px">交通工具</div>
          <div class="chip-grid">
            ${VEHICLES.map(
              (v) => `<button data-veh="${v.id}" class="chip-btn">${v.name}</button>`
            ).join('')}
          </div>
        </aside>

        <aside id="studio-drawer" class="studio-drawer glass">
          <div class="drawer-header">
            <h3>3D 资产工作室 (I/O + 6通道PBR)</h3>
            <button id="btn-close-studio" class="icon-btn">✕</button>
          </div>

          <section class="drawer-section">
            <div class="section-label">1. 导入模型 (.glb / .gltf / .obj / .fbx)</div>
            <div class="slot-toggle">
              <button data-slot="character" class="pill-btn active">替换角色槽位</button>
              <button data-slot="vehicle" class="pill-btn">替换载具槽位</button>
            </div>
            <label class="dropzone" id="model-dropzone">
              <input id="model-file-input" type="file" accept=".glb,.gltf,.obj,.fbx" hidden />
              <span>拖拽或点击选择本地 3D 模型 (自动归一化 & 存入 IndexedDB)</span>
            </label>
            <div class="slider-grid">
              <label>偏移 X <input id="tr-ox" type="range" min="-2" max="2" step="0.05" value="0" /></label>
              <label>偏移 Y <input id="tr-oy" type="range" min="-2" max="2" step="0.05" value="0" /></label>
              <label>偏移 Z <input id="tr-oz" type="range" min="-2" max="2" step="0.05" value="0" /></label>
              <label>缩放 <input id="tr-scale" type="range" min="0.2" max="3" step="0.05" value="1" /></label>
              <label>Y旋转 <input id="tr-rot" type="range" min="-180" max="180" step="5" value="0" /></label>
            </div>
            <button id="btn-clear-custom" class="mini-btn danger">恢复当前槽位内置模型</button>
          </section>

          <section class="drawer-section">
            <div class="section-label">2. 导出模型与清单</div>
            <div class="export-row">
              <button id="btn-exp-glb" class="mini-btn">导出 .GLB</button>
              <button id="btn-exp-gltf" class="mini-btn">导出 .GLTF</button>
              <button id="btn-exp-obj" class="mini-btn">导出 .OBJ</button>
              <button id="btn-exp-manifest" class="mini-btn">manifest.json</button>
            </div>
          </section>

          <section class="drawer-section">
            <div class="section-label">3. 6 通道 PBR 贴图热替换与导出</div>
            <select id="material-select" class="mat-select"></select>
            <div id="channel-list" class="channel-list"></div>
          </section>
        </aside>

        <footer class="bottom-hud">
          <div class="telemetry-card glass">
            <div class="speed-box">
              <span id="speed-value">0</span>
              <small>KM/H</small>
            </div>
            <div class="nitro-wrap">
              <div id="nitro-label" class="nitro-label">氮气 0%</div>
              <div class="nitro-track"><div id="nitro-fill" class="nitro-fill"></div></div>
            </div>
            <div id="mode-stats" class="mode-stats"></div>
          </div>
          <canvas id="minimap-canvas" class="minimap glass" width="128" height="128"></canvas>
        </footer>

        <div class="touch-controls">
          <div id="touch-joystick" class="touch-joystick">
            <div id="touch-knob" class="touch-knob"></div>
          </div>
          <div class="touch-actions">
            <button id="touch-nitro" class="touch-btn nitro">NITRO</button>
            <button id="touch-spin" class="touch-btn spin">360°</button>
          </div>
        </div>
      </div>
    `;

    this.hudWrapper = this.root.querySelector('#hud-wrapper')!;
    this.restoreHudBtn = this.root.querySelector('#restore-hud-btn')!;
    this.backendBadge = this.root.querySelector('#backend-badge')!;
    this.speedValueEl = this.root.querySelector('#speed-value')!;
    this.nitroFillEl = this.root.querySelector('#nitro-fill')!;
    this.nitroLabelEl = this.root.querySelector('#nitro-label')!;
    this.modeStatsEl = this.root.querySelector('#mode-stats')!;
    this.bannerEl = this.root.querySelector('#takedown-banner')!;
    this.minimapCanvas = this.root.querySelector('#minimap-canvas')!;
    this.studioDrawer = this.root.querySelector('#studio-drawer')!;
    this.materialSelectEl = this.root.querySelector('#material-select')!;
    this.channelListEl = this.root.querySelector('#channel-list')!;
    this.statusToastEl = this.root.querySelector('#status-toast')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.root.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      this.audio.unlock();

      const modeBtn = target.closest<HTMLButtonElement>('[data-mode]');
      if (modeBtn?.dataset.mode) {
        this.controller.setMode(modeBtn.dataset.mode as GameMode);
        this.refreshMaterialList();
        return;
      }

      const sceneBtn = target.closest<HTMLButtonElement>('[data-scene]');
      if (sceneBtn?.dataset.scene) {
        this.controller.setScenePreset(sceneBtn.dataset.scene as ScenePresetId);
        return;
      }

      const charBtn = target.closest<HTMLButtonElement>('[data-char]');
      if (charBtn?.dataset.char) {
        this.controller.setPlayerCharacter(charBtn.dataset.char as CharacterId, true);
        this.refreshMaterialList();
        return;
      }

      const vehBtn = target.closest<HTMLButtonElement>('[data-veh]');
      if (vehBtn?.dataset.veh) {
        this.controller.setPlayerVehicle(vehBtn.dataset.veh as VehicleId, true);
        this.refreshMaterialList();
        return;
      }

      const slotBtn = target.closest<HTMLButtonElement>('[data-slot]');
      if (slotBtn?.dataset.slot) {
        this.activeImportSlot = slotBtn.dataset.slot as 'character' | 'vehicle';
        this.root.querySelectorAll('[data-slot]').forEach((b) =>
          b.classList.toggle('active', b === slotBtn)
        );
        this.syncSlidersFromSlot();
        return;
      }

      if (target.closest('[data-action="rotate-now"]')) {
        this.controller.triggerDesktopRotation();
      }
    });

    this.root.querySelector('#btn-camera')?.addEventListener('click', () => {
      const mode = this.controller.cycleCameraMode();
      this.showToast(`视角已切换为: ${mode}`);
    });

    this.root.querySelector('#btn-mute')?.addEventListener('click', (e) => {
      const next = !this.audio.isMuted();
      this.audio.setMuted(next);
      (e.currentTarget as HTMLButtonElement).textContent = next ? '已静音' : '音效';
    });

    this.root.querySelector('#btn-studio')?.addEventListener('click', () => {
      this.studioOpen = !this.studioOpen;
      this.studioDrawer.classList.toggle('open', this.studioOpen);
      if (this.studioOpen) this.refreshMaterialList();
    });

    this.root.querySelector('#btn-close-studio')?.addEventListener('click', () => {
      this.studioOpen = false;
      this.studioDrawer.classList.remove('open');
    });

    this.root.querySelector('#btn-hide-hud')?.addEventListener('click', () => {
      this.controller.setHudVisible(false);
    });

    this.restoreHudBtn.addEventListener('click', () => {
      this.controller.setHudVisible(true);
    });

    // Model file upload & drag-drop
    const fileInput = this.root.querySelector<HTMLInputElement>('#model-file-input')!;
    const dropzone = this.root.querySelector<HTMLElement>('#model-dropzone')!;
    const handleModelFile = async (file: File) => {
      try {
        const transform = this.transformBySlot[this.activeImportSlot];
        const normalized = await this.io.importModelFile(
          file,
          this.activeImportSlot,
          this.activeImportSlot === 'character'
            ? this.controller.getPlayerRig().state.characterId
            : this.controller.getPlayerRig().state.vehicleId,
          transform
        );
        this.controller.setCustomSlotMesh(this.activeImportSlot, normalized, transform);
        this.refreshMaterialList();
        this.showToast(`已导入 ${file.name} 至${this.activeImportSlot === 'character' ? '角色' : '载具'}槽位`);
      } catch (err) {
        this.showToast(`导入失败: ${(err as Error).message}`);
      }
    };

    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (file) void handleModelFile(file);
      fileInput.value = '';
    });

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file) void handleModelFile(file);
    });

    // Transform sliders
    const updateSliders = () => {
      const tr: TransformOverride = {
        offsetX: Number((this.root.querySelector('#tr-ox') as HTMLInputElement).value),
        offsetY: Number((this.root.querySelector('#tr-oy') as HTMLInputElement).value),
        offsetZ: Number((this.root.querySelector('#tr-oz') as HTMLInputElement).value),
        scale: Number((this.root.querySelector('#tr-scale') as HTMLInputElement).value),
        rotationY: Number((this.root.querySelector('#tr-rot') as HTMLInputElement).value),
      };
      this.transformBySlot[this.activeImportSlot] = tr;
      this.controller.updateCustomTransform(this.activeImportSlot, tr);
    };
    ['#tr-ox', '#tr-oy', '#tr-oz', '#tr-scale', '#tr-rot'].forEach((sel) => {
      this.root.querySelector(sel)?.addEventListener('input', updateSliders);
    });

    this.root.querySelector('#btn-clear-custom')?.addEventListener('click', async () => {
      await this.io.db.deleteCustomAsset(this.activeImportSlot).catch(() => undefined);
      this.controller.setCustomSlotMesh(this.activeImportSlot, null);
      this.refreshMaterialList();
      this.showToast('已恢复默认内置模型');
    });

    // Export actions
    this.root.querySelector('#btn-exp-glb')?.addEventListener('click', async () => {
      const buf = await this.io.exportGLB(this.controller.getPlayerRig().root);
      AssetIOManager.triggerBrowserDownload(new Blob([buf], { type: 'model/gltf-binary' }), 'capybara-moto.glb');
      this.showToast('已导出 capybara-moto.glb');
    });

    this.root.querySelector('#btn-exp-gltf')?.addEventListener('click', async () => {
      const json = await this.io.exportGLTF(this.controller.getPlayerRig().root);
      AssetIOManager.triggerBrowserDownload(new Blob([json], { type: 'model/gltf+json' }), 'capybara-moto.gltf');
      this.showToast('已导出 capybara-moto.gltf');
    });

    this.root.querySelector('#btn-exp-obj')?.addEventListener('click', () => {
      const objText = this.io.exportOBJ(this.controller.getPlayerRig().root);
      AssetIOManager.triggerBrowserDownload(new Blob([objText], { type: 'text/plain' }), 'capybara-moto.obj');
      this.showToast('已导出 capybara-moto.obj');
    });

    this.root.querySelector('#btn-exp-manifest')?.addEventListener('click', () => {
      const rig = this.controller.getPlayerRig();
      const manifest = this.io.buildManifest({
        root: rig.root,
        characterId: rig.state.characterId,
        vehicleId: rig.state.vehicleId,
        scenePresetId: this.controller.getHudSnapshot('WebGPU').scenePresetId,
      });
      AssetIOManager.triggerBrowserDownload(
        new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }),
        'manifest.json'
      );
      this.showToast('已导出 manifest.json');
    });

    this.materialSelectEl.addEventListener('change', () => {
      this.selectedMaterialIndex = Number(this.materialSelectEl.value) || 0;
      this.renderChannelRows();
    });

    this.bindTouchControls();
  }

  private syncSlidersFromSlot(): void {
    const tr = this.transformBySlot[this.activeImportSlot];
    (this.root.querySelector('#tr-ox') as HTMLInputElement).value = String(tr.offsetX);
    (this.root.querySelector('#tr-oy') as HTMLInputElement).value = String(tr.offsetY);
    (this.root.querySelector('#tr-oz') as HTMLInputElement).value = String(tr.offsetZ);
    (this.root.querySelector('#tr-scale') as HTMLInputElement).value = String(tr.scale);
    (this.root.querySelector('#tr-rot') as HTMLInputElement).value = String(tr.rotationY);
  }

  private renderChannelRows(): void {
    this.channelListEl.innerHTML = '';
    const entry = this.scannedMaterials[this.selectedMaterialIndex];
    if (!entry) return;

    for (const channel of ALL_PBR_CHANNELS) {
      const row = document.createElement('div');
      row.className = 'channel-row';
      row.innerHTML = `
        <span class="ch-name">${CHANNEL_LABELS[channel]}</span>
        <div class="ch-btns">
          <label class="mini-btn">
            替换
            <input type="file" accept="image/*" hidden />
          </label>
          <button class="mini-btn" data-exp-ch="${channel}">PNG</button>
          <button class="mini-btn" data-rst-ch="${channel}">重置</button>
        </div>
      `;

      const fileInput = row.querySelector<HTMLInputElement>('input[type="file"]')!;
      fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result);
          const img = new Image();
          img.onload = () => {
            const tex = new THREE.Texture(img);
            tex.needsUpdate = true;
            void this.io.hotSwapPbrChannel(entry.material, channel, tex, dataUrl);
            this.showToast(`已热替换 ${entry.materialName} · ${channel}`);
          };
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
        fileInput.value = '';
      });

      row.querySelector('[data-exp-ch]')?.addEventListener('click', async () => {
        const blob = await this.io.exportTextureChannelPng(entry.material, channel);
        if (blob) {
          AssetIOManager.triggerBrowserDownload(blob, `${entry.materialName}_${channel}.png`);
          this.showToast(`已导出 ${channel}.png`);
        } else {
          this.showToast(`当前通道 ${channel} 无贴图数据`);
        }
      });

      row.querySelector('[data-rst-ch]')?.addEventListener('click', async () => {
        await this.io.restoreDefaultChannel(entry.material, channel);
        this.showToast(`已恢复 ${channel} 默认贴图`);
      });

      this.channelListEl.appendChild(row);
    }
  }

  private bindTouchControls(): void {
    const joy = this.root.querySelector<HTMLElement>('#touch-joystick');
    const knob = this.root.querySelector<HTMLElement>('#touch-knob');
    const nitroBtn = this.root.querySelector<HTMLButtonElement>('#touch-nitro');
    const spinBtn = this.root.querySelector<HTMLButtonElement>('#touch-spin');
    if (!joy || !knob) return;

    let activeTouchId: number | null = null;
    const maxR = 42;

    const updateStick = (clientX: number, clientY: number) => {
      const rect = joy.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = Math.max(-maxR, Math.min(maxR, clientX - cx));
      const dy = Math.max(-maxR, Math.min(maxR, clientY - cy));
      knob.style.transform = `translate(${dx}px, ${dy}px)`;

      const normX = dx / maxR;
      const normY = -dy / maxR; // up is positive throttle
      this.input.setTouchInput({
        steer: normX,
        throttle: Math.max(0, normY),
        brake: Math.max(0, -normY),
      });
    };

    const resetStick = () => {
      activeTouchId = null;
      knob.style.transform = 'translate(0px, 0px)';
      this.input.setTouchInput({ steer: 0, throttle: 0, brake: 0 });
    };

    joy.addEventListener('pointerdown', (e) => {
      activeTouchId = e.pointerId;
      joy.setPointerCapture(e.pointerId);
      updateStick(e.clientX, e.clientY);
    });
    joy.addEventListener('pointermove', (e) => {
      if (activeTouchId === e.pointerId) updateStick(e.clientX, e.clientY);
    });
    joy.addEventListener('pointerup', resetStick);
    joy.addEventListener('pointercancel', resetStick);

    nitroBtn?.addEventListener('pointerdown', () => this.input.setTouchInput({ nitro: true }));
    nitroBtn?.addEventListener('pointerup', () => this.input.setTouchInput({ nitro: false }));
    nitroBtn?.addEventListener('pointercancel', () => this.input.setTouchInput({ nitro: false }));

    spinBtn?.addEventListener('pointerdown', () => this.input.triggerAction('spin360'));
  }
}
