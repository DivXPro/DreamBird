# Studio 建模安装包验收

本次在 `2.0` 开发分支验证本地安装包，沿用仓库中的 `1.9.14`。npm 已有此版本，线上同版本包和本次本地构建内容不同。未修改版本、创建标签或发布包。

## 复验环境和命令

使用 Node 24.22.3、pnpm 10.34.7、TypeScript 5.6.3、Vite 4.3.9 和 Chromium 156.0.8078.79。先按仓库要求安装依赖、生成 Prisma 客户端并构建工作区。检查脚本要求 Dataverse、Core、React 适配器、R3F 和 Studio 均已构建。默认使用 Playwright 的 Chromium，也可像本次一样指定本机可执行文件。

```sh
pnpm run build:ts
pnpm --filter @dreamerbird/studio build
CHROMIUM_PATH=/usr/bin/chromium node scripts/check-modeling-package.mjs
node scripts/stable-release.mjs --dry-run --tag v1.9.14
```

[检查脚本](../../scripts/check-modeling-package.mjs) 用 `pnpm pack` 生成上述五个包，在临时目录用 `file:` 依赖和覆盖规则安装它们，禁用生命周期脚本。其他依赖优先使用 pnpm 缓存，缺失时需要访问 npm。[测试宿主](../../scripts/modeling-consumer.ts) 使用公开的 `mountStudio`，关闭演示模型。类型检查使用严格模式和 bundler 模块解析，跳过第三方声明内部检查。Vite 生产构建不配置源码别名。浏览器只允许访问本机预览服务。

## 版本、产物与许可

- [发布清单](../../scripts/publishablePackages.mjs) 包含 9 个公开包，版本均为 `1.9.14`。按[发布指南](../guides/releasing.md)执行只读演练，9 个包均列入 `skipping`，`publishing` 为空。正式发布前仍需确定统一新版本，在干净工作区重新演练。
- `packages/modeling` 是私有 Cargo 工作区。两个 crate 均为 `0.1.0` 并设置 `publish = false`。内核通过 Studio 的 Worker 加载，没有独立 npm 包。安装包的 WASM 和提交的内核逐字节一致，SHA-256 为 `2e8bc4512d997ef3fb445566dcdd2ec42cb0987ddf0eca1775907520947e0684`。实例返回 ABI 10，与 Worker 协议一致。
- 安装包保留 Studio 的 AGPL-3.0-only、原场景编辑器的 Apache-2.0、姿势工具许可和[第三方声明](../../packages/studio/NOTICE.scene.md)。已将包内两份内核依赖许可与 Cargo 下载的源码逐字节比对，分别为 `golf_boolmesh 0.3.0` 的 MPL-2.0 和 `glam 0.32.1` 的 MIT。声明保留 MPL 依赖源码地址。此项检查不覆盖所有内置素材的再分发授权，正式发布仍需确认。
- 首次消费构建暴露了建模检查器对未发布的 `propEditors/propertyKeyframes` 的直接引用。将两个关键帧函数改经 Studio 共享运行时导出，复用同一份编辑器状态，无需新增公开子路径。

## 消费端结果

独立宿主类型检查和生产构建通过。安装后确认 Studio 声明的导出目标存在，建模目录包含 Worker、类型和 WASM，未夹带建模测试文件。Vite 生成 `modeling.worker-*.js` 和 `kernel-2e8bc451.wasm`。构建提示第三方依赖的 Node 模块已外置、部分 `use client` 指令被忽略，内置素材目录 URL 需要运行时解析。完整素材目录及 Draco 部署仍按[宿主集成指南](../guides/camera-studio-embedding.md)配置。

| 浏览器场景 | 观察结果 |
| --- | --- |
| 兼容原宿主调用 | 不传 `modeling`，正常启动，返回 `MODELING_DISABLED`，无 WASM 请求 |
| 开启建模 | 从安装包加载 Worker 和内核，创建 4 × 3 × 0.25 米实体，检查到 6 个面、12 条边、12 个三角形，成功保存第 0 帧静态模型 |
| 关闭建模并重开已存场景 | 仍读到相同实体，输入哈希为 `97b1eedc69c6f26b`。编辑返回 `CAPABILITY_UNAVAILABLE`，高度仍为 3 米 |
| 使内核请求返回 HTTP 503 | 检查实体返回 `INVALID_STATE`，已提交快照仍含 `solid-v1`，可通过原资产 ID 取得模型条目 |
| 恢复正常资源并重新开启建模 | 重开原快照时输入哈希相同，成功把高度改为 5 米 |

五次加载合计观测到 4 个 Worker 和 4 次 WASM 请求。首次运行发现 `api.ready` 时已存对象可能尚未挂载，测试宿主只对 `OBJECT_NOT_FOUND` 做最长 20 秒的重试。修正后在同一独立安装目录重新检查宿主类型、构建并运行五个场景，均通过。此处的旧宿主指省略新选项的调用方式，未验证用历史版本编辑器打开新格式。静态副本验收检查持久化条目，GLB 几何、材质与轴心另由 [bakeAsset 测试](../../packages/studio/src/scene/agent/commands/bakeAsset.test.ts) 读回检查。
