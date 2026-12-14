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
