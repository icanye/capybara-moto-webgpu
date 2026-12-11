import * as THREE from 'three';
import { PbrTextureFactory } from '../assets/PbrTextureFactory';
import { PHOTOREAL_PRESETS, type PhotorealPresetId } from '../assets/photorealTextures';
import { CHARACTERS, MAP_ROUTES, SCENE_PRESETS, VEHICLES } from '../config/catalog';
import { AudioSynth } from '../gameplay/AudioSynth';
import { GameController } from '../gameplay/GameController';
import { InputManager } from '../gameplay/InputManager';
import { AssetIOManager, type ScannedMaterialEntry } from '../io/AssetIOManager';
import {
  ALL_PBR_CHANNELS,
  type CharacterId,
  type GameHudSnapshot,
  type GameMode,
  type MapRouteId,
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
 * Unobtrusive editorial HUD and collapsible bottom Showcase Dock:
 * - Zero backdrop-filter over WebGL (crisp translucent obsidian panels)
 * - 85%+ clear 3D viewport with collapsible character/vehicle picker
 * - Full 3D Asset Studio drawer (GLB/GLTF/OBJ/FBX + 6-channel PBR hot-swap)
 * - Mobile touch joystick & action controls
 */
export class StudioUI {
  private readonly root: HTMLElement;
  private readonly controller: GameController;
  private readonly input: InputManager;
  private readonly io: AssetIOManager;
  private readonly audio: AudioSynth;
  private readonly pbr: PbrTextureFactory;

  private studioOpen = false;
  private pickerExpanded = false;
  private activeImportSlot: 'character' | 'vehicle' = 'character';
  private scannedMaterials: Array<ScannedMaterialEntry & { scope: 'rig' | 'scene' }> = [];
  private selectedMaterialIndex = 0;
  private lastModeStatsHtml = '';
  private lastFpsText = '';
  private persistTransformTimer: number | null = null;

  private readonly transformBySlot: Record<'character' | 'vehicle', TransformOverride> = {
    character: { offsetX: 0, offsetY: 0, offsetZ: 0, scale: 1, rotationY: 0 },
    vehicle: { offsetX: 0, offsetY: 0, offsetZ: 0, scale: 1, rotationY: 0 },
  };

  // Cached DOM references for fast per-frame HUD updates
  private hudWrapper!: HTMLElement;
  private restoreHudBtn!: HTMLButtonElement;
  private backendBadge!: HTMLElement;
  private fpsBadge!: HTMLElement;
  private pauseBtn!: HTMLButtonElement;
  private pausedBannerEl!: HTMLElement;
  private speedValueEl!: HTMLElement;
  private nitroFillEl!: HTMLElement;
  private nitroLabelEl!: HTMLElement;
  private modeStatsEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private studioDrawer!: HTMLElement;
  private pickerDrawer!: HTMLElement;
  private pickerToggleBtn!: HTMLButtonElement;
  private materialSelectEl!: HTMLSelectElement;
  private channelListEl!: HTMLElement;
  private statusToastEl!: HTMLElement;

  constructor(deps: {
    root: HTMLElement;
    controller: GameController;
    input: InputManager;
    io: AssetIOManager;
    audio: AudioSynth;
    pbr?: PbrTextureFactory;
  }) {
    this.root = deps.root;
    this.controller = deps.controller;
    this.input = deps.input;
    this.io = deps.io;
    this.audio = deps.audio;
    this.pbr = deps.pbr ?? new PbrTextureFactory(256);

    this.mount();
    this.syncSlidersFromSlot();
    this.refreshMaterialList();
  }

  public setSlotTransform(slot: 'character' | 'vehicle', transform: TransformOverride): void {
    this.transformBySlot[slot] = { ...transform };
    if (this.activeImportSlot === slot) {
      this.syncSlidersFromSlot();
    }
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

    const seenUuids = new Set<string>();
    const combined: Array<ScannedMaterialEntry & { scope: 'rig' | 'scene' }> = [];

    for (const entry of this.io.scanMaterials(rig.root)) {
      if (entry.materialName.includes('_Shell_') || seenUuids.has(entry.material.uuid)) continue;
      seenUuids.add(entry.material.uuid);
      combined.push({ ...entry, scope: 'rig' });
    }

    const env = this.controller.getEnvironment();
    for (const group of [env.trackGroup, env.arenaGroup]) {
      for (const entry of this.io.scanMaterials(group)) {
        if (seenUuids.has(entry.material.uuid)) continue;
        seenUuids.add(entry.material.uuid);
        combined.push({ ...entry, scope: 'scene' });
      }
    }

    this.scannedMaterials = combined;
    this.materialSelectEl.innerHTML = '';

    this.scannedMaterials.forEach((entry, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      const prefix = entry.scope === 'scene' ? '[场景]' : '[主角/载具]';
      opt.textContent = `${prefix} ${entry.materialName} (${entry.meshName})`;
      this.materialSelectEl.appendChild(opt);
    });

    this.selectedMaterialIndex = 0;
    this.renderChannelRows();
  }

  public update(snapshot: GameHudSnapshot): void {
    this.hudWrapper.style.display = snapshot.hudVisible ? 'block' : 'none';
    this.restoreHudBtn.style.display = snapshot.hudVisible ? 'none' : 'inline-flex';
    this.backendBadge.textContent = snapshot.rendererBackend === 'WebGPU' ? 'WebGPU' : 'WebGL2';
    this.backendBadge.className = `badge ${snapshot.rendererBackend === 'WebGPU' ? 'badge-gpu' : 'badge-gl'}`;

    const fpsVal = snapshot.fps ?? 0;
    const fpsText = fpsVal > 0 ? `${fpsVal} FPS` : '-- FPS';
    if (fpsText !== this.lastFpsText) {
      this.lastFpsText = fpsText;
      this.fpsBadge.textContent = fpsText;
      const tierClass =
        fpsVal >= 45 ? 'badge-fps-good' : fpsVal >= 24 ? 'badge-fps-mid' : fpsVal > 0 ? 'badge-fps-low' : '';
      this.fpsBadge.className = `badge badge-fps${tierClass ? ` ${tierClass}` : ''}`;
    }

    this.pauseBtn.textContent = snapshot.paused ? '▶ 继续 P' : '⏸ 暂停 P';
    this.pauseBtn.classList.toggle('active', snapshot.paused);
    this.pausedBannerEl.classList.toggle('visible', snapshot.paused);

    this.speedValueEl.textContent = String(snapshot.speedKmh);
    this.nitroFillEl.style.width = `${snapshot.nitro}%`;
    this.nitroFillEl.classList.toggle('shockwave', snapshot.shockwaveActive || snapshot.shockwaveReady);
    this.nitroLabelEl.textContent = snapshot.shockwaveActive
      ? 'SHOCKWAVE 紫喷'
      : snapshot.shockwaveReady
        ? '紫喷就绪 [Space]'
        : `氮气 ${snapshot.nitro}%`;

    // Mode-specific telemetry — only update DOM when string changes so click targets stay stable
    let nextStatsHtml = '';
    if (snapshot.mode === 'desktop') {
      const mins = Math.floor(snapshot.desktopCountdownSec / 60);
      const secs = Math.floor(snapshot.desktopCountdownSec % 60)
        .toString()
        .padStart(2, '0');
      nextStatsHtml = `
        <div class="stat-item"><span class="stat-label">巡航</span><strong>${snapshot.desktopAutoPilot ? '自动' : '手动'}</strong></div>
        <div class="stat-item"><span class="stat-label">轮换</span><strong>${mins}:${secs}</strong></div>
        <button class="mini-btn" data-action="rotate-now">换一组</button>
      `;
    } else if (snapshot.mode === 'racing') {
      const mins = Math.floor(snapshot.remainingTimeSec / 60);
      const secs = Math.floor(snapshot.remainingTimeSec % 60)
        .toString()
        .padStart(2, '0');
      nextStatsHtml = `
        <div class="stat-item"><span class="stat-label">名次</span><strong>${snapshot.rank}/${snapshot.totalRacers}</strong></div>
        <div class="stat-item"><span class="stat-label">圈数</span><strong>${snapshot.lap}/${snapshot.maxLaps}</strong></div>
        <div class="stat-item"><span class="stat-label">剩余</span><strong>${mins}:${secs}</strong></div>
        ${snapshot.matchFinished ? '<div class="stat-item highlight">完赛</div>' : ''}
      `;
    } else {
      const mins = Math.floor(snapshot.remainingTimeSec / 60);
      const secs = Math.floor(snapshot.remainingTimeSec % 60)
        .toString()
        .padStart(2, '0');
      nextStatsHtml = `
        <div class="stat-item"><span class="stat-label">排名</span><strong>#${snapshot.rank}</strong></div>
        <div class="stat-item"><span class="stat-label">击毁</span><strong>${snapshot.score}</strong></div>
        <div class="stat-item"><span class="stat-label">连击</span><strong>x${snapshot.combo}</strong></div>
        <div class="stat-item"><span class="stat-label">倒计时</span><strong>${mins}:${secs}</strong></div>
      `;
    }

    if (nextStatsHtml !== this.lastModeStatsHtml) {
      this.modeStatsEl.innerHTML = nextStatsHtml;
      this.lastModeStatsHtml = nextStatsHtml;
    }

    // Takedown banner
    if (snapshot.latestBanner && snapshot.mode === 'takedown') {
      const b = snapshot.latestBanner;
      const labelMap: Record<typeof b.kind, string> = {
        SHOCKWAVE: '紫喷冲击波击毁',
        SPIN_360: '360° 旋风击毁',
        WALL_SLAM: '贴墙碾压击毁',
        TAKEDOWN: 'TAKEDOWN',
      };
      this.bannerEl.textContent = `${labelMap[b.kind]} · ${b.attackerName} → ${b.victimName} (x${b.combo})`;
      this.bannerEl.classList.add('visible');
    } else {
      this.bannerEl.classList.remove('visible');
    }

    // Active button states
    this.root.querySelectorAll<HTMLButtonElement>('button[data-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === snapshot.mode);
    });
    this.root.querySelectorAll<HTMLButtonElement>('button[data-scene]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.scene === snapshot.scenePresetId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('button[data-route]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.route === snapshot.mapRouteId && snapshot.mode !== 'takedown');
    });
    this.root.querySelectorAll<HTMLButtonElement>('button[data-char]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.char === snapshot.characterId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('button[data-veh]').forEach((btn) => {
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

    ctx.fillStyle = 'rgba(10, 14, 24, 0.88)';
    ctx.fillRect(0, 0, w, h);

    if (snapshot.mode === 'takedown') {
      const scale = 0.78;
      ctx.strokeStyle = 'rgba(184, 76, 255, 0.55)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 42, 0, Math.PI * 2);
      ctx.stroke();

      for (const pt of snapshot.minimapPoints) {
        const px = w / 2 + pt.x * scale;
        const py = h / 2 + pt.z * scale;
        ctx.fillStyle = pt.isPlayer ? '#ffbe0b' : pt.color;
        ctx.beginPath();
        ctx.arc(px, py, pt.isPlayer ? 4.2 : 3.0, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    const outline = snapshot.routeOutline;
    if (!outline || outline.length < 3) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of outline) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const pad = 13;
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const mapX = (x: number) => w * 0.5 + (x - cx) * scale;
    const mapY = (z: number) => h * 0.5 + (z - cz) * scale;

    // Road casing
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 4.2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    outline.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(mapX(p.x), mapY(p.z));
      else ctx.lineTo(mapX(p.x), mapY(p.z));
    });
    ctx.closePath();
    ctx.stroke();

    // Inner road centerline
    ctx.strokeStyle = 'rgba(56, 214, 245, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Start marker dot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(mapX(outline[0].x), mapY(outline[0].z), 2.2, 0, Math.PI * 2);
    ctx.fill();

    for (const pt of snapshot.minimapPoints) {
      const px = mapX(pt.x);
      const py = mapY(pt.z);
      ctx.fillStyle = pt.isPlayer ? '#ffbe0b' : pt.color;
      ctx.beginPath();
      ctx.arc(px, py, pt.isPlayer ? 4.4 : 3.0, 0, Math.PI * 2);
      ctx.fill();
      if (pt.isPlayer) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  }

  private mount(): void {
    this.root.innerHTML = `
      <button id="restore-hud-btn" class="floating-restore-btn" style="display:none">显示 HUD (H)</button>
      <div id="hud-wrapper" class="hud-wrapper">
        <header class="top-bar surface-panel">
          <div class="brand">
            <span class="brand-title">水豚骑摩托车 3D</span>
            <span id="backend-badge" class="badge badge-gl">WebGL2</span>
            <span id="fps-badge" class="badge badge-fps" aria-label="实时帧率">-- FPS</span>
          </div>
          <nav class="segmented-group" aria-label="游戏模式">
            <button data-mode="desktop" class="seg-btn active">桌面巡航</button>
            <button data-mode="racing" class="seg-btn">竞速 3圈</button>
            <button data-mode="takedown" class="seg-btn">撞击擂台 5分钟</button>
          </nav>
          <div class="segmented-group" aria-label="场景氛围">
            ${SCENE_PRESETS.map(
              (s) => `<button data-scene="${s.id}" class="seg-btn">${s.name}</button>`
            ).join('')}
          </div>
          <div class="top-actions">
            <button id="btn-pause" class="action-btn" title="暂停 / 继续 (P)">⏸ 暂停 P</button>
            <button id="btn-camera" class="action-btn" title="切换视角 (C)">视角 C</button>
            <button id="btn-mute" class="action-btn" title="静音切换">音效</button>
            <button id="btn-studio" class="action-btn accent">资产工作室</button>
            <button id="btn-hide-hud" class="action-btn" title="隐藏 HUD (H)">隐藏</button>
          </div>
        </header>

        <div id="paused-banner" class="paused-banner">已暂停 · 可拖拽镜头 360° 自由观察 · 按 P 继续</div>
        <div id="takedown-banner" class="takedown-banner"></div>
        <div id="status-toast" class="status-toast"></div>

        <aside id="studio-drawer" class="studio-drawer surface-panel">
          <div class="drawer-header">
            <h3>3D 资产工作室 (I/O · 6通道 PBR)</h3>
            <button id="btn-close-studio" class="action-btn">✕</button>
          </div>

          <section class="drawer-section">
            <div class="section-label">1. 导入模型 (.glb / .gltf / .obj / .fbx)</div>
            <div class="slot-toggle">
              <button data-slot="character" class="seg-btn active">替换角色槽位</button>
              <button data-slot="vehicle" class="seg-btn">替换载具槽位</button>
            </div>
            <label class="dropzone" id="model-dropzone">
              <input id="model-file-input" type="file" accept=".glb,.gltf,.obj,.fbx" hidden />
              <span>拖拽或点击选择本地 3D 模型 (自动归一化 & 存入 IndexedDB)</span>
            </label>
            <div class="slider-grid">
              <label>偏移 X <input id="tr-ox" type="range" min="-2" max="2" step="0.02" value="0" /><span id="val-ox" class="slider-val">0.00m</span></label>
              <label>偏移 Y <input id="tr-oy" type="range" min="-2" max="2" step="0.02" value="0" /><span id="val-oy" class="slider-val">0.00m</span></label>
              <label>偏移 Z <input id="tr-oz" type="range" min="-2" max="2" step="0.02" value="0" /><span id="val-oz" class="slider-val">0.00m</span></label>
              <label>缩放 <input id="tr-scale" type="range" min="0.2" max="4" step="0.05" value="1" /><span id="val-scale" class="slider-val">1.00x</span></label>
              <label>Y旋转 <input id="tr-rot" type="range" min="-180" max="180" step="5" value="0" /><span id="val-rot" class="slider-val">0°</span></label>
            </div>
            <div class="transform-quick-row">
              <button id="btn-rot-90" class="mini-btn" type="button">Y轴 +90°</button>
              <button id="btn-rot-180" class="mini-btn" type="button">掉头 180°</button>
              <button id="btn-reset-tr" class="mini-btn" type="button">重置变换</button>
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
            <div class="section-label">3. 写实 PBR 贴图库 & 6 通道热替换</div>
            <select id="material-select" class="mat-select" aria-label="选择目标材质"></select>
            <div class="preset-label">一键套用写实 PBR 材质包 (含法线 / 粗糙度 / AO)</div>
            <div class="preset-grid" aria-label="写实 PBR 贴图预设">
              ${PHOTOREAL_PRESETS.map(
                (p) => `<button data-pbr-preset="${p.id}" class="mini-btn preset-btn">${p.label}</button>`
              ).join('')}
            </div>
            <button id="btn-auto-derive-pbr" class="mini-btn derive-btn">由当前 Albedo 自动派生 Normal / Roughness / AO</button>
            <div id="channel-list" class="channel-list"></div>
          </section>
        </aside>

        <footer class="bottom-hud">
          <div class="dock-column">
            <div id="picker-drawer" class="picker-drawer surface-panel">
              <div class="picker-row">
                <span class="picker-label">主角</span>
                <div class="chip-row">
                  ${CHARACTERS.map(
                    (c) =>
                      `<button data-char="${c.id}" class="chip-btn">${c.name} <small>${c.sizeMultiplier.toFixed(2)}x</small></button>`
                  ).join('')}
                </div>
              </div>
              <div class="picker-row">
                <span class="picker-label">载具</span>
                <div class="chip-row">
                  ${VEHICLES.map(
                    (v) => `<button data-veh="${v.id}" class="chip-btn">${v.name}</button>`
                  ).join('')}
                </div>
              </div>
            </div>

            <div class="telemetry-bar surface-panel">
              <div class="speed-box">
                <span id="speed-value">0</span>
                <small>KM/H</small>
              </div>
              <div class="divider-v"></div>
              <div class="nitro-wrap">
                <div id="nitro-label" class="nitro-label">氮气 0%</div>
                <div class="nitro-track"><div id="nitro-fill" class="nitro-fill"></div></div>
              </div>
              <div class="divider-v"></div>
              <div id="mode-stats" class="mode-stats"></div>
              <div class="divider-v"></div>
              <button id="btn-toggle-picker" class="action-btn picker-toggle">▴ 角色与载具</button>
            </div>
          </div>

          <div class="minimap-cluster">
            <div class="route-switcher surface-panel" aria-label="环岛路线切换">
              <span class="route-title">环岛路线</span>
              ${MAP_ROUTES.map(
                (r) =>
                  `<button data-route="${r.id}" class="route-btn" title="${r.description}">${r.name}</button>`
              ).join('')}
            </div>
            <canvas id="minimap-canvas" class="minimap surface-panel" width="108" height="108"></canvas>
          </div>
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
    this.fpsBadge = this.root.querySelector('#fps-badge')!;
    this.pauseBtn = this.root.querySelector('#btn-pause')!;
    this.pausedBannerEl = this.root.querySelector('#paused-banner')!;
    this.speedValueEl = this.root.querySelector('#speed-value')!;
    this.nitroFillEl = this.root.querySelector('#nitro-fill')!;
    this.nitroLabelEl = this.root.querySelector('#nitro-label')!;
    this.modeStatsEl = this.root.querySelector('#mode-stats')!;
    this.bannerEl = this.root.querySelector('#takedown-banner')!;
    this.minimapCanvas = this.root.querySelector('#minimap-canvas')!;
    this.studioDrawer = this.root.querySelector('#studio-drawer')!;
    this.pickerDrawer = this.root.querySelector('#picker-drawer')!;
    this.pickerToggleBtn = this.root.querySelector('#btn-toggle-picker')!;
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

      const modeBtn = target.closest<HTMLButtonElement>('button[data-mode]');
      if (modeBtn?.dataset.mode) {
        this.controller.setMode(modeBtn.dataset.mode as GameMode);
        this.refreshMaterialList();
        return;
      }

      const sceneBtn = target.closest<HTMLButtonElement>('button[data-scene]');
      if (sceneBtn?.dataset.scene) {
        this.controller.setScenePreset(sceneBtn.dataset.scene as ScenePresetId);
        return;
      }

      const routeBtn = target.closest<HTMLButtonElement>('button[data-route]');
      if (routeBtn?.dataset.route) {
        const routeId = routeBtn.dataset.route as MapRouteId;
        this.controller.setMapRoute(routeId);
        const routeCfg = MAP_ROUTES.find((r) => r.id === routeId);
        this.showToast(`已切换路线: ${routeCfg?.name ?? routeId}`);
        return;
      }

      const charBtn = target.closest<HTMLButtonElement>('button[data-char]');
      if (charBtn?.dataset.char) {
        this.controller.setPlayerCharacter(charBtn.dataset.char as CharacterId, true);
        this.refreshMaterialList();
        return;
      }

      const vehBtn = target.closest<HTMLButtonElement>('button[data-veh]');
      if (vehBtn?.dataset.veh) {
        this.controller.setPlayerVehicle(vehBtn.dataset.veh as VehicleId, true);
        this.refreshMaterialList();
        return;
      }

      const slotBtn = target.closest<HTMLButtonElement>('button[data-slot]');
      if (slotBtn?.dataset.slot) {
        this.activeImportSlot = slotBtn.dataset.slot as 'character' | 'vehicle';
        this.root.querySelectorAll('button[data-slot]').forEach((b) =>
          b.classList.toggle('active', b === slotBtn)
        );
        this.syncSlidersFromSlot();
        return;
      }

      const pbrPresetBtn = target.closest<HTMLButtonElement>('button[data-pbr-preset]');
      if (pbrPresetBtn?.dataset.pbrPreset) {
        const entry = this.scannedMaterials[this.selectedMaterialIndex];
        if (!entry) return;
        const presetId = pbrPresetBtn.dataset.pbrPreset as PhotorealPresetId;
        const meta = PHOTOREAL_PRESETS.find((p) => p.id === presetId);
        void this.pbr
          .applyPhotorealPresetToMaterial(entry.material, presetId)
          .then((ok) => {
            if (ok) {
              this.showToast(`已将「${meta?.label ?? presetId}」应用至 ${entry.materialName}`);
            } else {
              this.showToast('写实贴图应用失败');
            }
          })
          .catch((err: Error) => {
            this.showToast(`贴图加载失败: ${err.message}`);
          });
        return;
      }

      if (target.closest('[data-action="rotate-now"]')) {
        this.controller.triggerDesktopRotation();
      }
    });

    this.pauseBtn.addEventListener('click', () => {
      const paused = this.controller.togglePause();
      this.showToast(paused ? '已暂停 — 可自由旋转镜头观察' : '已继续巡航');
    });

    this.pickerToggleBtn.addEventListener('click', () => {
      this.pickerExpanded = !this.pickerExpanded;
      this.pickerDrawer.classList.toggle('open', this.pickerExpanded);
      this.pickerToggleBtn.classList.toggle('active', this.pickerExpanded);
      this.pickerToggleBtn.textContent = this.pickerExpanded ? '▾ 收起选配' : '▴ 角色与载具';
    });

    this.root.querySelector('#btn-camera')?.addEventListener('click', () => {
      const mode = this.controller.cycleCameraMode();
      const labels: Record<string, string> = {
        orbit: '自由环绕',
        chase: '动态追尾',
        hood: '第一人称',
        cinematic: '电影运镜',
      };
      this.showToast(`视角: ${labels[mode] ?? mode}`);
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
        const neutralTransform: TransformOverride = {
          offsetX: 0,
          offsetY: 0,
          offsetZ: 0,
          scale: 1,
          rotationY: 0,
        };
        this.transformBySlot[this.activeImportSlot] = neutralTransform;
        this.syncSlidersFromSlot();

        const normalized = await this.io.importModelFile(
          file,
          this.activeImportSlot,
          this.activeImportSlot === 'character'
            ? this.controller.getPlayerRig().state.characterId
            : this.controller.getPlayerRig().state.vehicleId,
          neutralTransform
        );
        this.controller.setCustomSlotMesh(this.activeImportSlot, normalized, neutralTransform);
        this.refreshMaterialList();
        this.showToast(
          this.activeImportSlot === 'vehicle'
            ? `已导入 ${file.name} (已自动校准比例与贴地高度)`
            : `已导入 ${file.name} 至角色槽位`
        );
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

    const applyAndPersistTransform = (tr: TransformOverride) => {
      this.transformBySlot[this.activeImportSlot] = tr;
      this.syncSlidersFromSlot();
      this.controller.updateCustomTransform(this.activeImportSlot, tr);
      if (this.persistTransformTimer !== null) {
        window.clearTimeout(this.persistTransformTimer);
      }
      const slotSnapshot = this.activeImportSlot;
      const trSnapshot = { ...tr };
      this.persistTransformTimer = window.setTimeout(() => {
        void this.io.updateCustomAssetTransform(slotSnapshot, trSnapshot).catch(() => undefined);
      }, 220);
    };

    // Transform sliders
    const updateSliders = () => {
      const tr: TransformOverride = {
        offsetX: Number((this.root.querySelector('#tr-ox') as HTMLInputElement).value),
        offsetY: Number((this.root.querySelector('#tr-oy') as HTMLInputElement).value),
        offsetZ: Number((this.root.querySelector('#tr-oz') as HTMLInputElement).value),
        scale: Number((this.root.querySelector('#tr-scale') as HTMLInputElement).value),
        rotationY: Number((this.root.querySelector('#tr-rot') as HTMLInputElement).value),
      };
      applyAndPersistTransform(tr);
    };
    ['#tr-ox', '#tr-oy', '#tr-oz', '#tr-scale', '#tr-rot'].forEach((sel) => {
      this.root.querySelector(sel)?.addEventListener('input', updateSliders);
    });

    const rotateYawBy = (deltaDeg: number) => {
      const cur = this.transformBySlot[this.activeImportSlot];
      let next = cur.rotationY + deltaDeg;
      while (next > 180) next -= 360;
      while (next < -180) next += 360;
      applyAndPersistTransform({ ...cur, rotationY: next });
    };

    this.root.querySelector('#btn-rot-90')?.addEventListener('click', () => rotateYawBy(90));
    this.root.querySelector('#btn-rot-180')?.addEventListener('click', () => rotateYawBy(180));
    this.root.querySelector('#btn-reset-tr')?.addEventListener('click', () => {
      applyAndPersistTransform({ offsetX: 0, offsetY: 0, offsetZ: 0, scale: 1, rotationY: 0 });
    });

    this.root.querySelector('#btn-clear-custom')?.addEventListener('click', async () => {
      await this.io.db.deleteCustomAsset(this.activeImportSlot).catch(() => undefined);
      this.transformBySlot[this.activeImportSlot] = {
        offsetX: 0,
        offsetY: 0,
        offsetZ: 0,
        scale: 1,
        rotationY: 0,
      };
      this.syncSlidersFromSlot();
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
        scenePresetId: this.controller.getHudSnapshot('WebGL2').scenePresetId,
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

    this.root.querySelector('#btn-auto-derive-pbr')?.addEventListener('click', () => {
      const entry = this.scannedMaterials[this.selectedMaterialIndex];
      if (!entry) return;
      const albedoMap = entry.material.map;
      const source = this.extractTextureImageSource(albedoMap);
      if (!source) {
        this.showToast('当前材质无 Albedo 贴图可供派生');
        return;
      }
      const derived = this.pbr.deriveTexturesFromImage(source, {
        normalStrength: 1.7,
        roughnessMin: 0.45,
        roughnessMax: 0.92,
        aoStrength: 0.55,
      });
      const repeat = albedoMap?.repeat.clone() ?? new THREE.Vector2(1, 1);
      for (const tex of [derived.normal, derived.roughness, derived.ao]) {
        tex.repeat.copy(repeat);
        tex.needsUpdate = true;
      }
      PbrTextureFactory.applyChannelTexture(entry.material, 'normal', derived.normal);
      PbrTextureFactory.applyChannelTexture(entry.material, 'roughness', derived.roughness);
      PbrTextureFactory.applyChannelTexture(entry.material, 'ao', derived.ao);
      this.showToast(`已由 Albedo 派生 ${entry.materialName} 法线/粗糙度/AO`);
    });

    this.bindTouchControls();
  }

  private extractTextureImageSource(
    tex: THREE.Texture | null
  ): HTMLImageElement | HTMLCanvasElement | null {
    if (!tex?.image) return null;
    const img = tex.image as
      | HTMLImageElement
      | HTMLCanvasElement
      | { data?: Uint8Array | Uint8ClampedArray; width?: number; height?: number };
    if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
      return img.complete && img.naturalWidth > 0 ? img : null;
    }
    if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
      return img.width > 0 && img.height > 0 ? img : null;
    }
    if ('data' in img && img.data && img.width && img.height && typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const clamped = new Uint8ClampedArray(img.data.length);
      clamped.set(img.data);
      ctx.putImageData(new ImageData(clamped, img.width, img.height), 0, 0);
      return canvas;
    }
    return null;
  }

  private syncSlidersFromSlot(): void {
    const tr = this.transformBySlot[this.activeImportSlot];
    (this.root.querySelector('#tr-ox') as HTMLInputElement).value = String(tr.offsetX);
    (this.root.querySelector('#tr-oy') as HTMLInputElement).value = String(tr.offsetY);
    (this.root.querySelector('#tr-oz') as HTMLInputElement).value = String(tr.offsetZ);
    (this.root.querySelector('#tr-scale') as HTMLInputElement).value = String(tr.scale);
    (this.root.querySelector('#tr-rot') as HTMLInputElement).value = String(tr.rotationY);

    const setVal = (sel: string, text: string) => {
      const el = this.root.querySelector(sel);
      if (el) el.textContent = text;
    };
    setVal('#val-ox', `${tr.offsetX.toFixed(2)}m`);
    setVal('#val-oy', `${tr.offsetY.toFixed(2)}m`);
    setVal('#val-oz', `${tr.offsetZ.toFixed(2)}m`);
    setVal('#val-scale', `${tr.scale.toFixed(2)}x`);
    setVal('#val-rot', `${Math.round(tr.rotationY)}°`);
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
      const normY = -dy / maxR;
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
