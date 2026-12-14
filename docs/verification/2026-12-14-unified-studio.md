# Studio 2.0 第一阶段验收

以 [v1.9.14](https://github.com/DivXPro/theatre/tree/be27df6dbc1b18f1060d5b91e68ab8d16c1d4c5b) 的 Camera Studio 为交互和视觉基准。目标是让同一份视口、面板、时间轴和场景会话在 Studio 内运行。开发分支沿用原版本号，禁止将本次验证包作为 1.9.14 发布。

## 界面基线

在全新浏览器上下文中打开 camera-host-demo，等待 Thingy 和工具栏出现。记录默认视口，点击“添加相机”，保持鼠标悬停在该按钮上再记录一次。使用 Chromium、SwiftShader、简体中文、1440 × 900、DPR 1、禁用截图动画。旧版测试使用本地 Draco 文件响应解码请求。新版分别验证了 Google Draco 和示例的本地解码器，常规运行无需外部解码服务。

| 状态 | 原图 | 源码示例不同像素 | 打包示例不同像素 |
| --- | --- | ---: | ---: |
| 默认工作区 | [查看](samples/2026-12-14-studio-scene.png) | 0 | 0 |
| 添加相机 | [查看](samples/2026-12-14-studio-camera.png) | 0 | 0 |

同环境三组 PNG 的 SHA-256 分别一致。跨平台验证时应单独检查字体光栅化和 GPU 差异。两张截图不覆盖所有编辑状态。

## 迁移检查

- 迁移前后保留全部 154 个场景测试文件。生成的 CSS 以及 1,227 个内置资产与原版逐文件一致。
- Studio 管理 R3F 属性词典。R3F 通过 Core 获取当前编辑器的翻译接口。Studio 的根入口保留动画工程原有的注册行为，三维入口在宿主提交配置后启动。旧 API 名称在三维入口暂时指向同一实现。
- 场景、翻译、R3F 和 Bridge 共 166 套测试、1,435 项通过。使用了 Jest 的 forceExit，测试结束后的所有异步句柄尚未逐一排查。
- 全仓类型检查、Studio 构建、API Extractor、Web 和桌面渲染器构建通过。另将 pnpm pack 生成的 Studio 解包到测试宿主的 node_modules，搭配同提交的 Core、React 适配器、Dataverse 和 R3F 构建产物，禁用源码别名后用 Vite 构建并以静态服务验证。发布包包含拾取 Worker、演示模型、内置目录和许可声明。
- 仍需独立验证 1.9.8 工程往返、桌面主进程、完整视频导出、宿主升级及素材再分发许可。后续阶段再调整根入口注册语义和 Core 的内部接口。此阶段未引入新工程格式或 Rust 内核。

## 复验命令

在按仓库指引安装依赖并生成 Prisma 客户端后执行。

```sh
pnpm typecheck
pnpm cli build
pnpm --filter @dreamerbird/studio exec node devEnv/buildStyles.cjs --check
pnpm --filter camera-host-demo typecheck
pnpm --filter camera-host-demo build
pnpm exec jest --runInBand --forceExit packages/studio/src/scene/ packages/studio/src/i18n/ packages/r3f/src/ packages/camera-studio-bridge/src/
pnpm --filter camera-host-demo dev
```

有关导入路径、存储与素材部署，请阅读[宿主集成指南](../guides/camera-studio-embedding.md)。

## 第二阶段验收

本阶段更新了第一阶段的启动方式和公开接口。请按[2.0 迁移说明](../../MIGRATION.md)接入。编辑器由调用方显式启动，场景、桌面和纯动画入口共用 Studio 实例。三维工作区接收 Studio 创建的面板根节点，无需查找 DOM 或维护另一个根节点。

- **安装包**　将 `pnpm pack` 生成的 Studio 安装包解压到独立宿主的 `node_modules`，配合同一版本的 Core、R3F、React 适配器和 Dataverse。关闭源码别名后运行 Vite 生产构建。以 TypeScript 的 bundler 模式核对公开入口和旧名称缺失，确认包内有 1,227 个资产文件且不含测试 JS。
- **视觉**　使用 Chromium、SwiftShader、1440 × 900、简体中文复拍以上两张基准图。两个状态的 PNG 与第一阶段基准文件逐字节相同。生成样式通过 `buildStyles.cjs --check`。
- **场景和历史**　同名项目重开后，选中项、撤销及重做不会恢复上一个场景。外部快照替换后，保留其他项目可用的撤销记录。覆盖并发启动、保存时重挂、订阅失败重试和旧会话迟到的清理。数字轨道和关键帧 ID 在回放中保持字符串键。
- **动画入口**　使用浏览器脚本包并发调用两次 `startStudio`，确认编辑器实例相同、页面只有一个 Studio 根节点且未挂载三维画布。属性从 0 改成 9 后可以撤销回 0。
- **浏览器交互**　选跑 8 个 Chromium 端到端场景，覆盖镜头参数、相机视图切换、锁定相机与分组撤销、Agent 修改共享视口、时间轴动作条、路径保存与重开、Agent 视频下载及工具栏图片和视频下载。全部通过。首次测试期间的热更新中断了相机锁定操作，停止并行构建后复验通过。工具栏导出在 SwiftShader 上约耗时 2 分 12 秒，临时将下载等待上限从 90 秒改为 320 秒，未修改仓库用例、视频规格和产品行为。
- **桌面**　Web 与桌面渲染器均构建通过。在 Chromium 中注入模拟 IPC 适配器，验证打开、添加相机、保存、关闭、重新打开、切换主题和退出。未在 Electron 主进程中验收原生窗口、文件对话框及系统权限。
- **自动化**　Studio、Core、Saaz、R3F 和 HTTP Bridge 的 227 套 Jest 测试共 1,671 项通过。运行使用了 `--forceExit`，不据此判定所有进程句柄均会自行退出。

复验第二阶段的核心命令如下。

```sh
pnpm typecheck
pnpm --filter @dreamerbird/saaz build
pnpm --filter @dreamerbird/core build
pnpm --filter @dreamerbird/studio build:api
pnpm --filter @dreamerbird/browser-bundles build
pnpm --filter camera-host-demo typecheck
pnpm --filter camera-host-demo build
pnpm exec jest --runInBand --forceExit packages/studio/src/ packages/core/src/ packages/saaz/src/ packages/r3f/src/ packages/camera-studio-bridge/src/
```
