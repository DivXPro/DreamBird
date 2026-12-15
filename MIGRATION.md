# 从 Theatre 升级到 DreamBird 2.0

请从同一提交构建 Core、Workbench 和 R3F。宿主需要 React 19、React DOM 19、Fiber 9 和 Three.js 0.185 或更高版本。[查看嵌入指南](docs/guides/workbench-embedding.md)

## 项目文件和本地存档

沿用原来的站点来源、项目 ID 和资源命名空间。Playground 会先查找已有的 IndexedDB 存档，包括已保存的空白场景。只有首次访问或主动恢复示例时才加载 Courier 01。

下载的新文件使用 `.dreambird.json`。旧 `.theatre.json` 仍可直接导入，工程格式保持 `0.4.0`。换域名、端口或浏览器前先下载项目并另存导入的本地素材。自定义宿主切换项目时先检查 `hasTemporaryChanges()`，等待 `flushState()` 完成，卸载视图后再调用 `resetWorkbench()`。

## 包与公开 API

| 旧入口 | DreamBird 2.0 |
| --- | --- |
| `@dreamerbird/studio`、`@dreamerbird/studio/scene`、`@dreamerbird/camera-studio` | `@dreamerbird/workbench` |
| `useStudio`、`StudioViewport` 或 `useCameraStudio`、`CameraScene` | `useWorkbench`、`WorkbenchViewport` |
| `mountStudio`、`mountCameraStudioDesktop` | `mountWorkbench` |
| `createStudio`、`disposeStudio`、`resetStudio` | `createWorkbench`、`disposeWorkbench`、`resetWorkbench` |
| `StudioHandle`、`StudioConfig`、`StudioApi` | `WorkbenchHandle`、`WorkbenchConfig`、`WorkbenchApi` |
| `setStudioLocale`、`STUDIO_VERSION` | `setWorkbenchLocale`、`WORKBENCH_VERSION` |
| `startStudio` | 从 `@dreamerbird/workbench/animation` 导入 `startWorkbench` |
| Core 的 `init({studio: true})`、`getStudio()`、`getStudioSync()` | `init({workbench: true})`、`getWorkbench()`、`getWorkbenchSync()` |
| `core-and-studio.js`、`window.Theatre` | `core-and-workbench.js`、`window.DreamBird` |
| `window.__studioApi`、`window.__cameraStudioApi` | 首选句柄的 `api`，仅在启用 `agent.exposeGlobal` 后提供 `window.__workbenchApi` |

这些入口没有旧名别名。三维宿主调用 `useWorkbench` 或 `mountWorkbench` 即可。纯动画宿主调用 `await startWorkbench(options)`，无需另外初始化 Core。单独导入包不会打开编辑器。

## Workbench Bridge 和宿主示例

| 旧入口 | DreamBird 2.0 |
| --- | --- |
| `@dreamerbird/studio-bridge`、`@dreamerbird/camera-studio-bridge` | [`@dreamerbird/workbench-bridge`](docs/guides/studio-agent-http.md)，命令为 `workbench-bridge` |
| `createStudioBridge`、`StudioBridge`、`StudioBridgeConfig` | `createWorkbenchBridge`、`WorkbenchBridge`、`WorkbenchBridgeConfig` |
| `examples/studio-demo`、`examples/camera-host-demo` | [`examples/playground`](examples/playground)，运行 `pnpm playground` |
| Electron 示例的 `window.studioDesktop` | `window.workbenchDesktop` |

现有 2.0 的 HTTP 路径 `/v1`、WebSocket 子协议 `studio-v1`、`STUDIO_*` 和 `VITE_STUDIO_*` 环境变量、[studio-agent](.claude/skills/studio-agent/SKILL.md) 以及 Electron 的 `studio:` IPC 频道保持不变。更早的 camera-studio 宿主需要把 `CAMERA_STUDIO_*`、`VITE_CAMERA_STUDIO_*` 分别改为 `STUDIO_*`、`VITE_STUDIO_*`，将 `CAMERA_HOST_DEMO_STATE_FILE` 改为 `STUDIO_DEMO_STATE_FILE`，同步调整子协议和 IPC 频道。

