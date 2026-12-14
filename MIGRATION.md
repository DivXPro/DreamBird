# 迁移到 Theatre 2.0 开发分支

Studio 现在直接提供三维编辑器。请使用同一提交构建的 Core、Studio 和 R3F。React 宿主需要 React 19 和 Fiber 9。详细配置见[嵌入指南](docs/guides/studio-embedding.md)。

| 1.x 或早期 2.0 用法 | 2.0 用法 |
| --- | --- |
| `@dreamerbird/camera-studio`、`@dreamerbird/studio/scene` | `@dreamerbird/studio` |
| `useCameraStudio`、`CameraScene` | `useStudio`、`StudioViewport` |
| `mountCameraStudioDesktop` | `mountStudio` |
| `initCameraStudio`、`disposeCameraStudio`、`resetCameraStudio` | `createStudio`、`disposeStudio`、`resetStudio` |
| `window.__cameraStudioApi` | 优先使用句柄的 `api`。仅在启用 `agent.exposeGlobal` 后提供 `window.__studioApi` |
| 副作用导入 Studio 后调用 Core 初始化 | 纯动画宿主从 `@dreamerbird/studio/animation` 导入并调用 `await startStudio(options)`。三维宿主使用上面的工作区入口即可 |

旧入口、别名和内部 `/runtime` 子路径已移除。场景数据格式、资产存储键与 Agent 命令保持不变。不要将初始化选项中的 `studio` 字段传给 `startStudio`。切换宿主管理的项目时，先等待保存成功，卸载当前视图后调用 `resetStudio()`。桌面宿主可直接等待 `closeScene()` 完成后再打开下一个项目。

## Studio Bridge 和宿主示例

请同时升级浏览器端 Studio 和 Node.js 端 [Studio Bridge](docs/guides/studio-agent-http.md)。WebSocket 必须协商 `studio-v1`，旧客户端需要升级。外部 Agent 的 HTTP 路径仍为 `/v1`。旧包名、命令和环境变量均无别名。

| 旧名称 | 2.0 名称 |
| --- | --- |
| `@dreamerbird/camera-studio-bridge`、`camera-studio-bridge` 命令 | `@dreamerbird/studio-bridge`、`studio-bridge` 命令 |
| `createCameraStudioBridge`、`CameraStudioBridge`、`CameraStudioBridgeConfig` | `createStudioBridge`、`StudioBridge`、`StudioBridgeConfig` |
| `camera-studio-v1` | `studio-v1` |
| `CAMERA_STUDIO_BRIDGE_*` | `STUDIO_BRIDGE_*`，CLI 默认读取 `STUDIO_BRIDGE_TOKEN` |
| `CAMERA_STUDIO_API_URL`、`CAMERA_STUDIO_TOKEN` | `STUDIO_API_URL`、`STUDIO_TOKEN` |
| `.claude/skills/camera-studio-agent` | [`.claude/skills/studio-agent`](.claude/skills/studio-agent/SKILL.md) |
| `examples/camera-host-demo`、独立静态 UI 演示 | [`examples/studio-demo`](examples/studio-demo)，运行 `pnpm --filter studio-demo dev` |
| `VITE_CAMERA_STUDIO_*`、`CAMERA_HOST_DEMO_STATE_FILE` | `VITE_STUDIO_*`、`STUDIO_DEMO_STATE_FILE` |

更新环境变量后重新构建示例。示例沿用原有的场景文件位置、资产命名空间和 Electron 页面来源，已有存档无需搬迁。自定义 Electron 宿主若复用示例的 IPC，请同时将主进程和 preload 的频道前缀从 `camera-studio:` 改为 `studio:`。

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
