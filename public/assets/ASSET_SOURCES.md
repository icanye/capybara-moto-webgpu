# CC0 写实外部高模与 HDRI 资产寻源指南

本项目默认内置零外部依赖的程序化多部件 3D 模型与 6 通道写实 PBR 贴图生成器，开箱即可运行。若需替换为高精度外部扫描资产或摄影级 HDRI 环境贴图，可参考以下开源/CC0 资产库并通过右侧 **3D 资产工作室** 一键热替换（自动归一化并持久化至 IndexedDB）。

## 1. 推荐 CC0 / 开源 PBR 贴图与 HDRI 源

| 资产类型 | 推荐平台 | 许可协议 | 推荐检索关键词 |
| :--- | :--- | :--- | :--- |
| **HDRI 物理天空** | Poly Haven (`polyhaven.com/hdris`) | CC0 | `coastal road`, `golden sunset bay`, `neon harbor night` |
| **写实 PBR 材质** | ambientCG (`ambientcg.com`) | CC0 | `CarbonFiber`, `BrushedMetal`, `FabricDenim`, `Asphalt`, `Fur` |
| **金属与车漆纹理** | Poly Haven (`polyhaven.com/textures`) | CC0 | `car paint`, `rubber tire`, `woven brocade` |

## 2. 推荐 3D 角色与载具模型源

| 槽位 | 推荐平台 | 建议格式 | 挂载与归一化说明 |
| :--- | :--- | :--- | :--- |
| **水豚 / 鹈鹕 / 考拉 / 黑熊** | Sketchfab (CC0 / CC-BY Filter)、Quaternius、Kenney | `.glb` / `.gltf` | 导入至「角色槽位」，自动居中对齐至 `Socket_Seat`，可通过 X/Y/Z 与缩放滑块微调 |
| **潮玩玩偶角色** | Blender Studio / OpenGameArt | `.glb` / `.fbx` | 建议导出为标准 PBR Metallic-Roughness 材质 |
| **超跑摩托 / GT 跑车 / 自行车** | Poly Pizza、Sketchfab (CC0) | `.glb` / `.obj` | 导入至「载具槽位」，车头朝向 `+Z` 或在工作室面板中调整 Y 轴旋转 `180°` |

## 3. 热替换工作流

1. 打开右侧 **3D 资产工作室** 面板。
2. 选择目标替换槽位（当前「角色」或「载具」），拖入 `.glb` / `.gltf` / `.obj` / `.fbx` 文件。
3. 使用 **位置偏移 / 整体缩放 / Y 轴旋转** 滑块精调骑姿贴合度，设置会自动保存至浏览器 IndexedDB。
4. 在 **6 通道 PBR 贴图** 列表中可针对任意子网格独立上传 `Albedo`、`Normal`、`Roughness`、`Metalness`、`AO`、`Emissive` 贴图，或一键导出为 `.png` 与 `manifest.json`。
