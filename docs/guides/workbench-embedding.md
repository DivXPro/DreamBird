# 把 Workbench 三维工作区嵌进你的应用(@dreamerbird/workbench 集成指南)

> 面向宿主应用开发者。`@dreamerbird/workbench` 把完整的相机场景编辑体验 (3D
> 画布 + 资产库 + 姿势/手势 + 相机路径 + 视频导出 + studio 大纲/属性面板/时间轴)
> 打包成一个模块,宿主给一个**整页/整路由**即可接入。
>
> 在仓库根目录执行 `pnpm playground` 可运行 [DreamBird Playground](playground.md)。
> `examples/playground/src/main.tsx` 展示如何挂载完整工作区、接入项目菜单和保存场景。
> 默认场景保存在 IndexedDB。下文的 `src/memorySource.ts` 仅演示如何实现内存资产库。

## 1. 安装

### DreamBird 2.0

Core 和 Workbench 需要使用相同版本。在 npm 上提供对应版本前，请从同一提交构建各个包。1.x 项目请先查看[迁移指南](../../MIGRATION.md)。

三维工作区直接从 `@dreamerbird/workbench` 导入。React 使用 `useWorkbench` 和 `WorkbenchViewport`，桌面使用 `mountWorkbench`，自行管理生命周期的宿主使用 `createWorkbench`。导入模块不会自动启动编辑器。纯动画项目可以调用 `@dreamerbird/workbench/animation` 的 `startWorkbench(options)`，跳过三维资源加载。两种用法共用同一个编辑器，Core 的持久化和同步选项在首次启动时确定。

同一页只挂载一个工作区。手动管理会话时，先 `await disposeWorkbench(session)` 等待最后一次保存，之后可以按原配置重新挂载。切换项目或更换初始快照前，在所有视图卸载后执行 `await resetWorkbench()`。这会清除该项目的选中项和相关撤销记录。若保存失败，先重试保存再切换。宿主用 `applySceneState` 替换快照后，旧快照上的编辑也将退出撤销记录。

Workbench 已包含三维场景和 R3F 适配层的依赖。宿主还需提供以下 peer 依赖。

| 包                   | 版本要求  |
| -------------------- | --------- |
| `react`              | `>=19`    |
| `react-dom`          | `>=19`    |
| `three`              | `>=0.185` |
| `@react-three/fiber` | `^9.0.0`  |

```bash
pnpm add @dreamerbird/core@2.2.0 @dreamerbird/workbench@2.2.0 \
  react@19 react-dom@19 'three@>=0.185' @react-three/fiber@9
```

其余运行时库随发行包安装。通过 `assets.baseUrl` 配置内置素材地址，Draco 文件仍由宿主提供。

运行时导出的 `WORKBENCH_VERSION` 与 `package.json` 的 `version` 同源(包内直
接读package.json),排查版本时不需要核对第二个版本号。

### monorepo 消费方(theatre 仓库内,含本示例)

`package.json` 里用 workspace 协议:

```json
{
  "dependencies": {"@dreamerbird/workbench": "workspace:*"}
}
```

vite 侧把 `@dreamerbird/*` 别名到源码(从 `tsconfig.base.json`
的 paths 派生,别手写死路径):

```ts
// vite.config.ts
import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react-swc'
import {getAliasesFromTsConfigForRollup} from '../../devEnv/getAliasesFromTsConfig'

export default defineConfig({
  plugins: [react()],
  assetsInclude: ['**/*.gltf', '**/*.glb', '**/*.fbx'],
  resolve: {alias: [...getAliasesFromTsConfigForRollup()]},
})
```

**project references 的 dist 坑**:经 project references(如本示例的
`tsconfig.json`)消费时,类型检查吃的是 Workbench 的 **dist 类型声明**; 拉了新
代码如果 dist 是旧的,会报 TS2305「幻出已删导出」。重建声明:

```bash
pnpm --filter @dreamerbird/workbench build:scene
```

## 2. 两行接入

```tsx
// src/CameraPage.tsx
import {useWorkbench, WorkbenchViewport} from '@dreamerbird/workbench'

export function CameraPage() {
  const {ready, error, sceneProps} = useWorkbench({
    project: 'Space', // 场景 id;sync 默认关闭
  })
  if (error) return <div>加载失败:{error.message}</div>
  if (!ready) return null // 或你的 Splash
  return <WorkbenchViewport {...sceneProps} />
}
```

`useWorkbench(config)` 返回
`{ready, error, sceneProps, api, closeScene, flushState, hasTemporaryChanges, setReadOnly, getCommittedSceneState, applySceneState}`;`sceneProps`
对宿主 **不透明**(当前 = `{project, onFlows, onError}` 的转发),不要解构它。`api`
是 Agent JS 命令面门面的模块级单例(首帧即稳定),页内自动化/Agent 场景见§9
与[专项指南](./studio-agent-js-api.md)。`hasTemporaryChanges()` 可用于判
断拖拽等尚未提交的编辑预览,宿主替换场景前应先检查它。

移动端全屏宿主应在 viewport meta 标签的 `content` 中加入 `viewport-fit=cover`。
时间轴背景会铺到视口底边，工具条和轨道会按浏览器提供的安全区留出内边距。

### config 全字段参考

| 字段                    | 类型                                                     | 缺省            | 说明                                                                                                |
| ----------------------- | -------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------- |
| `project`               | `string \| IProject`                                     | `'Space'`       | 场景 id 字符串(getProject),或宿主自建的 IProject 实例(传实例时 `state.initialState` 被忽略)         |
| `state`                 | `{initialState?, onStateChange?, throttleMs?}`           | 不传            | 传了 = **宿主接管场景状态**,同时关掉 theatre 本地持久化(见 §5)                                      |
| `onError`               | `(error: WorkbenchError) => void`                     | 不传            | 资产库、场景保存和视频导出的错误由宿主展示                                                          |
| `onSceneClosed`         | `({projectId}) => void \| Promise<void>`                 | 不传            | 启用工具栏退出按钮，场景清理完成后通知宿主                                                          |
| `onSaveExport`          | `WorkbenchSaveExport`                                | 浏览器保存      | 接收工具栏导出的图片或视频成品                                                                      |
| `storage`               | `WritableLibrarySource \| {namespace?: string} \| false` | 见 §5           | 宿主资产库接口、浏览器 IndexedDB 命名空间，或 `false` 只用内置目录                                  |
| `assets.baseUrl`        | `string`                                                 | 包内 `assets/`  | 内置目录文件根(见 §4)                                                                               |
| `assets.projectStorage` | `{getAssetUrl, createAsset}`                             | 不传            | 项目文件的 URL 和上传接口。传 `IProject` 时由创建方通过 `assets.storage` 配置                       |
| `sync`                  | `{serverUrl?: string} \| false`                          | `false`         | 协作端点(见 §6)                                                                                     |
| `scene.captureOnly`     | `boolean`                                                | `false`         | 独立的 Agent 取帧实例，挂载在专用页面或 WebView 中                                                   |
| `ui.portalContainer`    | `HTMLElement`                                            | `document.body` | 模块停靠框的 portal 挂载点                                                                          |
| `ui.zIndexBase`         | `number`                                                 | `1000`          | 模块停靠框 z-index 基准(见 §7 层级地图)                                                             |
| `ui.theme`             | `WorkbenchTheme`                                      | 当前内置主题    | 初始化时覆盖 UI 主题变量，未传的字段沿用内置样式                                                    |
| `ui.locale`             | `string`                                                 | 不生效          | 仅当宿主**未**包 I18nProvider 时应用,一次性 setLanguage(见 §7)                                      |
| `ui.hideLeftStrip`      | `boolean`                                                | `false`         | 隐藏 studio 左上角带 logo 的整条 LeftStrip(应用 logo + 工作区按钮);boot 级一次性应用,换值需整页刷新 |
| `flows.onFlows`         | `(flows: WorkbenchFlows) => void`                           | 不传            | 接管「添加模型/添加路径/添加相机」入口,拿到模块的 flows 句柄                                        |
| `agent.exposeGlobal`    | `boolean`                                                | `false`         | 场景 ready 后把 Agent JS API 门面挂到 `window.__workbenchApi`,dispose 时删除(见 §9)              |
| `agent.bridge`          | `{url, token, httpUrl}`                                  | 不传            | 连接本机 Agent HTTP 桥接(`url` 是 WS 命令通道,`httpUrl` 走文件传输);缺省不连桥接(见 §9)             |

