# WebGPU 3D「水豚骑摩托车」(capybara-moto-webgpu)

基于 **Three.js (`three/webgpu` / `WebGPURenderer`) + Vite + TypeScript** 构建的写实 PBR 3D 交互展示、6 人竞速/Asphalt 风格撞击游戏与多格式 3D 资产工作室。

## 核心特性

- **WebGPU 渲染管线与平滑回退**：优先启用 `WebGPURenderer`，在不支持 WebGPU 的浏览器上自动回退至 `WebGL2 + PMREM` 物理光照。
- **零依赖 6 通道写实 PBR**：内置 `PbrTextureFactory`，实时过程化合成 `Albedo`、`Sobel Normal`、`Roughness`、`Metalness`、`AO`、`Emissive` 贴图。
- **5 名角色（保留真实体型差）× 6 款差异化载具**：水豚 (`1.00x`)、鹈鹕 (`1.24x`)、考拉 (`0.80x`)、穿袈裟的黑熊 (`1.88x`)、抽象 Q 版潮玩玩偶 (`1.12x`) 与摩托车、跑车、滑板车、溜溜车、自行车、独轮车自由热切换。
- **三大模式**：
  - **桌面巡航（默认）**：无限海岸巡航，每 180 秒自动轮换角色/载具/场景预设并附带黑场渐出渐入转场；任意时刻按键接管，静止 5 秒后恢复巡航。
  - **6 人 3 圈竞速**：1 玩家 + 5 AI、12 检查点校验、6 加速带、氮气冲刺与实时排名/小地图。
  - **Asphalt 撞击擂台（5 分钟）**：八角形霓虹擂台、4 缓冲柱、8 周期刷新紫喷能量球，支持紫喷 Shockwave、360° 旋风撞击、贴墙碾压（Wall-Slam）、Hitstop 慢动作打击感与连击横幅。
- **3D 资产工作室**：支持 `.glb` / `.gltf` / `.obj` / `.fbx` 导入（自动归一化并持久化至 IndexedDB），支持 `.glb` / `.gltf` / `.obj` + 6 通道 `.png` + `manifest.json` 导出与 6 通道 PBR 独立热替换。
- **全端输入**：桌面键鼠 + Gamepad API 手柄（含死区滤波）+ 移动端虚拟摇杆与触控按钮。

## 快速开始

```bash
npm install
npm run dev
```

## 构建与测试

```bash
npm run typecheck   # TypeScript 严格类型检查
npm test            # 运行 Vitest 全量单元与集成测试
npm run build       # 构建生产包 (输出至 dist/)
```

## 一键推送至 GitHub 并启用 GitHub Pages

```bash
# macOS / Linux
bash scripts/create-and-push.sh capybara-moto-webgpu public

# Windows PowerShell
.\scripts\create-and-push.ps1 -RepoName capybara-moto-webgpu -Visibility public
```