下文仅适用于历史版本 0.7 到 1.0 的迁移。

# 迁移指南:0.7 → 1.0

Theatre.js 1.0 是这个 fork 的首个主版本。本指南分两部分:Part 1 面向从 0.7 升级的使用者,Part 2 面向想了解内部改动的贡献者。

## Part 1 用户迁移

### scope 改名

所有包的 npm scope 从 `@theatre/*` 改为 `@dreamerbird/*`。

```diff
- npm install @theatre/core @theatre/studio
+ npm install @dreamerbird/core @dreamerbird/studio
```

```diff
- import {getProject} from '@theatre/core'
- import studio from '@theatre/studio'
+ import {getProject} from '@dreamerbird/core'
+ import '@dreamerbird/studio'
```

受影响的包:`core`、`studio`、`dataverse`、`react`、`r3f`、`utils`、`browser-bundles`。`@theatre/theatric` → `@dreamerbird/theatric`。

### init() 流程

1.0 定稿了初始化顺序:`getStudio()` 现在要求先 `init()`,顺序相反会抛 `You seem to have called getStudio() before init()`。

```diff
+ import '@dreamerbird/studio'   // 副作用注册 studio bundle
  import theatre from '@dreamerbird/core'

+ void theatre.init({studio: true})
  void theatre.getStudio().then((studio) => {
    studio.extend(extension)
  })
```

要点:先 `init({studio: true, ...})`,再 `getStudio()`;并确保 `import '@dreamerbird/studio'` 副作用存在,否则 `getStudioSync()` 返回 `undefined`。

### 被删 / 改的 API

- three.js 0.155+:`BoxBufferGeometry` 已移除,改用 `BoxGeometry`(r3f 用户把 `<boxBufferGeometry>` 改成 `<boxGeometry>`)。
- **`@dreamerbird/r3f` 升级到 `@react-three/fiber` 9**:需要 react 19 + `@react-three/fiber@^9` + `@react-three/drei@^10`(three ≥ 0.156)。仍在 react 18 的项目请留在旧版 r3f。配套升级命令:
  ```bash
  npm install react@^19 react-dom@^19 three @react-three/fiber@^9 @react-three/drei@^10 @dreamerbird/r3f
  ```
  fiber 9 移除了 `<line>` JSX 元素(与 SVG 重名),`<e.line>` 随之移除,请改用 `<e.lineSegments>` / `<e.lineLoop>`,或用 drei 的 `Line` 组件包一层 `editable()`。

### 常见问题

- **`getStudioSync()` 返回 undefined**:缺 `import '@dreamerbird/studio'` 副作用 import,见「init() 流程」。
- **自托管 sync-server 起不来**:minimal loop 需要 `AUTH_DISABLED=true`;auth-on 则必须配 `DATABASE_URL`/`APP_URL`(dev 下还要 `DEV_DB_PORT`/`DEV_DB_PASSWORD`)。

## Part 2 内部架构说明

面向 fork 贡献者,描述 1.0 的内部结构。

- **saaz 桥**:同步引擎改为 saaz;StudioStore 通过 saaz front/back 适配器持久化(IndexedDB / memory),serverUrl 模式下经 saaz 与 sync-server 同步。
- **StudioStore 后端可选**:serverUrl 默认 `undefined` 时 studio 完全离线(无 AppLink/SyncServerLink/Auth,零网络);提供 serverUrl 才启用后端。
- **直连 ws 分流**:`isDirectSyncServerUrl`(`ws://`/`wss://`)时 SyncServerLink 直连 sync-server,免 Auth,`authedLinks.syncServer` 为裸 client;http(s) 走 app-backed 路径。
- **连接状态**:`ephemeralAtom.connectionStatus`(`'connected' | 'reconnecting'`),直连分支订阅 `SyncServerLink.onConnectionStateChange`(1s 轮询 ws readyState)写入,GlobalToolbar 渲染断线徽标。
- **鉴权可关**:sync-server `AUTH_DISABLED=true` 为自托管 minimal loop;`requireValidSession`/`verifyAccessTokenOrThrow` 经 `authConfig.isAuthDisabled()` 单一读点放行;仅精确 `'true'` 放行,其余 fail-closed。