### 打开、退出和导出场景

宿主先读取要打开的场景，再挂载编辑器。把场景 ID 传给 `project`，把快照传给
`state.initialState`，并在 `state.onStateChange` 中保存编辑提交。

```tsx
import {WorkbenchViewport, useWorkbench} from '@dreamerbird/workbench'

function SceneEditor({scene, host, locale}) {
  const {ready, error, sceneProps} = useWorkbench({
    project: scene.id,
    state: {
      initialState: scene.snapshot,
      onStateChange: (snapshot) => host.saveScene(scene.id, snapshot),
    },
    ui: {locale},
    onSceneClosed: ({projectId}) => host.showSceneList(projectId),
    onSaveExport: ({kind, blob, fileName, mimeType}) =>
      host.saveExport(scene.id, {kind, blob, fileName, mimeType}),
    onError: host.showEditorError,
  })

  if (error) return <p role="alert">{error.message}</p>
  return ready ? <WorkbenchViewport {...sceneProps} /> : null
}

```

- **退出。** 工具栏和宿主调用 `closeScene()` 走同一保存及关闭流程。保存失败或仍有临时编辑时保留场景。成功后 `ready` 变为 `false`，场景会话清理完成，再调用 `onSceneClosed({projectId})`。切换场景时，等关闭完成后为新的宿主快照挂载新的 `SceneEditor`。若宿主直接卸载编辑器，可以先等待 `flushState()`，卸载后再调用 `resetWorkbench()` 以载入另一份快照。
- **导出。** `onSaveExport` 收到 `kind`、`blob`、`fileName`、`mimeType` 和渲染元数据。图片是当前镜头在播放头位置的 PNG。视频使用编码器实际生成的 MP4 或 WebM，并携带帧率和时长。回调可返回 Promise，失败经 `onError` 报告。省略回调时，图片直接下载，视频仍提供浏览器保存选项。
- **语言。** 宿主可通过 `ui.locale` 设置初始语言。内置简体中文 `zh-CN`、英语 `en`、日语 `ja`、韩语 `ko`、俄语 `ru`、德语 `de`、西班牙语 `es`、巴西葡萄牙语 `pt` 和法语 `fr`。`ja-JP`、`ko-KR`、`pt-BR` 等地区代码会匹配对应的基础语言词典。宿主语言变化时，调用 `setWorkbenchLocale('ja')` 即时更新视口和 Workbench 面板。

### 单机桌面接入

在桌面 WebView 的渲染进程中调用 `mountWorkbench`。宿主用自己的
IPC 传递场景操作及宿主外观、语言设置，并处理持久化。编辑器只使用页内 JS API，
HTTP 和 WebSocket 可由宿主按需提供。

```ts
import {mountWorkbench} from '@dreamerbird/workbench'

const editor = mountWorkbench(container, {
  saveScene: (scene) => ipc.saveScene(scene),
  saveExport: (output) => ipc.saveExport(output),
  sceneClosed: (scene) => ipc.sceneClosed(scene),
})

await editor.openScene(await ipc.loadScene())
editor.setLocale('en')
await editor.closeScene()
```

- **加载。** `openScene({projectId, initialState})` 等待编辑器就绪。省略 `initialState` 可建空白场景。打开另一场景前先等待 `closeScene()` 完成。`editor.api` 提供页内命令接口，宿主可经自己的 IPC 包装需要的命令。
- **保存和退出。** `saveScene({projectId, state})` 接收编辑提交。关闭时先等待保存和会话清理，再向宿主调用 `sceneClosed({projectId})`。应用退出前调用 `dispose()`。保存失败时场景保留，可重试。
- **图片和视频。** 工具栏导出会调用 `saveExport({projectId, kind, fileName, mimeType, data})`。`data` 是 `ArrayBuffer`，适合传给本机主进程。若宿主通过 `editor.api.exports` 发起导出，可从 `editor.api.jobs.get()` 读取成品，再调用 `editor.saveExport({kind, ...result})` 走同一保存通道。
- **语言。** `setLocale('zh-CN')` 或 `setLocale('en')` 在当前场景即时生效，后续打开的场景也会沿用该语言。

仓库中的 Electron 示例通过 preload 暴露专用 IPC 方法。渲染器、资产和 `/draco/` 解码器由本机 `app://` 协议载入。主进程把场景快照保存到应用数据目录下的 `camera-studio-desktop/scene.json`，导出则由系统保存对话框选择位置。 [Electron IPC 文档](https://www.electronjs.org/docs/latest/tutorial/ipc) · [Electron 本地协议文档](https://www.electronjs.org/docs/latest/api/protocol)

```bash
pnpm --filter dreambird-playground build
pnpm dlx --allow-build=electron electron@41 ./examples/playground/desktop/main.cjs
```

启动后自动打开本地场景。Electron 主进程提供启动语言和系统外观，并在系统外观变化时更新编辑器。桌面菜单提供场景操作，编辑器工具栏提供图片和视频导出。

### 宿主控制工作台主题

工作台从 `ui.portalContainer`（默认为 `document.body`）向上读取最近的 `data-theme`。宿主可以在页面根元素统一切换主题，也可以在容器上覆盖。场景打开期间修改属性即可即时切换。

```ts
const themeSource = portalContainer ?? document.body
themeSource.dataset.theme = 'light'
// 切回深色
themeSource.dataset.theme = 'dark'
```

缺失或无效值使用深色主题。工具栏、Workbench 面板和浮层同步切换，场景与导出内容保持原有渲染。

`ui.theme` 接受颜色、字体和圆角等 CSS 值。每个字段都可选，并优先于当前内置主题的对应值。

```tsx
const {ready, sceneProps} = useWorkbench({
  ui: {
    theme: {
      surface: '#202633',
      raisedSurface: '#2a3444',
      recessedSurface: '#171d28',
      border: '#495a74',
      text: '#f0f4ff',
      accent: '#85e5cf',
      fontFamily: 'Inter, system-ui, sans-serif',
      radius: '10px',
    },
  },
})

return ready ? <WorkbenchViewport {...sceneProps} /> : null
```

工具栏、Workbench 面板和浮层共享这些主题值。`WorkbenchTheme` 类型由
`@dreamerbird/workbench` 导出。传 CSS 变量也是有效的，例如
`accent: 'var(--brand-accent)'`，宿主可在页面根元素更新该变量来切换配色。
`ui.theme` 本身与其他 `ui` 配置一样，在初始化时读取。

Tailwind 样式随模块预编译发布，宿主无需额外安装 Tailwind 或导入样式。
修改模块内的样式源文件后，在仓库内运行
`pnpm --filter @dreamerbird/workbench build:styles` 更新编译结果。

### 错误提示:onError 交给宿主组件

模块不内置错误条;运行期可展示错误统一转成 `WorkbenchError`,经 `onError` 交给
你自己的提示组件:

```tsx
import {useState} from 'react'
import {
  useWorkbench,
  WorkbenchViewport,
  type WorkbenchError,
} from '@dreamerbird/workbench'

function CameraPage() {
  const [notice, setNotice] = useState<WorkbenchError | null>(null)
  const {ready, error, sceneProps} = useWorkbench({
    project: 'Space',
    onError: setNotice,
  })

  if (error) return <YourErrorPage error={error} /> // 初始化失败
  if (!ready) return null
  return (
    <>
      {notice && (
        <YourToast role="alert" onClose={() => setNotice(null)}>
          {notice.message}
        </YourToast>
      )}
      <WorkbenchViewport {...sceneProps} />
    </>
  )
}
```

`WorkbenchError` 形状:`{source, code, message, cause?}`。`source: 'library'`
= 库存储与启动清理错误,`code` 沿用 `LibraryError` 六码(`auth` / `quota` /
`network` / `conflict` / `not-found` / `unknown`)。`source: 'export'` 表示视频导
出失败， `source: 'state'` 表示场景保存失败，两者的 `code` 均为 `unknown`。省略
`onError` 时，场景保存失败会写入控制台，视频导出失败通过浏览器 `alert` 展示。初
始化错误从 hook 的 `error` 返回。

## 3. 存储:实现 WritableLibrarySource

模型/姿势/动画数据完全由你提供的存储承担。接口与条目类型全部从包根导出
(`LibrarySource`、`WritableLibrarySource`、`LibrarySourceCapabilities`、
`LibraryEntry`、`ModelEntry`、`PoseEntry`、`AnimationEntry`、`EntryKind`、
`RigId`、`RigAlias`、`LibraryError`、`LibraryErrorCode`、`isWritableSource`), 直
接 `import type {...} from '@dreamerbird/workbench'` 即可;接口形状(照包内定
义逐字):

```ts
// 统一数据源(读)
interface LibrarySource {
  readonly id: string
  listEntries(kind?: 'model' | 'pose' | 'animation'): Promise<LibraryEntry[]>
  getEntry(id: string): Promise<LibraryEntry | undefined>
  /** 每个源自己解析自己的 blob:静态源→CDN 地址,HTTP 源→预签名,IDB→blob: */
  getBlobUrl(blobId: string): Promise<string>
  capabilities?: {
    writable?: boolean // 可写源必须 true
    permanentUrls?: boolean // URL 长效才允许跨挂载缓存
    maxUploadBytes?: number // 导入前先校验先提示
  }
  /** 远端变更推送(可选,v1 不强制) */
  subscribe?(fn: () => void): () => void
}

// 可写源 = 用户库(宿主生产存储 / 内置 IDB)
interface WritableLibrarySource extends LibrarySource {
  putEntry(entry: LibraryEntry): Promise<void>
  deleteEntry(id: string): Promise<void>
  putBlob(
    data: Blob,
    opts?: {onProgress?: (ratio: number) => void; signal?: AbortSignal},
  ): Promise<string>
  deleteBlob(blobId: string): Promise<void>
  getRigAliases(): Promise<RigAlias[]>
  putRigAlias(alias: RigAlias): Promise<void>
  /** 孤儿清扫用;不实现则跳过清扫 */
  listBlobIds?(): Promise<string[]>
}
```

实现时必须满足的语义。标注【契约覆盖】的两条由契约套件逐条自检(§3 末尾的
`runLibrarySourceContractTests`);其余三条当前套件未覆盖,靠实现约定——想自验的话,
照契约套件的写法在自己仓库里补用例即可。

- **upsert**【契约覆盖】:`putEntry` 同 id 是覆盖,不是报错;`getEntry`(不存在)返回
  `undefined`,不抛。
- **内容寻址**【契约覆盖】:`putBlob` 返回内容哈希 id,**同内容两次返回同一 id**
  (这是去重和孤儿清扫的前提;生产请用 SHA-256)。
- **错误码**(契约未覆盖):抛 `LibraryError`(code ∈ `auth` / `quota` / `network` /
  `conflict` / `not-found` / `unknown`),不要把业务错误混成 `unknown`。透出现
  状:Library 聚合错误经配置的顶层 `onError` 转成 `WorkbenchError`(source =
  `library`)上告,宿主用自己的提示组件渲染(见 §2);不传 `onError` 则保持库层原有静
  默/console 语义。
- **id 命名空间**(契约未覆盖):你的源**不得**返回 `seed-pose-*` / `seed-model-*`
  前缀条目(内置目录专属,聚合层会拒绝并报 conflict)。源 id 同样占用命名空
  间:`catalog`(内置目录)与 `idb`(内置 IndexedDB)是保留名,宿主源自定义id 勿用——撞
  名会上告 conflict 且以先注册者胜,blobId 前缀路由可能走错源。
- **capabilities**(契约未覆盖):写上 `writable: true` 是契约的一部分(供
  capabilities查询与自描述);模块以 `putEntry` 方法存在性判别可写源,不读这个
  flag。 `permanentUrls` 是预留 capability,当前模块未据此改变行为,标不标无实际差
  异。

### 完整示例：内存版可写存储

```ts
// src/memorySource.ts —— 演示/测试用;生产换你的 HTTP 实现
// 条目/别名类型全部由包根导出,直接 import;WritableLibrarySource 接口
// 形状见上文,TS 结构化校验会在 storage: 传参与契约套件注册处兜底。
import type {
  EntryKind,
  LibraryEntry,
  RigAlias,
} from '@dreamerbird/workbench'

/** FNV-1a 64 位:非加密,只做内容寻址(与包内 hashBytes 同算法) */
function fnv1a64(data: Uint8Array): string {
  let h = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (let i = 0; i < data.length; i++) {
    h ^= BigInt(data[i])
    h = (h * prime) & mask
  }
  return h.toString(16).padStart(16, '0')
}

export class MemorySource {
  readonly id = 'memory'
  readonly capabilities = {writable: true} as const

  private entries = new Map<string, LibraryEntry>()
  private blobs = new Map<string, Blob>()
  private urls = new Map<string, string>()
  private aliases = new Map<string, RigAlias>()

  async listEntries(kind?: EntryKind): Promise<LibraryEntry[]> {
    const all = [...this.entries.values()]
    return kind ? all.filter((e) => e.kind === kind) : all
  }

  async getEntry(id: string): Promise<LibraryEntry | undefined> {
    return this.entries.get(id)
  }

  async putEntry(entry: LibraryEntry): Promise<void> {
    this.entries.set(entry.id, entry)
  }

  async deleteEntry(id: string): Promise<void> {
    this.entries.delete(id)
  }

  async putBlob(
    data: Blob,
    opts?: {onProgress?: (ratio: number) => void; signal?: AbortSignal},
  ): Promise<string> {
    const id = fnv1a64(new Uint8Array(await data.arrayBuffer()))
    this.blobs.set(id, data)
    opts?.onProgress?.(1) // 内存写入瞬时完成,进度语义上直接报满
    return id
  }

  async getBlobUrl(blobId: string): Promise<string> {
    const cached = this.urls.get(blobId)
    if (cached) return cached
    const blob = this.blobs.get(blobId)
    if (!blob) throw new Error(`blob 不存在: ${blobId}`)
    const url = URL.createObjectURL(blob)
    this.urls.set(blobId, url)
    return url
  }

  async deleteBlob(blobId: string): Promise<void> {
    const url = this.urls.get(blobId)
    if (url) URL.revokeObjectURL(url)
    this.urls.delete(blobId)
    this.blobs.delete(blobId)
  }

  async getRigAliases(): Promise<RigAlias[]> {
    return [...this.aliases.values()]
  }

  async putRigAlias(alias: RigAlias): Promise<void> {
    this.aliases.set(alias.rig, alias)
  }

  async listBlobIds(): Promise<string[]> {
    return [...this.blobs.keys()]
  }
}
```

内存版刻意省略了跨会话持久化(刷新即失)与去重存储(同 id 覆盖写)——对演示可接
受,**生产 HTTP 实现不要学这两样**;「同内容同 id」的寻址契约必须保留。

### 先用契约套件自检,再上线

包导出了对 `WritableLibrarySource` 的契约测试套件。你的实现先跑通它:

```ts
// src/memorySource.test.ts —— jest 下直接跑;内存源无 IndexedDB 依赖。
// 真 IDB 实现的宿主:用 fake-indexeddb 垫一个环境,或在浏览器/Playwright 里跑。
import {runLibrarySourceContractTests} from '@dreamerbird/workbench/contract-tests'
import {MemorySource} from './memorySource'

runLibrarySourceContractTests(async () => {
  // 每个用例拿全新空实例;有清理需求就返回 cleanup
  return {source: new MemorySource()}
})
```

```bash
npx jest memorySource
# 预期:条目 round-trip / 不存在返回 undefined / upsert 覆盖 /
#       blob 内容寻址(同内容两次同 id)/ 骨架别名 round-trip 全绿
```

## 4. 内置资产上架到自有 CDN

包自带内置目录(**一个标准人体模型 Y Bot** + 手势姿势预览图),缺省从**包内
`assets/`** 加载。包内模型只承担开箱可用的人体骨架基线;业务模型一律由宿主存储
(§3)提供,不随包附带。生产建议把内置目录拷到你自己的 CDN:

```
assets/
├── models/       # Y Bot.glb(清单里 models[].file)
└── poseThumbs/   # 110 张姿势预览图(清单里 poseThumbs[].file)
```

要拷哪些文件,以包内的入库清单 `seedAssetsManifest` 为唯一事实源
(`@dreamerbird/workbench/asset-manifest`,纯数据):

```bash
# 从 node_modules(或 monorepo 的 packages/workbench/assets)整目录拷走
mkdir -p ./camera-assets
cp -R node_modules/@dreamerbird/workbench/assets/. ./camera-assets/
# 然后把 camera-assets/ 传到你 CDN 的 camera-assets/ 前缀下
```

配置 `assets.baseUrl` 指过去(**以 / 结尾**,模块也会自动补):

```tsx
useWorkbench({
  project: 'Space',
  assets: {baseUrl: 'https://cdn.example.com/camera-assets/'},
})
```

URL 拼装规则:`baseUrl + 'models/<file>'`、`baseUrl + 'poseThumbs/<file>'` (纯拼
接,模块不探测;404 的表象见 §8)。

### 直接用内置静态姿势数据(不启动 Workbench)

内置目录同时带 **180 个静态姿势**(12 个基础姿势 + 58 个 DPL 全身姿势 + 110 个
QBX 手势),id 稳定为 `seed-pose-*`,骨架族是内置 Y Bot 的 Mixamo rig。引用本包的项
目可以直接从 `@dreamerbird/workbench/poses` 取数据, 不依赖 IndexedDB、网络或
React。直接使用 `applyPose` 时，目标骨架的骨名和局部坐标系需与 Y Bot 对应。编辑
器通过内置姿势 ID 应用全身姿势时，会将髋骨旋转换到目标骨架的父坐标系。

```ts
import {
  BUILTIN_POSE_RIG,
  applyPose,
  getBuiltinPose,
  listBuiltinPoses,
} from '@dreamerbird/workbench/poses'

const poses = listBuiltinPoses() // PoseEntry[]
const relaxed = getBuiltinPose('seed-pose-stand-relaxed')!

const {applied, missed} = applyPose(myModelRoot, relaxed.bones)
```

- 条目格式:`{id, kind: 'pose', name, rig, bones, createdAt}`;`bones` 是
  `骨骼名 → {rotation?: [x,y,z,w], position?: [x,y,z]}`。
- 手势条目(QBX)只有手指骨,是叠加片段;应用时要保留身体姿势。
- 想在编辑器内使用,仍走 Agent API:`assets.list({kind: 'pose'})` 取 `assetId`,再
  `poses.apply({objectId, assetId})`(见 §9)。

## 5. 场景状态接管

传入 `state` 后，编辑器从宿主提供的 `initialState` 打开项目，场景编辑通过
`onStateChange` 保存。Workbench 在内存中运行撤销和重做。网络应用可以在挂载前通过
`loadSceneSyncState` 加载远端项目。

```tsx
import {
  HttpPatchAdapter,
  loadSceneSyncState,
} from '@dreamerbird/workbench/scene-sync'
import {useWorkbench} from '@dreamerbird/workbench'

// 在宿主路由的数据加载阶段为当前项目执行。
const state = await loadSceneSyncState(new HttpPatchAdapter(sceneUrl), {
  throttleMs: 0,
})

// 在数据加载完成后挂载的编辑器组件内调用。
const {ready, error, sceneProps} = useWorkbench({
  project: projectId,
  state,
})
```

- 自有存储也可直接提供 `initialState` 和 `onStateChange`，或实现
  `SceneSyncAdapter` 的 `load()`、`commit()` 和可选的 `commitPatch()`。
- `initialState` 经 `getProject(projectId, {state})` 传入。传 `IProject` 实例
  时，由创建方提供初始状态。
- 只保存已提交的编辑。`throttleMs` 默认是 1000 毫秒，设为 `0` 会在每次提交后立即
  排队。保存请求串行执行，等待期间合并为最新快照。
- 保存失败会上报 `onError`，其 `source` 为 `state`。最新待保存状态保留在当前会话
  内，可用 `await flushState()` 重试。需要在离开路由前确认保存时，先等待
  `flushState()` 成功。
- `loadSceneSyncState()` 返回的 `hasUnsavedChanges()` 跟踪进入保存通道后的编辑
  （排队、在途或失败待重试）。远端重载前应先调用 `flushState()` 处理编辑器节流队列，
  并通过 `hasTemporaryChanges()` 检查拖拽中的临时事务。
- 由模块初始化 Workbench 时会自动关闭浏览器持久化。宿主自行初始化时需使用
  `theatre.init({workbench: true, usePersistentStorage: false})`。宿主管理状态时关
  闭 `sync`，以便场景由同一个来源管理。
- 宿主可通过 `storage: WritableLibrarySource` 接管可写资产库，通过
  `assets.projectStorage` 接管场景直接引用的文件。上传接口应在远端文件可读取后返
  回资产 ID。接管场景状态且省略 `storage` 时，资产库只提供内置目录。独立使用时默
  认资产库使用 IndexedDB。

### Agent 接管与后台取帧

用 `await editor.setReadOnly(true)` 开始接管。Workbench 立即锁定用户编辑并丢弃进行中的
用户预览，随后收尾已确认的模型放置和宿主保存。用户可继续查看属性、选择对象、操作播放头
和切换观察机位。Agent 的场景命令继续使用现有事务。接管结束时调用
`await editor.setReadOnly(false)`。独立使用 Workbench 的宿主可调用
`studio.ui.setProjectReadOnly(projectId, readOnly)` 和 `studio.ui.isProjectReadOnly(projectId)`。
由于 Workbench 共用一个撤销栈，只读期间会暂停全局用户撤销和重做快捷键。

`WorkbenchFlows.importModel` 与注册模型选择器收到的 `onImport` 都会在写入资产库前复核
只读状态。宿主自行渲染的编辑按钮和拖放区应跟随接管状态，并取消尚未交给场景的手势。
使用 `importModelFiles(files, library, deps, beforeWrite)` 批量导入时，可通过可选的
`beforeWrite` 在解析完成后复核权限，抛出异常即可取消入库。

Agent 与用户共享同一实例时，已提交的变更沿现有订阅刷新。使用独立的 Agent 实例时，
宿主可通过写入方的 `state.onStateChange`（流式更新可设 `throttleMs: 0`）发送已提交
的快照，再在查看方调用 `editor.applySceneState(snapshot)`。该调用会更新当前项目并保留
用户视角、仍有效的选中项及播放头。应用外部快照时跳过 `onStateChange` 和撤销记录。
请先等待已确认的本地保存完成。宿主负责快照顺序与冲突处理，各实例的 Agent `revision`
各自计数。

在独立页面或 WebView 用 `scene: {captureOnly: true}` 挂载后台 `WorkbenchViewport`。为画布保留
非零尺寸，并让它能访问项目所引用的相同资源。下面的代码在已挂载的后台实例内运行，
`snapshot` 可由查看方的 `getCommittedSceneState()` 提供。

交互式 `api.exports.captureStill` 和 `api.exports.startVideo` 共用当前视口和播放头，
在只读查看端和后台取帧实例会返回 `FORBIDDEN`。接管期间，Agent 使用 `captureFrame`。

```ts
await renderer.api.ready
renderer.applySceneState(snapshot)
const {api} = renderer
const camera = await api.exports.createCaptureTask({
  camera: {position: {x: 3, y: 2, z: 5}, target: {x: 0, y: 1, z: 0}},
})
try {
  await api.exports.updateCaptureTask({
    taskId: camera.taskId,
    camera: {fov: 40},
  })
  await api.exports.orbitCaptureTask({
    taskId: camera.taskId,
    deltaTheta: Math.PI / 8,
    deltaPhi: 0,
  })
  const {jobId} = await api.exports.captureFrame({camera, timeMs: 500})
  let job = await api.jobs.get({jobId})
  while (job.state === 'pending' || job.state === 'running') {
    await new Promise((resolve) => setTimeout(resolve, 50))
    job = await api.jobs.get({jobId})
  }
  if (job.state !== 'succeeded') throw new Error(job.error?.message ?? job.state)
  // job.result 包含 PNG 成品与 blob。
} finally {
  await api.exports.releaseCaptureTask(camera)
}
```

使用正式机位时，将 `camera` 设为 `{key: 'Shot Camera'}`，并等该机位在
`api.scene.getSnapshot()` 中标为 `mounted`。`api.ready` 等待后台画布和首屏就绪。
后续快照引入的模型仍会异步加载，宿主需要协调资源就绪及应用快照与取帧的顺序。
每个 JavaScript 环境只挂载一个 Workbench。`mountWorkbench` 返回的句柄
也提供异步的 `setReadOnly`、`getCommittedSceneState` 和 `applySceneState`。

### HTTP 快照与增量协议

配套示例 `dreambird-playground` 内置同源的 `/api/scene`。在仓库根目录运行以下命令即
可启用。

```sh
VITE_STUDIO_STATE_URL=/api/scene pnpm playground
```

示例把快照、版本和幂等记录一并保存在 `~/.camera-host-demo/scene.json`，重启后继
续读取。可以用 `STUDIO_DEMO_STATE_FILE` 指定其他文件，每个文件由一个示例服
务进程管理。内置接口使用 `HttpPatchAdapter`。也可以把
`VITE_STUDIO_STATE_URL` 指向宿主的全量接口，示例会使用 `HttpSnapshotAdapter`。

| 操作     | 请求                                         | 响应                                                                          |
| -------- | -------------------------------------------- | ----------------------------------------------------------------------------- |
| 打开场景 | `GET`                                        | `200`、场景 JSON 和强 `ETag`，例如 `"17"`。场景尚未创建时返回 `404`。         |
| 创建场景 | `PUT`、`If-None-Match: *`、`Idempotency-Key` | 成功返回 `2xx` 和此次提交的强 `ETag`。场景已存在时返回 `412`。                |
| 全量更新 | `PUT`、`If-Match`、`Idempotency-Key`         | 成功返回 `2xx` 和此次提交的强 `ETag`。版本不匹配返回 `412`，可附当前 `ETag`。 |
| 增量更新 | `PATCH`、`If-Match`、`Idempotency-Key`、`Content-Type: application/json-patch+json` | 版本条件和响应同全量更新。向当前快照应用 JSON Patch。 |

`HttpPatchAdapter` 用 `GET` 加载完整快照，首次创建用 `PUT`，后续保存仅发送相对
最近已确认快照的 JSON Patch（`add`、`remove`、`replace`）。空补丁不发请求。
数组长度改变时替换该数组，等长数组可按索引更新。远端版本通知触发重载时仍用
`GET`。现有只实现 `PUT` 的宿主可以继续使用 `HttpSnapshotAdapter`。

服务端应原子地校验版本、保存场景并记录提交结果。对于同一项目中已成功的
`Idempotency-Key`，在检查版本条件前先核对重试的请求内容和基准版本，再返回原提交
的版本。每次成功的新提交都应获得新的版本。`loadSceneSyncState` 会用原提交 ID 重
试结果未确认的请求。

示例接口在缺少版本条件时返回 `428`。重复使用提交 ID 且请求内容或基准版本不同则返
回 `409`。

跨域部署时，在 CORS 配置中暴露响应头 `ETag`，并允许 `PUT`、`PATCH` 及请求头
`Content-Type`、`If-Match`、`If-None-Match`、`Idempotency-Key`。

版本冲突通过 `onError` 上报 `SceneRevisionConflictError`（`cause`）。待保存编辑
留在当前会话，宿主可据此提示用户处理冲突。

自定义 `SceneSyncAdapter` 时，`load()` 在场景尚未创建时返回 `null`，`commit()`
和 `commitPatch()` 在远端保存成功后返回新版本。适配器可用 `SceneCommitRejectedError` 表示服务端已明
确拒绝提交，版本冲突使用其子类 `SceneRevisionConflictError`。

示例启用内置接口时，也通过 `SceneSyncAdapter.subscribe` 连接同源 WebSocket
`/api/scene/revisions`。保存继续走 HTTP。新快照写入成功后，服务端发送包含 ETag
的通知，格式为 `{revision, clientId?}`。`clientId` 来自保存请求的
`X-Scene-Client-Id`，用于识别本标签页的提交。幂等重试和拒绝的提交均不会广播。

连接建立时，服务端会发送当前已保存版本，便于检查断线期间是否有更新。其他标签页保
存后，示例会先 flush 本页尾部保存，再判断是否有未保存编辑：空闲页自动通过 HTTP
重新加载最新快照并重建场景，顶栏短暂显示「场景已更新」；有未保存编辑（提交在途/
失败，或拖拽中的临时事务）时只显示「场景有新版本，当前编辑未保存，未自动覆盖」，
不替换当前场景。宿主也可以用自己的 WebSocket 或 SSE 实现 `subscribe`。

#### 接入已有场景服务

对于 DreamLoom 这类按场景保存快照和整数 `revision` 的宿主，可在现有接口上增加
`PATCH`，并将版本作为强 ETag 返回（例如 `"17"`）。写入时在同一数据库事务内，
按场景检查幂等记录和基准版本、应用补丁、校验完整场景，再用版本条件更新快照和
`revision`，一并写入幂等记录。通知在事务成功后发送。读取权限和写入权限由宿主
校验。前端在挂载前调用 `loadSceneSyncState(new HttpPatchAdapter(sceneUrl))`，
用返回值作为 `useWorkbench` 的 `state`，并设置 `sync: false`。已有保存状态和
冲突提示可通过 `flushState()` 和 `onError` 接线。

## 6. 协作

**模块只含客户端**。`sync: {serverUrl}` 经 theatre.init 透传给 studio 的
SyncStore,由它连你的服务端:

```tsx
useWorkbench({
  project: 'Space',
  sync: {serverUrl: 'ws://localhost:3000'}, // 缺省 false = 关
})
```

**断线是软失败**:serverUrl 不可达时页面照常可用(本地编辑不受影响), console 会有
重连警告——这是预期行为,不是接入错误。

### 服务端配方(参考实现)

客户端协议是 **tRPC-over-WebSocket**,不建议用非 tRPC 重写。服务端 =
`@dreamerbird/saaz` + `@trpc/server` 的 WS 适配器,照 `packages/sync-server/src`
抄。六个路由:

| 路由                                | 类型         | 作用           |
| ----------------------------------- | ------------ | -------------- |
| `saaz_applyUpdates`                 | mutation     | 应用文档增量   |
| `saaz_updatePresence`               | mutation     | 更新在线状态   |
| `saaz_closePeer`                    | mutation     | 关闭 peer      |
| `saaz_getUpdatesSinceClock`         | query        | 按时钟拉增量   |
| `saaz_getLastIncorporatedPeerClock` | query        | 查询 peer 时钟 |
| `saaz_subscribe`                    | subscription | 订阅变更推送   |

```ts
// server.ts —— 精简骨架,与 packages/sync-server/src 同构
// npm i @dreamerbird/saaz @trpc/server ws zod superjson
import http from 'http'
import {WebSocketServer} from 'ws'
import {applyWSSHandler} from '@trpc/server/adapters/ws'
import {initTRPC} from '@trpc/server'
import {observable} from '@trpc/server/observable'
import {z} from 'zod'
import superjson from 'superjson'
import {SaazBack, BackMemoryAdapter} from '@dreamerbird/saaz'
import {schema} from './schema' // 整文件照抄 packages/sync-server/src/state/schema.ts

const t = initTRPC.create({transformer: superjson})
const studioAuth = z.object({accessToken: z.string()}).optional()
const dbInput = z.object({dbName: z.string(), opts: z.any(), studioAuth})
const peerInput = z.object({
  dbName: z.string(),
  opts: z.object({peerId: z.string()}),
  studioAuth,
})

const backs: Record<string, SaazBack> = {}
function getSaazBack(dbName: string): SaazBack {
  // BackMemoryAdapter 重启即清;生产换持久化 adapter(Saaz 还有 BackIDBAdapter 可参)
  return (backs[dbName] ??= new SaazBack({
    dbName,
    schema,
    storageAdapter: new BackMemoryAdapter(),
  }))
}

const projectState = t.router({
  saaz_applyUpdates: t.procedure
    .input(dbInput)
    .mutation(({input}) => getSaazBack(input.dbName).applyUpdates(input.opts)),
  saaz_updatePresence: t.procedure
    .input(dbInput)
    .mutation(({input}) =>
      getSaazBack(input.dbName).updatePresence(input.opts),
    ),
  saaz_closePeer: t.procedure
    .input(peerInput)
    .mutation(({input}) => getSaazBack(input.dbName).closePeer(input.opts)),
  saaz_getUpdatesSinceClock: t.procedure
    .input(dbInput)
    .query(({input}) =>
      getSaazBack(input.dbName).getUpdatesSinceClock(input.opts),
    ),
  saaz_getLastIncorporatedPeerClock: t.procedure
    .input(peerInput)
    .query(({input}) =>
      getSaazBack(input.dbName).getLastIncorporatedPeerClock(input.opts),
    ),
  saaz_subscribe: t.procedure.input(dbInput).subscription(({input}) =>
    observable<unknown>((emit) => {
      const p = getSaazBack(input.dbName).subscribe(input.opts, (s) =>
        emit.next(s),
      )
      return () => void p.then((unsub) => unsub())
    }),
  ),
})

const appRouter = t.router({projectState})

const server = http.createServer((_req, res) => {
  res.writeHead(200, {'Content-Type': 'text/plain'})
  res.end('sync server')
})
const wss = new WebSocketServer({server})
const handler = applyWSSHandler({
  wss,
  router: appRouter,
  createContext: () => Promise.resolve({}),
})
server.listen(3000, () => console.log('sync server: ws://localhost:3000'))
process.on('SIGTERM', () => {
  handler.broadcastReconnectNotification()
  wss.close()
  server.close()
})
```

两点边界:

- **验权**:上面骨架是直通版(等于参考实现的 `AUTH_DISABLED=true` 模式)。生产把
  `studioAuth` 换成你的会话验权(参考实现里 `ctx.requireValidSession` 的位置)。
- **资产库不过 sync**:sync 只同步场景文档增量 + presence;模型/姿势数据的一致性
  是**存储服务**的职责(§3 的统一数据源天然解决「A 导入的模型 B 看不
  见」)。monorepo 里联调可直接跑现成服务:`pnpm sync-server`。

## 7. 约束(接入前必读)

- **单页单实例**。根源在 studio 全局单例(页级覆盖层 + 进程级实例):同页第二个
  `useWorkbench` 不占位、直接 `error`(错误信息写明原因)。需要多场景就走路由切
  换,挂载即初始化、卸载即清理,重挂幂等。
- **嵌入单位 = 整页/整路由**。studio 覆盖层 `position: fixed` 铺满视口 (挂
  document.body,shadow DOM),「嵌进页面局部区域」不是支持形态——局部容器装不下编辑
  器的面板体系。
- **z-index 层级地图**(宿主自己的全局浮层请避开这几档;按代码实测):

  | 层         | 谁                                  | 能否调             |
  | ---------- | ----------------------------------- | ------------------ |
  | 100        | studio 覆盖层(大纲/属性面板/时间轴) | 否(studio 体系)    |
  | 1000(基准) | 模块停靠框(模型库/姿势库等)         | 能:`ui.zIndexBase` |
  | 15         | 姿势模式条(画布内横条)              | 否(模块内部体系)   |
  | 10         | 模块顶栏                            | 否(模块内部体系)   |

  注意:顶栏与姿势模式条本体都在 studio 覆盖层(100)**之下**,并非盖在studio 之上;
  它俩按钮的 tooltip 气泡用 10000——那仅是气泡自身的层级, 不代表这两条栏。宿主全
  局浮层建议用 10 以下的档(如顶栏 5);要盖过编辑器全貌属于特例,自行评估与上面几档
  的相对关系。

- **i18n 嵌套**:宿主树已包 studio 的 `I18nProvider`
  (`@dreamerbird/workbench/i18n`)→ 模块检测后原样渲染,**语言以宿主为准**,
  `ui.locale` 不生效;宿主没包 → 模块自包一层并应用 `ui.locale`。两种方式均可用
  `setWorkbenchLocale()` 更新共享词典语言。模块词条 key 一律 `pg.` 前
  缀;`registerMessages` 是合并语义,宿主可后注册**覆盖同名 key** 做品牌定制:

  ```ts
  import {registerMessages} from '@dreamerbird/workbench/i18n'
  registerMessages('zh-CN', {'pg.toolbar.addModel': '添加角色'})
  ```

- **config 首帧锁定**。`useWorkbench` 在首帧读取配置。宿主可通过 `closeScene()`
  关闭宿主管理的场景并释放启动配置，再以新的场景 ID 和快照挂载编辑器。普通卸载后，
  模块复用首次启动配置。如需更换配置，可在所有消费者卸载后调用 `resetWorkbench()`。

## 8. 排错

- **导入/保存姿势/删除入口整个消失了?** 先看 `storage`:只有 `storage: false` 会
  进入**纯查看器模式**(模块内即「无可写源」状态),这些入口是**整体隐藏**(不是置
  灰)——预期行为。完全省略 `storage` 走的是内置 IndexedDB 可写源,入口都在。
- **保存/导出错想进自己的提示组件?** 配顶层 `onError`:库存储与启动清理错误
  (`source: 'library'`)带 `LibraryError` 六码,视频导出错误(`source: 'export'`)
  当前为 `unknown`;`message` 可直接展示。不传时保持旧行为——库存储按原路径静默或
  console 留痕,导出用浏览器 `alert`。
- **`seed-*` id 前缀的条目写不进/读不出?** `seed-pose-*` / `seed-model-*` 是内置
  目录专属前缀,可写源返回它们会被聚合层拒绝(conflict)。旧浏览器里历史播种留下的
  `seed-*` 条目,模块启动时会静默清理一次(仅内置 IDB缺省库名分支)。
- **baseUrl 404 的表象**:模型库卡片空白、预览图裂,网络面板里 `models/...` 或
  `poseThumbs/...` 404。多数是 CDN 拷贝不全(少了 `models/`、`poseThumbs/` 子目
  录)或路径段拼错;模块是**纯拼接、不探测** 的,配错不会启动期报错,只在使用时显
  形。
- **导入 Draco 压缩的 GLB 卡住,网络面板 `/draco/draco_wasm_wrapper.js` 404**: 解
  码器 wasm 按页面 origin 的 `/draco/` 路径加载,宿主必须把解码器文件伺服在该路径
  下(5 个文件:3 个来自 `three/examples/jsm/libs/draco/gltf/`,2 个
  `_gltf.wasm`/encoder 来自 `draco3dgltf` 包;现成的一份在
  `examples/playground/public/draco/`——Vite 宿主放 `public/draco/` 即可,
  构建会原样拷贝)。未压缩的 GLB 不触发该加载,所以问题只在导入压缩模型时显形。
- **旧浏览器出现两个 Y Bot?** 2026-10-10 前用过旧版(播种制)的浏览器, 模型库可能
  同时有「旧播种 Y Bot」和「内置目录 Y Bot」。这是刻意保留: 旧播种是浏览器内
  FBX→GLB 转换的非确定性产物,内容哈希与出货文件不同, 内容寻址下视为另一份资产;旧
  场景对它的引用不受影响,两边都能用。新用户只见目录里的一个。无需处理。
- **想直接组合内置 IndexedDB 实现?** `IndexedDBBackend` 类同样从包根导出
  (`new IndexedDBBackend({dbName})`),与 `storage: {namespace}` 简写用的是同一实
  现;存储类型族(`WritableLibrarySource`、`LibraryEntry`、`LibraryError` 等) 全部
  从包根导出,`@dreamerbird/workbench/contract-tests` 子路径导出稳定。

## 9. Agent JS API(浏览器命令面)

除了编辑器 UI,模块还暴露一个稳定的浏览器 JS 命令面,供页内自动化与 Agent 驱动场
景:18 个命名空间、71 条命令
(`scene / objects / models / assets / poses / animations / cameras / anchors / paths / sequence / keyframes / history / view / ui / project / exports / jobs`)。

```ts
const {ready, sceneProps, api} = useWorkbench({project: 'Space'})
// ...
await api.ready
const snapshot = await api.scene.getSnapshot()
await api.objects.update({
  objectId: 'model:Y Bot',
  props: {position: {x: 2, y: 0, z: -1}},
  expectedRevision: snapshot.revision,
})
```

要点速记(细节、完整签名与错误码见
[Agent JS API 专项指南](./studio-agent-js-api.md)):

- `api` 是模块级单例,hook 首帧即返回同一对象;`api.ready` 在 project + studio +
  Scene Runtime 就位后兑现,命令调用也会自动等它。
- `objects.update` 只写静态属性(已建轨报 `INVALID_STATE`);做动画显式走
  `keyframes.set`。
- 项目写命令可选 `expectedRevision` 乐观并发,冲突返回 `REVISION_CONFLICT` 且不执
  行写入。
- `models.create` / `cameras.create` / `anchors.create` 等到对象**挂载完成**才返
  回; `assets.importModel` / `exports.startVideo` 返回任务句柄,用 `jobs.get` 轮
  询、 `jobs.cancel` 取消。
- 资产操作不可 undo;`history.undo`/`redo` 只管 DreamBird 项目状态。
- 默认不挂 window 全局;`agent: {exposeGlobal: true}` 时场景 ready 后挂载
  `window.__workbenchApi`,dispose 时删除。
- 外部进程(宿主导航之外的 Agent)走本机 HTTP 桥接:`agent.bridge` 给出桥接的WS 命
  令通道地址(`url`)、Bearer token 与文件传输地址(`httpUrl`),页面才会连接;桥接进
  程的启动、鉴权、CORS、文件与任务语义见
  [Agent HTTP 桥接部署指南](./studio-agent-http.md)。

## P1 本地会话预览

一个页面仍只挂载一个可编辑 Workbench。宿主可同时打开多个独立的只读观察会话。观察会话保存自己的视角、时间、选区和工具数据，由宿主决定如何显示。它不会创建第二个 WebGL 视口，也不会控制主编辑器的摄像机或播放头。

### 观察工作台已经提交的修改

在 `useWorkbench` 的 `ready` 为真时，或在 `createWorkbench` 返回并且项目已就绪后调用。桌面宿主在 `openScene` 后通过 `await desktop.openObserver(actorId)` 取得同一接口。

```ts
const review = workbench.openObserver('reviewer')
review.view.update({
  camera: {position: [3, 2, 4], target: [0, 0, 0]},
  playhead: 1.5,
  selection: [],
  tool: 'select',
  precision: 2,
})
const stop = review.subscribe(revision => {
  const {state} = review.snapshot()
  console.log(revision, state, review.view.getSnapshot())
})
// 宿主面板关闭时
stop()
review.close()
```

- `actorId` 由可信宿主提供，同一人可以有多个不同的 `sessionId`。会话 ID 不能代替认证凭证。只将观察句柄交给观察者。
- `view.subscribe` 监听个人状态。`brush`、`cageVisible`、`precision` 和 `gesture` 也只属于本会话。用 `gesture: null` 取消本地手势。视图数据使用有限数值和普通 JSON 数据。
- `subscribe` 监听本地已提交工程，包含撤销和外部载入，排除临时拖动。读取的 `state` 为副本。这里的 revision 仅用于识别观察流变化，重新连接可能跳号。它与 Agent revision、存储版本和 HTTP ETag 各自独立。
- 关闭最后一个观察者会解除订阅。卸载后原句柄失效。打开工程不会迁移或重写 M31-A 内嵌几何。

### 只观察宿主确认的保存

当持久化需要节流、重试或可能失败时，使用适配器的观察句柄。它按保存批次更新。已有远程同步的项目继续使用原有适配器。

```ts
import {createLocalSceneSync, loadSceneSyncState} from '@dreamerbird/workbench'

const local = createLocalSceneSync(initialState, 'artist')
const state = await loadSceneSyncState(local.adapter, {throttleMs: 0})
// 将 state 作为 WorkbenchConfig.state 传入唯一可写实例。
const viewer = local.openObserver('reviewer')
const stop = viewer.subscribe(() => console.log(viewer.snapshot()))
// 工作台完成 flushState 并退出后
stop()
viewer.close()
local.dispose()
```

默认确认点为内存提交。可传第三个参数 `persist(entry)`。宿主必须按场景、会话、作者及委托人和提交 ID 去重，在同一事务中校验版本并保存场景、版本与回执。成功返回 `COMMITTED`，明确失败返回 `REJECTED`，结果不明返回 `UNKNOWN`。异常同样按结果不明处理。适配器仅供可信编辑端写入完整 JSON 工程，其他会话仅观察。不要把它作为对外写入接口。

### 本地命令与回执

需要在同一进程验证语义命令时，宿主可直接创建 `createSceneWorkspace<T, Op>`。每个实例管理一个场景，使用同一条提交队列。宿主的同步 `apply` 在副本上校验目标、引用和输入，返回新状态、读取与写入的资源 ID，或明确的失败原因。避免在 apply 内产生外部副作用。

```ts
import {createSceneWorkspace} from '@dreamerbird/workbench'

const workspace = createSceneWorkspace<{width: number}, number>({
  initial: {width: 1},
  apply(draft, width) {
    if (!Number.isFinite(width) || width <= 0)
      return {status: 'REJECTED', reason: 'width'}
    draft.width = width
    return {state: draft, reads: ['wall'], writes: ['wall']}
  },
})
const artist = workspace.openSession({actorId: 'artist'})
const request = {
  commitId: crypto.randomUUID(),
  baseRevision: artist.snapshot().revision,
  operation: 2,
}
const result = await artist.commit(request)
if (result.status === 'COMMITTED') {
  await artist.undo({
    commitId: crypto.randomUUID(),
    baseRevision: result.revision,
    undoOf: request.commitId,
  })
}
artist.close()
workspace.dispose()
```

`openSession` 只供可信宿主分配写权限，可传 `delegatorId` 或 `readOnly`，用 `isActive` 复核会话资格。普通观察者使用 `openObserver`。提交用完整场景版本串行校验。读取 `history()` 可核对前后状态、读写版本、作者和回执。撤销只允许当前会话撤销仍处于历史末尾的原始提交，使用新的提交 ID。

| 结果 | 调用方处理 |
| --- | --- |
| COMMITTED | 读取回执。旧回执不代表当前版本 |
| CONFLICT | 保留草稿，读取最新场景后重新规划 |
| LOCKED | 存在未决提交，等待其结果明确 |
| INVALID_REFERENCE | 修复目标或依赖，重新提交 |
| PERMISSION_DENIED | 停止写入，交由宿主重新检查授权 |
| REJECTED | 检查输入、提交 ID 或存储错误 |
| UNKNOWN | 先查 receipt(commitId)，在原会话中用原 ID、基线和载荷重试 |

P1 的历史与回执在内存中保存完整快照，适合有限时长的本地验证。未决写入须在关闭前解决，关闭不会撤回已发给持久化层的请求。跨会话恢复、跨浏览器同步和个人选择性撤销仍按后续计划实施。

### 静态几何与缓存

`observer.geometry.resolve(placementId)` 接收原生对象的 `procedural.uid`，返回资源与来源 ID、控制文档、几何代次、修改器参数及输出版本和关联读取依赖。旧工程按放置身份区分资源。相同来源不自动视作实例。无效引用可捕获 `GeometryReferenceError`。

`geometry.evaluate(placementId, kernelVersion, build)` 由可信宿主提供求值函数。相同资源、输入版本、精度和内核版本共享结果。不同求值实现应使用不同版本标识。返回的句柄由缓存负责释放。清空缓存、更改精度或关闭会话后应丢弃旧引用。异步结果失效时返回 undefined。`geometry.pick(placementId, handle, face)` 仅接受当前句柄和唯一的控制面映射。此处验证静态输入及异步生命周期，动画逐帧求值与细分显示留待后续阶段。

## P2 本地人机协作预览

适用于同一个页面内的一名用户和一个受委托的 Agent。宿主先验证当前用户、场景和委托范围，为该场景创建一个协调器，在创建工作台时把 `shared.state` 作为唯一保存通道。不要同时启用自动接管、可写 HTTP Bridge、其他同步适配器或第二个写入标签页。

```ts
import {createLocalCoediting, createLocalJournal, createWorkbench} from '@dreamerbird/workbench'

const shared = createLocalCoediting({
  actorId: userId,
  ...createLocalJournal(localStorage, JSON.stringify(['p2', userId, sceneId]), initialState),
})
const editor = await createWorkbench({
  project: sceneId, state: shared.state, modeling: {enabled: true},
})
// 挂载视口并等工程就绪后。React 宿主也可使用 ready 的 useWorkbench 句柄。
const agent = shared.openAgent('assistant', editor)
const {targets, revision} = agent.observe()
const target = targets.find(item => item.uid === requestedUid)
if (target) {
  const request = {
    uid: target.uid, baseRevision: revision, commitId: crypto.randomUUID(),
    position: [3, 0, 0] as [number, number, number],
  }
  const result = await agent.move(request)
  // 同一意图也可使用以下 Pipe 形式。相同 ID 和参数重试只返回原回执。
  // await agent.pipe({...request, source: 'target | position(3, 0, 0)'})
  console.log(result)
}
```

- 只向 Agent 暴露委托句柄。它提供 `capabilities()`、`observe()`、独立的 `view`、`subscribe`、`move`、`pipe`、`receipt` 和 `close`。同进程接口需要可信宿主，不隔离任意 JavaScript。不要把工作台、完整协调器或令牌交给模型。桌面异步控制器只能查询编辑状态，示例写入需要同步句柄。
- 使用同一次观察返回的工程副本、目标列表和版本。需要图像时由宿主从这份副本渲染。观察和推理期间可以继续编辑。仅允许有稳定 UID 的独立静态盒体和轮廓挤出体设置绝对位置，单位为米。Pipe 的固定别名 `target` 由请求中的 UID 绑定。动画、关联依赖、网格、未知数据、无稳定 ID 的资产不开放移动。
- 输入、拖动、编辑模式、只读接管、未保存修改和预览会阻止写入。页面其他输入框也可能触发保护。收到 LOCKED 后等待用户完成，再观察。CONFLICT 表示观察已过期，需要重新决定操作。INVALID_REFERENCE、PERMISSION_DENIED 或 REJECTED 不应自动重试。
- COMMITTED 表示状态、版本和回执都已保存。UNKNOWN 时查询 `agent.receipt(commitId)`，未确认只能原样重试。若返回 `reload-confirmed-scene`，或未决委托中断使 `shared.needsReload()` 为真，先保留本地草稿，再从日志恢复已确认版本，禁止用旧页面覆盖。接收外部位置会清空该项目的本地撤销历史，个人跨提交撤销留待 P6。
- 慢速检查放在可选的 `prepare` 中，不得在此写入或持锁。最终 `persist` 和 `lookup` 是同步本地接口。后者仅在确认未落盘时返回 undefined，读取失败应抛错。示例每次用一次 setItem 保存完整工程与本轮回执，重开按新会话从版本 0 起步。存储容量、历史内存和主线程耗时限制了适用规模。没有跨窗口互斥和网络恢复保证。
- 在所有未决请求结束后调用 `agent.close()` 即可停止委托，人仍可编辑。切换工程或卸载前先 `await editor.flushState()`，关闭工作台后调用 `shared.dispose()`。退出试验时使用日志的 initial 作为原宿主初始工程，移除协作配置。原工程 JSON 不增加协作字段。

## P3 双客户端协作

每个浏览器挂载一个独立工作台。共享模式需宿主支持版本比较、权限校验和持久化回执。使用独立 ESM 入口，无需在服务器加载 React 或 Three.js。

```ts
import {createRemoteScene, submitRemotePosition} from '@dreamerbird/workbench/collaboration'

// initial 来自已授权的 GET 响应中的 scene，包含 state 和 revision。
// 工作台使用 state.initialState 载入 initial.state，不注册整场景保存回调。
await editor.setReadOnly(true)
const client = createRemoteScene({
  url: sceneUrl,
  initial,
  isBusy: () => formHasDraft() || editor.hasTemporaryChanges(),
  apply: state => editor.applySceneState(state),
  onChange: renderPositionBar,
})
renderPositionBar(client.status())
const stop = subscribeToRevision(sceneUrl, revision => {
  if (revision > client.status().revision) void client.refresh()
})
// 在用户开始输入时记录目标和版本，在提交时仍使用原值。
const {revision, targets} = client.status()
const target = targets.find(item => item.uid === selectedUid)
if (target) {
  await client.move(target.uid, [1, 2, 3], revision)
  // 或在已授权的宿主中调用
  // await submitRemotePosition(client, {uid: target.uid, baseRevision: revision,
  //   source: 'target | position(1, 2, 3)'})
  renderPositionBar(client.status())
}
// 离开场景前处理未决草稿，然后释放通知和定时器。
stop()
client.close()
```

只允许经过验证的静态绝对位置提交。服务端必须从数据库的当前工程调用 `moveStaticTarget(state, uid, position)`，拒绝无法识别的引用。禁止将客户端提交的替换快照作为权威数据。服务端必须对所有旧写入口执行相同的模式与权限保护。DreamLoom 共享期间关闭 Agent 接管。上述 Pipe 入口不提供凭证或额外授权。

| 接口 | 约定 |
| --- | --- |
| GET sceneUrl | 返回 `{scene: {state, revision}, collaboration: true}`。模式关闭时返回 false |
| HEAD sceneUrl | 返回带双引号的版本 ETag。默认每 5 秒检查一次，发生变更时再获取快照 |
| POST sceneUrl/moves | If-Match 为原版本 ETag，Idempotency-Key 为该次意图的固定键，正文为 sessionId、uid、position。成功返回 `{revision}` |
| 事件通知 | 宿主调用 refresh。恢复连接同样主动比对版本，无需重载编辑器 |

提交返回的 Promise 结束仅表示本次尝试结束。通过 `status()` 或 `onChange` 区分 ready、saving、offline、pending、conflict、denied、disabled 和 rejected。断线保留当前页面的草稿，重连以原键、原版本和原载荷重试，再追赶最新场景。409 或 412 停止自动提交。由用户明确选择 `discard()` 放弃草稿并重新观察，已落盘的请求不会被撤销。401、403 和 404 均停止写入。关闭页面不会持久化草稿。

远程应用建立本地撤销边界，不产生保存回写。仍按整场景版本串行提交，不能自动合并不同对象的改动。多人拓扑编辑和个人协作撤销未开放。

## 资源级共享场景

浏览器使用协议 4 客户端加入场景，再初始化 Workbench 并接入协作控制器。共享场景的写入从协议提交，配置使用
`sync: false` 和权威快照作为
`state.initialState`。省略本地整场景保存回调，关闭可写 Agent
Bridge 和其他旧写入入口。资产库可按宿主的独立授权加载，示例使用
`storage: false`。

在进入编辑器路由前建立客户端。

```ts
import {
  createSharedClient,
  sharedHttp,
} from '@dreamerbird/workbench/collaboration'

export async function joinSharedScene(url: string, token: string) {
  const client = createSharedClient({transport: sharedHttp(url, token)})
  const joined = await client.join()
  const snapshot = client.view().snapshot
  if (!joined.ok || !snapshot) {
    await client.close()
    throw new Error(joined.ok ? '共享场景缺少快照' : joined.message)
  }
  return {client, snapshot}
}
```

将返回的 `snapshot.state` 传给
`useWorkbench({project: sceneId, state: {initialState}, sync: false, storage: false})`。当句柄的
`ready` 为真时，调用 `connectSharedWorkbench(studio, client)`，连接成功后渲染
`<WorkbenchViewport {...studio.sceneProps} collaboration={connection} />`。出错时关闭客户端，切换场景或卸载时关闭
`connection`。关闭前核对未决提交。完整 React 生命周期见
[Playground 共享路由](../../examples/playground/src/main.tsx)。

共享工程加载时启用写保护，已有 API 查询仍可使用。编辑受支持的静态物体可用视口 Gizmo、变换快捷键和属性面板。选择物体只广播临时选区，开始编辑时才申请租约。多选支持移动，旋转和缩放限单选。按 Esc 取消预览并释放租约。远程提交会更新权威快照，本地选区、观察视角和播放位置独立于协作提交。

协作工具栏显示连接和事务状态，可切换协作者提示。视口显示远程选区及编辑状态，冲突或断线时保留本页草稿信息，未确认提交先核对回执。Ctrl/Cmd+Z 撤销当前作者的可逆共享事务，Ctrl/Cmd+Shift+Z 重做。关联资源已被其他作者编辑时会提示冲突。

复杂网格、姿势及动画操作可从专用协作客户端通过 Pipe 提交。支持范围见[协作 SDK](./collaboration-sdk.md#协作操作范围)。鉴权、协议与持久化见[宿主接入](./collaboration-host-integration.md)，独立 Agent 示例见[无头协作](./headless-collaboration.md)。
