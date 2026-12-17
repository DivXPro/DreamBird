# Workbench Agent JS API(浏览器命令面)

> 面向宿主应用与页内自动化(Agent)开发者。`@dreamerbird/workbench` 除了嵌入
> 编辑器 UI(见 [workbench-embedding.md](./workbench-embedding.md)),还暴露
> 一个稳定的浏览器 JS 命令面，包括 `scene / selection / objects / models /
> primitives / modeling / pipe / materials / assets / poses / animations / animationStrips /
> actions / characterPaths / characterPathClips / collections / geometry / cameras / anchors / paths / sequence / keyframes / history /
> view / ui / project / exports / jobs`。
>
> 升级已有宿主请参考[迁移指南](../../MIGRATION.md)。命令面有契约覆盖测试
> (`packages/workbench/src/scene/agent/contractCoverage.test.ts`)兜底,缺少或多出
> 命令都会失败。

## 1. 拿到 api:首帧稳定的门面

`useWorkbench` 返回的句柄上带 `api` 字段:

```tsx
import {useWorkbench, WorkbenchViewport} from '@dreamerbird/workbench'

export function CameraPage() {
  const {ready, error, sceneProps, api} = useWorkbench({project: 'Space'})
  if (error) return <div>加载失败:{error.message}</div>
  if (!ready) return null
  return <WorkbenchViewport {...sceneProps} />
}
```

`api` 是**模块级单例,首帧即稳定**:hook 首帧与后续每次 render 返回的都是同一个
对象,可以安全地放进 `useEffect` 依赖、存进 ref 或模块级变量,不存在「换了一个
api 对象」的订阅漂移。它的内部会话会随场景挂载/卸载换代(见 §9),但门面身份不变。

## 2. 就绪:await api.ready

`api.ready` 是一个 promise,在 **project + studio + Scene Runtime**(WorkbenchViewport
绑定完整 handlers)全部就位后兑现。命令调用内部也会先等 ready,所以两种写法都行:

```ts
// 显式等待:适合在调用前做一次性初始化
await api.ready

// 直接调用:场景未就绪时调用自动挂起,ready 后继续执行
const snapshot = await api.scene.getSnapshot()
```

场景还没挂载时调用会挂起而不是报错;组件卸载(会话拆解)后,挂起与在途的调用统一
以 `API_DISPOSED` 拒绝;重挂过程中的竞态窗口会收到 `retryable: true` 的
`API_NOT_READY`,直接重试即可(见 §9)。

## 3. 查询快照:scene.getSnapshot 与 revision

```ts
import type {SceneSnapshot} from '@dreamerbird/workbench'

const snapshot: SceneSnapshot = await api.scene.getSnapshot()
// snapshot.revision —— 当前会话内单调递增的项目版本
// snapshot.objects  —— 带类型对象清单:[{id, kind, key, props, mounted}, ...]
for (const object of snapshot.objects) {
  console.log(object.id, object.mounted ? object.props : '(未挂载)')
}
```

场景对象使用带类型稳定 ID:`model:<key>` / `camera:<key>` / `anchor:<key>` /
`path:<key>`(类型不匹配返回 `INVALID_ID_KIND`,不存在返回 `OBJECT_NOT_FOUND`)。
逐对象读取用 `api.objects.list()` / `api.objects.get({objectId})`,选择状态用
`api.selection.get()`。

`revision` 只在**当前浏览器场景会话**内有效:页面重载或场景重挂后从 1 重计,不得
复用旧会话的 revision。

### 检查当前交互状态

先用 `api.describe().commands` 确认宿主支持 `context.inspect`。查询不改变选择、项目版本或撤销历史。

```ts
const {mode, region, tool, selectionCount, operators, busy} =
  await api.context.inspect()
```

`mode` 和 `region` 表示当前模式和区域，`tool` 为活动工具标识，空闲时为 `null`。`selectionCount` 是当前上下文的选择数。对象 ID 另用 `selection.get()` 查询。`operators` 列出当前可用的编辑器操作标识。自动化应继续调用对应的领域命令。

当 `busy` 为真时，进行中的交互预览会阻止项目或会话写入，调用抛出 `INVALID_STATE`。等待用户结束预览，重新检查上下文和项目快照，再决定是否提交。选择与模式可独立于项目版本变化。 编辑模式本身不表示 busy：动作和姿态手势完成后即提交并可撤销，Esc 取消正在进行的手势。F9 调整最近适用的建模操作时，先确认或取消再写入场景。Agent 姿态会话仍使用独立的提交与取消流程。脚本可在首句用 [`require_context`](scene-pipe.zh-CN.md#检查交互条件) 声明前提。

## 4. 静态更新与关键帧的区别

这是命令面最容易踩的一条分界线:

- `objects.update` 只修改**静态属性**——对象当前求值属性的基线值,不产生动画轨道:

```ts
await api.objects.update({
  objectId: 'model:Y Bot',
  props: {position: {x: 2, y: 0, z: -1}},
})
```

  `props` 是顶层属性 patch;compound 属性(如 `position`)必须提供完整有效值,不做
  任意深层合并。**如果该属性已经建轨(有序列轨道),静态更新返回 `INVALID_STATE`**
  ——此时值由时间轴驱动,改静态值没有意义。

- 用 `keyframes.set` 给单个属性写入关键帧。位置需要分别指定 X、Y 或 Z 分量。下例只修改 X 轴。

```ts
// 首次建轨与写值合并为一步(历史里也只呈现一步)
await api.keyframes.set({
  objectId: 'model:Y Bot',
  propPath: ['position', 'x'],
  at: 0,
  value: 2,
  snap: true, // 可选:吸附到网格
})
```

姿势、手势和路径绑定的普通命令(`poses.apply`、`cameras.bindPath` 等)同样
默认写静态值。使用 `keyframes.set` 为这些属性添加关键帧。
使用 `animationStrips.*` 为时间轴上的动作建轨并插入片段。
`animations.apply` 用于旧场景的对象级动作。

## 5. 乐观并发:expectedRevision 与 REVISION_CONFLICT

所有项目写命令(`objects.update`、`objects.delete`、`models.create`、
`keyframes.set` 等)都可选接受 `expectedRevision`——你读取场景时的 revision。
不匹配时**不执行写入**,返回 `REVISION_CONFLICT`:

```ts
import {AgentApiError} from '@dreamerbird/workbench'

const snapshot = await api.scene.getSnapshot()
try {
  await api.objects.update({
    objectId: 'model:Y Bot',
    props: {position: {x: 3, y: 0, z: 0}},
    expectedRevision: snapshot.revision,
  })
} catch (error) {
  if (error instanceof AgentApiError && error.code === 'REVISION_CONFLICT') {
    // 场景在你读取后已被改动:重新取快照,基于新 revision 再试
  } else {
    throw error
  }
}
```

资产和会话命令不使用项目 revision 伪装并发保护(资产的并发一致性是存储层的职责)。

## 6. 完成阶段:模型挂载等待

写命令声明自己的完成阶段(`completion`),**到达该阶段后才返回成功**:

| 阶段        | 含义                               | 例子                                          |
| ----------- | ---------------------------------- | --------------------------------------------- |
| `committed` | 项目数据已提交(Theatre 事务落盘)   | `objects.update`、`keyframes.set`             |
| `mounted`   | React/Three 对象已挂载             | `models.create`、`cameras.create`、`anchors.create` |
| `loaded`    | 资源(动画/姿势/模型文件)已加载     | `assets.importModel`(任务)                    |

实际意义:`models.create` 返回时对象**真的挂上了**,可以立刻对它调
`cameras.setActive`、`poses.apply` 等后续命令,不需要自己轮询「出现了没」:

```ts
const {objectId} = await api.models.create({
  assetId: entry.id, // 来自 api.assets.list() 的模型条目
  position: {x: 0, y: 0, z: 0},
})
// 此处模型已挂载完成(completion: mounted)
await api.poses.apply({objectId, assetId: poseEntry.id})
```

`api.describe()` 返回的每条命令元数据里都带 `completion` 字段,自动化代码可以按
它判断「这条命令返回到哪一步」。

## 7. 资产操作不可撤销

`history.undo` / `history.redo` 只覆盖 **DreamBird 项目状态**(对象、属性、关键帧、
路径、相机绑定等)。资产条目(`assets.importModel` / `rename` / `delete`)和
`poses.saveCurrent` 不属于 undo 体系,`undoable: 'none'`:

```ts
// 项目内操作:可撤销
await api.objects.delete({objectId: 'model:Y Bot'})
await api.history.undo()

// 资产操作:不可撤销,删了就是删了
await api.assets.delete({assetId: 'asset-1'})
```

同理,`project.exportState()` 只导出 DreamBird 项目存档,**不含**资产、活动相机、
相机视图、编辑会话或导出任务;需要完整工作区恢复时,项目存档与资产一致性要分别处理。

## 8. 长任务:jobs.get / jobs.cancel

无法在请求周期内完成的操作返回任务句柄,`{jobId}` 不等于成功:

```ts
import type {JobSnapshot} from '@dreamerbird/workbench'
import type {VideoExportResult} from '@dreamerbird/workbench'

const {jobId} = await api.exports.startVideo() // 缺省用当前活动相机

let job: JobSnapshot = await api.jobs.get({jobId})
while (job.state === 'pending' || job.state === 'running') {
  await new Promise((resolve) => setTimeout(resolve, 500))
  job = await api.jobs.get({jobId})
}
if (job.state === 'succeeded') {
  const result = job.result as VideoExportResult | undefined
  console.log(result?.fileName, result?.size) // JS 侧结果带 blob
} else if (job.state === 'failed') {
  console.error(job.error?.code, job.error?.message)
}
```

任务状态机:`pending | running | succeeded | failed | cancelled`。`jobs.cancel`
只接受元数据标记 `cancelable` 的任务(`assets.importModel`、`exports.startVideo`),
其余返回 `JOB_NOT_CANCELABLE`。用户中止的导出映射为 `cancelled`,不算失败。

### Agent 隔离取帧

`api.exports.captureFrame({camera, timeMs, ...renderOptions})` 在专用取帧实例中按指定毫秒
生成 PNG。`camera` 可传正式机位的 `{key}`，也可传
`api.exports.createCaptureTask({camera: {position, target, fov?, near?, far?}})` 返回的
`{taskId}`。临时相机支持在取帧之间原地调整：

- `api.exports.updateCaptureTask({taskId, camera})`：只更新提供的
  `position` / `target` / `fov` / `near` / `far`，未提供的字段保持不变。
- `api.exports.orbitCaptureTask({taskId, deltaTheta, deltaPhi})`：围绕当前目标点旋转。
- `api.exports.panCaptureTask({taskId, deltaX, deltaY})`：沿相机右/上方向平移相机和目标点。
- `api.exports.dollyCaptureTask({taskId, delta})`：沿视线靠近（正值）或拉远（负值）。

```ts
const {taskId} = await api.exports.createCaptureTask({
  camera: {position: {x: 4, y: 3, z: 6}, target: {x: 0, y: 1, z: 0}, fov: 45},
})
await api.exports.updateCaptureTask({taskId, camera: {fov: 35}})
await api.exports.orbitCaptureTask({taskId, deltaTheta: Math.PI / 8, deltaPhi: 0})
await api.exports.dollyCaptureTask({taskId, delta: 1})
const {jobId} = await api.exports.captureFrame({camera: {taskId}, timeMs: 500})
```

这些命令只修改隔离实例里的临时 `PerspectiveCamera`，不会移动用户导演视角、活动机位或
播放头。取帧任务进行中会返回 `INVALID_STATE`，避免修改正在渲染的帧；任务结束时调用
`api.exports.releaseCaptureTask({taskId})`，也可用 `api.jobs.cancel({jobId})` 中止当前
取帧。临时摄像头保存在后台会话内存中。

宿主需用 `scene.captureOnly` 挂载独立的 Workbench 实例并提供已提交快照。挂载方式
和最小示例见[集成指南](./workbench-embedding.md#agent-接管与后台取帧)。

模型导入同理:

```ts
async function importPicked(file: File): Promise<void> {
  const {jobId} = await api.assets.importModel({file})
  // 轮询 api.jobs.get({jobId});succeeded 后 job.result 是入库的模型条目
}
```

### 保存 Agent 生成的模型

`api.assets.saveModel({name, meshes})` 把多个静态三角网格写成一个 GLB 模型资产。每个网格的 `positions` 是按 XYZ 平铺的米制顶点坐标，可以从 Three.js `BufferGeometry` 的 position 属性提取。可选的 `indices` 每三个值组成一个三角面，省略时每三个连续顶点组成一个三角面。每个网格还可提供 `name`、`color`（`#RRGGBB`）及相对模型原点的 `position`、`rotation`（XYZ 欧拉角，弧度）和 `scale`。

先等待 `api.jobs.get({jobId})` 返回 `succeeded`，再将结果中的 `result.id` 传给 `api.models.create({assetId, position})`，即可在当前场景放置整个模型。以后连接到使用同一资产库的场景时，也可以用这个资产 ID 再次放置。保存需要宿主配置可写资产库。

低/中模、风格化形状可以用 `studio-agent` skill 的 `references/modeling.md` 和 `scripts/build-model.mjs` 从配方生成 `saveModel` 参数；高保真、带 UV/贴图/蒙皮的模型仍应走 `assets.importModel` 导入 GLB/GLTF/FBX，不要用程序化网格重建。

## 9. dispose / remount:会话生命周期

- **卸载宿主组件**(路由切走)= 会话拆解:挂起的 `ready`、在途命令、挂载等待与
  在途任务全部以 `API_DISPOSED` 结束;`window.__workbenchApi`(若开启)被摘除。
- **重挂**(路由切回)= 自动激活新会话:`api` 门面是同一个对象,`api.ready` 返回新
  的 promise 并重新兑现;revision 从 1 重计,**不要复用旧会话的 revision**。
- **重挂间隙**(React StrictMode 双跑、handlers 换绑的竞态窗口):旧代次的调用以
  `retryable: true` 的 `API_NOT_READY` 拒绝——这是可重试信号,不是会话死亡;
  永久性终结只有 `API_DISPOSED`。

```ts
import {AgentApiError} from '@dreamerbird/workbench'

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (
      error instanceof AgentApiError &&
      error.code === 'API_NOT_READY' &&
      error.retryable
    ) {
      await api.ready // 等新代次就绪
      return fn()
    }
    throw error
  }
}
```

## 10. 全局暴露:agent.exposeGlobal

浏览器默认**不挂**任何 window 全局。显式开启后,场景首次 ready 时把门面挂到
`window.__workbenchApi`,会话拆解时删除:

```tsx
const {api} = useWorkbench({
  project: 'Space',
  agent: {exposeGlobal: true},
})
// 场景 ready 后:window.__workbenchApi === api(同一对象)
```

适合 DevTools 手搓调试与页内脚本桥接;生产宿主建议直接用 hook 返回的 `api`,
类型完整且不依赖全局:

```ts
import type {WorkbenchApi} from '@dreamerbird/workbench'

const globalApi = (window as unknown as {__workbenchApi?: WorkbenchApi})
  .__workbenchApi
```

## 11. 命令清单与元数据:api.describe()

```ts
import type {RegistryDescription} from '@dreamerbird/workbench'

const schema: RegistryDescription = api.describe()
// schema.apiVersion === 1
// schema.commands:每条命令的 name / kind(query|mutation|job) / stateDomain /
//   undoable / completion / cancelable / errorCodes / inputSchema / outputSchema /
//   jobResultSchema / acceptsExpectedRevision
```

`describe()` 只发布真实可用的命令(不发布空壳),input/output schema 是 JSON
Schema 子集,供客户端校验与工具发现。未激活时抛 `API_NOT_READY`,会话拆解后抛
`API_DISPOSED`。

## 12. 错误族

所有失败以 `AgentApiError` 抛出(JS 侧直接 throw,不包装 `{ok, result}` 信封):
`{code, message, retryable, details?}`。`code` 是稳定的分支依据,完整码表从包根
导出(`AGENT_API_ERROR_CODES` / `AgentApiErrorCode`),常用:

| code                | 场景                                         |
| ------------------- | -------------------------------------------- |
| `API_NOT_READY`     | 场景未就绪/重挂间隙;`retryable: true` 可重试 |
| `API_DISPOSED`      | 会话已拆解,永久                              |
| `INVALID_ARGUMENT`  | 参数校验失败(validate 阶段,无副作用)       |
| `INVALID_ID_KIND`   | 带类型 ID 的类型前缀不匹配                   |
| `OBJECT_NOT_FOUND` / `ASSET_NOT_FOUND` | 目标不存在                |
| `INVALID_STATE`     | 静态属性已建轨、无可写存储源等状态冲突       |
| `REVISION_CONFLICT` | `expectedRevision` 不匹配,未执行写入       |
| `JOB_NOT_FOUND` / `JOB_NOT_CANCELABLE` | 任务不存在/不可取消      |
| `STORAGE_ERROR` / `NETWORK_ERROR` | 资产库存储/网络失败(可重试)  |
| `INTERNAL_ERROR`    | 未归一的内部错误                             |

## 13. 命名空间总览

`api.describe()` 返回当前会话的完整命令清单、参数与错误码。

| 命名空间      | 方法                                                                                          | 语义 |
| ------------- | --------------------------------------------------------------------------------------------- | ---- |
| `scene`       | `getSnapshot`                                                                                  | 项目 revision、带类型对象清单、求值属性、挂载状态(§3) |
| `selection`   | `get` / `pick` / `box` / `selectObject` / `selectObjects` / `clear` | 视口命中查询、单选和批量选择 |
| `objects`     | `list` / `get` / `rename` / `update` / `delete`                                                           | 读取、静态属性更新(§4)、按类型完整删除 |
| `models`      | `create` / `replace` / `retry`                                                                                       | 从模型资产创建到指定位置,等挂载完成(§6) |
| `context` | `inspect` | 查询当前交互模式、区域、工具、选择数、可用操作和占用状态 |
| `pipe` | `validate` / `execute` | [场景 Pipe](scene-pipe.zh-CN.md) 预检和执行，支持角色动作、路径、运镜、原生实体与导出 |
| `modeling` | `capabilities` / `create` / `inspect` / `apply` / `bakeAsset` | 原生可编辑实体、修改器、诊断及烘焙 |
| `collections` | `list` / `create` / `update` / `transform` / `delete` | 持久集合和整体变换 |
| `geometry` | `measureSeatContact` | 估算坐姿接触 |
| `primitives` | `create` | 创建几何体 |
| `materials` | `list` / `update` | 查询和修改实例材质 |
| `assets`      | `list` / `get` / `importModel` / `importModels` / `saveModel` / `rename` / `delete`                                           | 资产库管理;不可 undo(§7);导入和保存网格是任务(§8) |
| `poses`       | `apply` / `applyCustom` / `clear` / `saveCurrent` / `setGesture`                               | 库姿势、自定义骨骼姿势、清除、保存、左右手势 |
| `poses.session` | `start` / `getSettings` / `setSettings` / `listIkPoints` / `setIkTarget` / `listFkJoints` / `setFkRotation` / `mirror` / `commit` / `cancel`                                                                | 需要已挂载 Rig 的 IK 姿势会话 |
| `animations`  | `apply` / `clear` / `getStatus`                                                                | 旧场景的对象级动作及加载状态 |
| `animationStrips` | `list` / `createTrack` / `removeTrack` / `insert` / `updateTiming` / `setStripBlend` / `setTrackBlend` / `inspectRootMotion` / `setRootMotion` / `packTransform` / `unpackTransform` / `moveToTrack` / `remove` | 骨骼和对象动画轨道与片段 |
| `actions` | `get` / `setKeyframe` / `moveKeyframe` / `duplicateKeyframe` / `deleteKeyframe` / `setInterpolation` / `moveKeyframes` / `scaleKeyframes` / `copyKeyframes` / `duplicateKeyframes` / `deleteKeyframes` / `setKeyComponent` / `setComponentCurve` | 片段内的动作源关键帧 |
| `characterPathClips` | `list` / `insert` / `update` / `remove` | 路径动画块及进度曲线 |
| `characterPaths` | `get` / `bind` / `unbind` | 角色路径绑定与当前进度 |
| `cameras`     | `create` / `setActive` / `navigate` / `setAimTarget` / `getPath` / `bindPath` / `unbindPath`                            | 相机创建、活动镜头、锁定运镜、瞄准目标、路径绑定 |
| `anchors`     | `create` / `setParent` / `clearParent`                                                         | 锚点创建、父级/骨骼绑定及坐标换算 |
| `paths`       | `get` / `create` / `listPresets` / `createPreset` / `addPoint` / `insertPoint` / `updatePoint` / `setClosed` / `deletePoint` / `setPointTiming` / `sample` | 路径预设、控制点、手柄、自动/固定 u、运行时采样 |
| `paths.session` | `startEditing` / `exitEditing` / `selectPoint`                                               | 路径编辑态与控制点选择 |
| `sequence`    | `getState` / `play` / `pause` / `seek` / `seekFrame` / `setLength` / `getView` / `setView` / `frameView`                                           | 播放、暂停、定位(可选网格吸附)、时长 |
| `keyframes`   | `list` / `inspect` / `set` / `setCurve` / `move` / `delete`                                                             | 显式关键帧(§4) |
| `history`     | `undo` / `redo`                                                                                | 只管 DreamBird 项目历史(§7) |
| `view`        | `getState` / `getWorkspace` / `setWorkspace` / `getRendering` / `setRendering` / `setShotView` / `setCameraLock` / `setPipVisible` / `orbit` / `pan` / `dolly` / `reset`             | 相机视图和导演视角。旧版 `setPipVisible` 与 `setShotView` 控制同一视图，`pipVisible` 与 `shotView` 同步 |
| `ui`          | `hide` / `restore` / `setLeftStripHidden` / `openPanel` / `closePanel` / `setGizmoMode`        | Workbench 与 WorkbenchViewport UI 操作 |
| `project`     | `exportState`                                                                                  | 导出 DreamBird 项目存档(不含资产与会话,§7) |
| `exports`     | `captureStill` / `startVideo` / `createCaptureTask` / `updateCaptureTask` / `orbitCaptureTask` / `panCaptureTask` / `dollyCaptureTask` / `captureFrame` / `releaseCaptureTask` | 静帧、视频及独立取景任务(§8) |
| `jobs`        | `get` / `cancel`                                                                               | 查询或取消长任务(§8) |

### 视口拾取与多选

`view.getWorkspace()` 返回画布 CSS 宽高和 `canPick`。在可交互的导演视图物体模式下，使用画布左上角为原点的归一化坐标，向右和向下为正。点选返回按优先级排列的候选 ID，重叠时可以检查后续候选。框选的宽高须为正且不能超出画布。两种查询都保留当前选择。

```ts
const workspace = await api.view.getWorkspace()
if (workspace.canPick) {
  const candidates = await api.selection.pick({x: 0.5, y: 0.5})
  const area = await api.selection.box({x: 0.25, y: 0.25, width: 0.5, height: 0.5})
  // 示例为追加框内所有对象。只选点中的首个对象可用 candidates.objectIds.slice(0, 1)。
  await api.selection.selectObjects({...area, mode: 'add'})
}
await api.view.setWorkspace({snap: true, snapTarget: 'vertex', pivot: 'median'})
```

`selectObjects` 支持 `replace`（默认）、`add` 和 `subtract`。传入的 ID 必须互不重复，任何对象未挂载都会保留原选择。工作区设置只更新传入字段。选择与设置均为会话状态，不改变项目 revision，也不参与撤销。

### 属性关键帧与物体动画块

`keyframes.inspect` 返回播放头时间 `at`、是否建轨 `sequenced`、当前命中的关键帧时间 `currentKey` 和有序的 `keys`。用 `currentKey !== null` 判断命中，避免漏掉第零帧。下面的例子使用已挂载模型的两枚相邻位置关键帧。

```ts
const target = {objectId, propPath: ['position', 'x']}
const {revision} = await api.scene.getSnapshot()
const [left, right] = (await api.keyframes.inspect(target)).keys
if (left && right && left.curve !== null) {
  const change = await api.keyframes.setCurve({
    ...target, from: left.position, to: right.position,
    curve: [0.25, 0.05, 0.8, 1], expectedRevision: revision,
  })
  const strip = await api.animationStrips.packTransform({
    objectId, propPath: ['position', 'x'], expectedRevision: change.revision,
  })
  // 如需还原，使用打包回执中的 stripId。
  await api.animationStrips.unpackTransform({
    objectId, stripId: strip.stripId, expectedRevision: strip.revision,
  })
}
```

属性曲线按秒指定区间，仅支持相邻且连接的数值帧。左帧的 `curve` 为 `"hold"` 或贝塞尔控制点，末帧或断开处为 `null`。动画块整体变速使用 `updateTiming.playbackCurve`，路径动画节奏使用 `characterPathClips.update` 的 `progressCurve`，两类动画块时间均为毫秒。

打包时省略 `propPath` 可转换全部变换帧。解包默认恢复原始帧和曲线。裁剪、重复、变速曲线或旧片段可能需要逐帧重采样，默认返回 `INVALID_STATE` 并保留片段。允许重采样时传入 `allowBake: true` 并核对返回的 `mode`。每次转换可单步撤销。

### 锁定摄像机到视图

从场景快照获取相机的 `objectId`。预览只需执行前两步。锁定后，`cameras.navigate` 会在当前时间写入相机变换，每次调用可单独撤销。`view.orbit`、`view.pan` 和 `view.dolly` 始终控制导演视角。

```ts
await api.cameras.setActive({objectId})
await api.view.setShotView({on: true})
await api.view.setCameraLock({on: true})
try {
  const view = await api.view.getState()
  if (view.cameraLocked && objectId === `camera:${view.activeCameraKey}`) {
    await api.cameras.navigate({objectId, motion: 'dolly', delta: 0.5})
    await api.objects.get({objectId})
  }
} finally {
  await api.view.setCameraLock({on: false})
}
```

`orbit` 使用弧度参数 `deltaTheta`、`deltaPhi`。`pan` 使用向右、向上的场景距离 `deltaX`、`deltaY`。`dolly` 的 `delta` 为正时推进，为负时拉远。切换相机或退出相机视图会自动解锁。接管开始和结束时也会解锁。接管期间 Agent 可重新锁定并运镜，用户手势仍禁用。后台取帧实例和路径驱动的相机无法锁定。

## 14. 动画条

静帧与视频导出会预检动作和路径依赖。资源缺失会导致任务失败。可降级的问题会随成功任务的 `result.warnings` 返回，条目与 `animationStrips.inspectRootMotion` 的诊断结构相同，通过 `objectId`、`stripId` 和 `code` 定位。未产生警告时省略该字段。场景地面的未命中提示只反映当前预览已实际探测的落脚点，任意时刻的只读查询不会驱动渲染或重新探测。

选动作时，用 `api.assets.list({kind: 'animation'})` 或 `api.assets.get({assetId})` 读取动画条目的 `motionSummary`。查询只读取已有摘要，不下载动作文件。没有摘要表示尚未分析。`status` 为 `missingRoot`、`unknownUnits` 或 `invalid` 时，不能据此判断动作原地播放。

当 `status === 'ready'` 时，`kind` 表示原地、位移、转向、跳跃或复合动作。用 `horizontal` 筛选有水平移动的动作，能同时选中带位移的复合动作。用 `vertical` 和 `turning` 检查竖直运动与转向。源动作的 `duration` 以秒计，`distance` 为水平路程（米），`displacement` 为首尾水平净位移（米），`speed` 为平均速度（米/秒），`yaw` 为转向角（弧度）。往返动作的净位移可能为零。要判断某个角色经过裁剪、重定向或重复后的实际运动，需查询片段。

```ts
const {trackId} = await api.animationStrips.createTrack({objectId, kind: 'bone'})
const {stripId} = await api.animationStrips.insert({
  objectId, trackId, assetId, startMs: 500, sourceInMs: 100, sourceOutMs: 600,
})
const {revision} = await api.animationStrips.updateTiming({
  objectId, stripId, startMs: 800, sourceInMs: 120, sourceOutMs: 450, repeat: 2,
})
const sample = {objectId, stripId, timeMs: 1000}
const {settings} = await api.animationStrips.inspectRootMotion(sample)
await api.animationStrips.setRootMotion({
  objectId, stripId, expectedRevision: revision,
  rootMotion: {
    ...settings,
    mode: 'auto',
    synchronization: 'distance',
    footPlacement: {...settings.footPlacement, mode: 'lock', surface: 'scene', strength: 0.8},
  },
})
const frame = await api.animationStrips.inspectRootMotion(sample)
console.log(frame.status, frame.controls, frame.synchronization, frame.diagnostics)
const {tracks} = await api.animationStrips.list({objectId, includeRootMotionInfo: true})
const strip = tracks.flatMap(track => track.strips).find(s => s.id === stripId)
console.log(strip?.rootMotion, strip?.rootMotionInfo)
```

时间单位是毫秒。`bone` 轨道使用同骨架族的动画资产。`object` 轨道用 `objectChannels` 指定 `position`、`quaternion` 或 `scale` 通道。片段的范围和重叠沿用时间轴规则。`moveToTrack` 保留片段时间并要求轨道类型一致。`removeTrack` 同时移除轨道内的片段。写命令接受可选的 `expectedRevision`。

骨骼片段可在 `insert` 时指定 `rootMotion`，也可用 `setRootMotion` 一次替换完整配置。新片段默认 `{mode: 'auto'}`。旧片段缺少此字段时保持原始动作。对象变换片段不接受根运动配置。

| 字段 | 可选值与作用 |
| --- | --- |
| `mode`（必填） | `auto` 自动处理根运动，`apply` 将提取的运动施加于角色，`inPlace` 保留原地动作，`original` 原样播放 |
| `rootBone` | 根骨骼名称，省略时自动识别 |
| `horizontal` | `auto`、`linear`、`smooth`、`lock`、`preserve` |
| `vertical` | `preserve`、`extract`、`lock` |
| `rotation` | `auto`、`extract`、`preserve` |
| `synchronization` | `manual` 沿用片段时间，`speed` 按平均速度匹配路径，`distance` 按累计位移匹配路径 |
| `footPlacement` | 足部贴地设置。省略或设为 `{mode: 'off'}` 时关闭 |

`list` 总是返回已保存的配置。传入 `includeRootMotionInfo: true` 时，可分析的片段还会返回 `rootMotionInfo`，包含识别的骨骼 `boneName`、运动类型 `kind`、单次片段距离 `distance` 和平均速度 `speed`。资源仍在加载或无法识别根骨骼时可能缺少此字段。分析结果不写入项目。足部分析可用时，`rootMotionInfo.footPlacement.leftContacts` 和 `rightContacts` 分别表示左右脚检测到的接触次数。

### 按场景时间检查根运动

`inspectRootMotion({objectId, stripId, timeMs})` 不移动播放头、不写历史。`timeMs` 是非负有限的场景毫秒数，允许小数。时间落在片段起点到终点之间时（含起点，不含终点），`active` 为 `true`。片段不存在、属于对象轨道或时间参数无效时返回 `INVALID_ARGUMENT`。传入相机等其他类型的对象会收到 `INVALID_ID_KIND`。

| 返回值 | 如何使用 |
| --- | --- |
| `settings`、`synchronization` | 前者回显配置，旧片段缺省时返回 `{mode: 'original'}`。后者是实际同步方式。例如请求按距离同步时，若没有有效步幅，实际为 `manual`。 |
| `status`、`analysis`、`boneNames` | `loading` 时稍后重试，`unavailable` 时检查诊断，`ready` 时可核对分析。可用的 `analysis` 与列表中的 `rootMotionInfo` 同义。从 `boneNames` 中选择目标骨骼名称可覆盖根骨识别。 |
| `controls.x/y/z/yaw` | 每个通道返回来源数组。可能包含初始放置 `placement`、关键帧 `keyframe`、对象动作 `object`、根位移或转向 `root`、骨骼动作 `bone`、路径 `path` 和锁定 `locked`。 |
| `hasPath`、`pathInfluence` | 分别表示是否设置了路径和当前路径影响权重。路径部分生效时，同一通道可有多个来源。 |
| `diagnostics[]` | 根据 `code` 和 `severity` 分类。每条包含 `objectId`、`stripId`、`startMs`、`endMs`、`params` 和建议操作 `action`。查询不会执行修复。 |

例如，遇到 `ROOT_UNRESOLVED` 可检查 `settings.rootBone`，遇到 `NO_STRIDE` 可改为手动同步，遇到 `PATH_MISSING` 先检查路径绑定。`GROUND_MISSED` 只在查询时间与视口最近渲染的接触采样一致时可用，不能根据其他时间没有这条诊断断定接触正常。修复时合并要保留的设置并传入当前 `expectedRevision`，写入成功后用相同参数回读。遇到 `REVISION_CONFLICT` 时重新读取设置和版本再决定如何修改。

### 播放与导出

播放和导出使用相同的场景时间。水平位移按裁剪后的循环累计，片段结束后保留角色落点。新片段沿用上一个落点和朝向。建议按以下顺序选择参数。

- 自由行走使用 `auto`。默认保留上下起伏和小幅摆动。对很短的挪步或折返动作，可以选择 `apply` 显式提取位移。需要固定站位时选择 `inPlace`。
- 水平 `linear` 按首尾位移去除匀速趋势，`smooth` 跟随平滑后的轨迹，`lock` 锁定水平位置，`preserve` 保留原始水平运动。垂直 `extract` 将高度变化移交角色。旋转 `extract` 提取绕场景上轴的转向。
- 路径从首个片段开始接管角色位置，片段间隙和末尾保持终点。跟随权重为 1 时根位移不会叠加到路径上，权重为 0 时按自由动作播放。打开路径朝向后，朝向也由路径控制。对象位置和旋转片段在各自通道生效，位置关键帧按轴覆盖根位移。
- 路径有变速、暂停或折返时可用 `distance`，反向进度会反向采样动作。没有有效步幅时回退到片段时间。同步不改变片段长度，动作需通过重复覆盖要跟随的时段。同步只匹配步态相位，不自动锁脚。
- 角色骨架未识别时，保留原始骨骼采样并在骨骼轨道名旁提示。可在片段属性的高级提取设置中指定根骨骼。对父骨骼也有动画的资产，应检查实际步幅。路径形状、跟随偏移、缩放或影响权重有动画时，历史路程按当前采样值估算。

#骨骼轨道可跨轨重叠，后面的轨道叠在上方；同一轨道内的重叠会被拒绝。轨道支持 influence、mute、solo 和 replace/additive 混合，片段支持 influence、blendInMs 和 blendOutMs。influence 范围为 0–1；additive 相对于 sourceInMs。交叉淡化可将片段放到另一轨道并设置淡入。对象轨道不支持这些混合设置。

### 动作分层与关键帧编辑

骨骼混合使用 `animationStrips.setTrackBlend` 和 `animationStrips.setStripBlend` 提交部分字段，再用 `animationStrips.list` 核对。动作关键帧可用 `actions.duplicateKeyframe` 复制到未占用的时间，用 `actions.setInterpolation` 设置出段插值 `linear`、`hold` 或 `bezier`；贝塞尔 handles 为 `[x1,y1,x2,y2]`，x 使用归一化坐标。

姿势会话使用 `poses.session.getSettings` / `setSettings` 查看或设置模式（`local`、`fullbody`、`fk`）和 `limits`。用 `listFkJoints` 查找关节，再通过 `setFkRotation` 提交局部绝对四元数；该操作会归一化旋转并切换到 FK，设置 IK 目标时默认使用 fullbody，也可指定 mode 为 local。`maxAngle` 是相对静止姿势的角度（度）。`poses.session.mirror` 的方向为 `swap`、`leftToRight` 或 `rightToLeft`。完成后提交或取消会话。

骨骼片段的 `stripBlend`（插入时）和 `animationStrips.setStripBlend`（更新时）支持 `mask` 和 `autoCrossfade`。遮罩可使用 `full`、`upper_body`、`lower_body`、`head`、`left_arm`、`right_arm`、`arms`、`left_hand`、`right_hand`、`left_leg`、`right_leg`，或 `{weights: {boneName: 0.7}}`；自定义权重使用精确骨骼名，未指定的骨骼权重为零。设置 `autoCrossfade: true` 启用自动交叉淡化。

批量关键帧操作使用 `actions.moveKeyframes`、`duplicateKeyframes`、`scaleKeyframes`、`copyKeyframes`、`deleteKeyframes`，以 `keys: [{channel: {kind: "position"}, timeMs: 50}]` 指定帧。移动和复制到新位置使用 `deltaMs`，缩放使用 `factor` 和 `pivotMs`，拷贝使用 `toTimeMs`（以最早选中帧为锚点）。`snapToFrame` 默认关闭。`actions.setKeyComponent` 修改分量值，`actions.setComponentCurve` 设置 `linear`、`hold`、`bezier` 或 `null` 重置。贝塞尔 handles 的 x 为归一化坐标，y 为相对端点值的偏移。`actions.get` 返回 `componentCurves`。

`animationStrips.moveToTrack` 可传入 `startMs`，在一次事务内同时换轨并调整片段起始时间。

## 足部贴地与锁定

在 `rootMotion.footPlacement` 中设置 `mode`。`ground` 在脚着地时调整脚底高度和朝向，`lock` 还会固定接触期间的水平位置。根运动为 `original` 时只能省略此配置或将足部模式设为 `off`。

| 可选字段 | 范围与默认值 |
| --- | --- |
| `surface` | `plane` 使用水平地面（默认），`scene` 使用场景表面 |
| `lockSpace` | 场景锁脚时，`world` 使用世界坐标（默认），`surface` 跟随落脚时命中的平台 |
| `groundHeight` | 地面高度，−10000 至 10000 米，默认 0 |
| `strength` | 贴地强度，0 至 1，默认 1 |
| `maxPelvisOffset` | 骨盆最大偏移，0 至 1 米，默认 0.15 |
| `blendMs` | 接触过渡时长，0 至 500 毫秒，默认 60 |

贴地需要能识别骨盆和左右腿链的双足骨架。Workbench 从整段动作估算脚踝速度和离地高度，再按片段裁剪范围截取接触区间。无法识别骨架或脚处于腾空期时，保留当前骨骼采样。锁点超出腿长和骨盆补偿范围时，脚可能仍有滑动。

场景表面模式适合台阶和斜坡。求解器从脚踝上方 0.5 米向下探测 1.25 米，忽略角色自身、隐藏网格、蒙皮网格和坡度超过 60° 的表面。没有命中时使用 `groundHeight`。默认锁点固定在世界坐标中。导出与时间轴播放使用同一套求解逻辑。

要让支撑脚跟随移动平台，在片段属性的「足部放置」中选择「锁定」和「场景」，将「锁定空间」设为「跟随平台」。对应的 API 设置为 `footPlacement: {mode: 'lock', surface: 'scene', lockSpace: 'surface'}`。Workbench 在每只脚落地的时刻采样支撑面，随平台的位移和旋转更新脚的位置和朝向。直接跳到支撑期中间或从该帧开始导出时，也会回查落地时刻。

平台应使用放置对象的变换关键帧、对象动作或路径驱动。模型内部子网格的独立动画和形变不参与历史回算。角色主体的位置仍由自己的路径、关键帧或根运动控制。长距离乘坐平台时，应让角色主体随平台移动，避免支撑脚超出腿长。平面、仅贴地或关闭时，`lockSpace` 不生效。

调整足部参数时先用 `list` 读取现有配置，保留需要的根运动字段。`setRootMotion` 会替换整份设置。

对于旧版对象级动作，`animations.apply` 也接受 `rootMotion`，支持该功能的模型默认为 `auto`。`animations.clear` 同时清除动作和设置。

## 15. 角色路径绑定

```ts
await api.characterPaths.bind({objectId, pathId, orient: true})
const {clips} = await api.characterPathClips.list({objectId})
await api.characterPathClips.update({
  objectId, clipId: clips[0].clipId,
  progressCurve: [
    {time: 0, value: 0, interpolation: 'linear'},
    {time: 0.4, value: 60, interpolation: 'hold'},
    {time: 0.6, value: 60, interpolation: 'bezier'},
    {time: 1, value: 100, interpolation: 'linear'},
  ],
})
const binding = await api.characterPaths.get({objectId})
await api.characterPaths.unbind({objectId})
```

`objectId` 和 `pathId` 是场景快照中的带类型 ID。`orient`、`influence` 和 `tilt` 省略时沿用当前设置。`orient` 控制角色是否沿切线转身，`influence` 从 0 到 1 控制位置和已启用的朝向跟随程度，0 保持原变换，1 完全跟随路径，`tilt` 控制是否跟随路径倾斜。空轨道绑定时创建覆盖整个序列的片段，已存在一个片段时保留其时间和曲线。解除绑定会移除该片段，可用撤销恢复。多片段时使用 `characterPathClips.insert/update/remove`，以毫秒指定开始时间和时长。每个片段的 `progressCurve` 按局部时间 `time` 从 0 严格递增到 1，进度 `value` 为 0–100。插值作用于右侧区间，贝塞尔手柄 `handles` 按入点 X、Y、出点 X、Y 排列。移动或拉伸片段会同步调整曲线时间。`characterPaths.get` 返回播放头处的片段进度。请通过片段的进度曲线调整起点、终点和速度。查询的 `status` 为 `unbound`、`missing` 或 `active`。

旧项目的进度偏移在加载时合并到片段曲线中。固定偏移保留原曲线手柄，动态偏移按项目帧率及原关键帧时刻采样。片段结束后仍有偏移动画的区间会生成延续片段。为保留闭合路径跨圈时的运动，迁移后的进度可能小于 0 或大于 100。开放路径在端点处停止，闭合路径按圈数循环。

## 16. Fullbody IK

```ts
await api.poses.session.start({objectId})
const {points} = await api.poses.session.listIkPoints()
const hand = points.find((point) => point.pointId === 'armL')
if (hand) {
  await api.poses.session.setIkTarget({
    pointId: hand.pointId,
    position: {...hand.position, y: hand.position.y + 0.1},
  })
  await api.poses.session.commit()
} else {
  await api.poses.session.cancel()
}
```

先发现当前模型的控制点。位置和四元数使用世界空间。`setIkTarget` 接受 `position`、`quaternion` 或两者，返回求解后的实际控制点。仅在 `canRotate` 为 true 时传入四元数。`commit` 提交当前会话的姿势，`cancel` 放弃预览。旧式 Rig 不具备 Fullbody 控制点。

## 17. 漫画视口

```ts
await api.view.setRendering({
  mode: 'line', castShadow: true, shadingPreset: 'medium', characterNamesVisible: true,
})
const rendering = await api.view.getRendering()
```

`mode` 支持 `original` 和 `line`。网点预设支持 `off`、`light`、`medium`、`dark`、`heavy` 和 `layered`。`setRendering` 可局部更新字段，返回完整视口设置。这些设置属于当前浏览器视口会话，独立于项目存档和导出渲染选项。角色名显示在导演视角。


## 18. 自定义路径与相机跟随

`paths.create({})` 新建空路径。调用 `paths.addPoint` 添加首点时需要提供局部坐标 `position`。已知控制点时可直接传 `points`，`at` 指定路径原点的世界坐标。预设运镜继续使用 `paths.listPresets` 和 `paths.createPreset`。创建命令在提交时返回。读取或编辑路径前，用 `api.objects.get({objectId: pathId})` 确认 `mounted` 为 `true`。

```ts
const {pathId, pointKeys} = await api.paths.create({
  at: {x: 10, y: 0, z: 0},
  points: [{x: 0, y: 0, z: 0}, {x: 4, y: 0, z: 0}],
})
const {pointKey} = await api.paths.insertPoint({pathId, pointKey: pointKeys[0]!})
await api.paths.updatePoint({
  pathId, pointKey, handleType: 'free', tilt: 15,
  handles: {side: 'right', offset: {x: 0.5, y: 0, z: 0}},
})
await api.paths.setClosed({pathId, closed: true})
await api.paths.setPointTiming({pathId, pointKey, u: 0.4})
const path = await api.paths.get({pathId})
const point = path.points.find((p) => p.pointKey === pointKey)!
const {position} = await api.paths.sample({pathId, u: point.u})
```

`paths.get` 按路径顺序返回控制点。手柄类型包含 `auto`、`aligned`、`free`、`vector`。手柄偏移相对控制点，倾斜角单位为度。`timing` 为 `fixed` 时进度固定，`auto` 时按弧长计算，`explicit` 时采用手动进度。传 `u: null` 可恢复自动进度。修改后读取实际生效的 `u`。示例中插入点的世界坐标为 (12, 0, 0)。删除最后一个控制点会删除整条路径。

```ts
const {objectId} = await api.cameras.create({fromCurrentView: true})
await api.cameras.bindPath({
  objectId, pathId, progressMode: 'independent', progress: 0.3,
  offset: 0.1, influence: 1, orient: true, tilt: false, roll: 10,
})
const camera = await api.cameras.getPath({objectId})
```

相机进度为 0 到 1，偏移为 −1 到 1，权重为 0 到 1。上述相机采样进度为 0.4。应用偏移后，开放路径在端点截断，闭合路径循环。瞄准目标优先于切线朝向，`roll` 是附加滚转角，单位为度。`status` 可为 `bound`、`unbound` 或 `missing`。路径实际驱动机位时返回混合后的世界坐标 `position`。再次绑定时省略的选项保持原值，已有关键帧的属性通过 `keyframes.set` 修改。

将控制点绑定到当前播放头时，先读取控制点生效的 `u` 和 `sequence.getState()` 的 `position`。下例使用共享进度，影响所有共享该进度的对象。相机独立运镜则在相机的 `["pathProgress"]` 上打帧，并计入偏移。

```ts
await api.cameras.bindPath({objectId, pathId, progressMode: 'shared', offset: 0})
const playhead = await api.sequence.getState()
await api.keyframes.set({
  objectId: pathId, propPath: ['progress'], at: playhead.position, value: point.u,
})
```

## 19. 时间轴视图

`sequence.getView()` 返回显示模式、筛选条件和展开状态。标准时间轴展开时，`start`、`end` 表示可见范围，单位为秒。`sequence.setView` 只更新传入选项。`mode` 支持 `timeline`、`keyframes`、`curves`。曲线模式需要已展开的时间轴和可用数值轨道。

```ts
const view = await api.sequence.setView({
  mode: 'keyframes', onlySelected: false, useTimecode: false, showMarkers: true,
})
if (view.expanded) await api.sequence.frameView({target: 'scene'})
```

`frameView` 的 `scene` 显示完整序列，`all` 显示全部可见关键帧，`playhead` 将播放头居中。调整可见范围保留播放位置和关键帧时间。

## 原生可编辑建模

`modeling.capabilities().primitives` 列出九种基本体。创建时指定世界坐标 `position` 和工作平面法线 `normal`，模型局部 +Y 沿法线放置。基本体创建操作保留为可编辑修改器。下面用直径 1、高度 2 的圆柱演示墙面放置。

```ts
const cylinder = await api.modeling.create({
  base: {kind: 'primitive', primitive: 'cyl', size: 1, height: 2, segments: 24},
  position: {x: 0, y: 1, z: 0}, normal: {x: 1, y: 0, z: 0},
})
const {modifiers} = await api.modeling.inspect({objectId: cylinder.objectId})
```

用 `modeling.capabilities()` 查询当前后端、可用算子、额度和只读原因。原生模型保留基体和修改器；需要静态资产时才烘焙。创建后用 `modeling.inspect({objectId, offset, limit})` 读取参数、语义面、诊断、统计及 `inputHash`，面集合可分页。

```ts
const caps = await api.modeling.capabilities()
const snapshot = await api.scene.getSnapshot()
const wall = await api.modeling.create({
  name: 'Wall',
  base: {id: 'box', kind: 'box', size: [4, 3, 0.25], anchor: 'bottomCenter'},
  expectedRevision: snapshot.revision,
})
const edit = await api.modeling.apply({
  objectId: wall.objectId,
  expectedRevision: wall.revision,
  expectedInputHash: wall.inputHash,
  ops: [{op: 'append', modifier: {
    id: 'opening01', kind: 'rectOpening', enabled: true,
    face: {owner: 'box', role: 'front', cardinality: 'one'},
    centerX: 0, bottom: 0, width: 1, height: 2.25,
  }}],
})
const inspected = await api.modeling.inspect({objectId: wall.objectId, offset: 0, limit: 50})
const job = await api.modeling.bakeAsset({objectId: wall.objectId, frame: 0, name: 'Wall copy'})
// 用 api.jobs.get 检查完成状态和结果中的 assetId。
```

`apply` 按顺序原子执行一组 `append`、`setParam`、`setEnabled`、`move`、`remove`、`reselect`，批次上限以 capabilities 为准。用上次回执的 revision 和 hash 进行条件更新；冲突后重新 inspect，不要盲目覆盖。烘焙产生指定帧的静态副本，原模型不变。操作字段和当前支持的修改器以 `GET /v1/schema` 和 capabilities 为准。

长方体可为 `width`、`height`、`depth` 建轨，普通轮廓挤出可为 `height` 建轨。扫掠、放样或旋转成型接管截面后不能为挤出高度建轨。已建轨的尺寸用关键帧命令修改。时间位置 `at` 用秒，烘焙参数 `frame` 用从 0 开始的整数帧号。

```ts
const propPath = ['modelingParams', 'height']
await api.keyframes.set({objectId: wall.objectId, propPath, at: 0, value: 3})
await api.keyframes.set({objectId: wall.objectId, propPath, at: 2, value: 4})
```

### 来源恢复与几何检查

先读取 `api.modeling.capabilities()`。ABI 24 的 `limits` 包含合并深度、文档长度、倒角分段、桥接与栅格参数上限。选择参与物体后，按[多层拆合](../verification/m26.md)操作。每次分离只展开一层。重新检查 `placementId`、`sourceId`、`sources.issue` 与当前元素 ID，避免将旧引用写入新物体。

`api.modeling.inspect({objectId, topology:true})` 返回的 `topology.diagnostics` 包含边界边 `boundary`、非流形边 `nonManifold`、非流形顶点 `nonManifoldVertices`、绕序冲突边 `inconsistent`、相交面 ID 对 `intersections`。若 `incomplete` 为真，不能据空列表判断安全。先在 Workbench 预览补洞。已核实的单环可用下文的 edit 提交 `[{op:'fill',edges:ring}]`。写入后重新检查。详见[网格参数与限制](../verification/m27.md)。

### 可编辑网格

用 `(await api.modeling.capabilities()).topologyOperations` 检查宿主支持的命令。以下代码先在空对象中创建四个点，再按顺序构面并挤出。坐标和位移用物体局部坐标表示，单位为米，Y 向上。对应的 Z 向上几何脚本见[薄板示例](scene-pipe.zh-CN.md#用命名顶点制作薄板)。

```js
const {objectId} = await api.modeling.create({base: {kind: 'mesh'}})
const inspect = () => api.modeling.inspect({objectId, topology: true})
const edit = (view, ops) => api.modeling.apply({
  objectId, ops,
  expectedRevision: view.revision,
  expectedInputHash: view.inputHash,
  expectedGeneration: view.topology.mesh.generation,
})
const points = [[0,0,0], [2,0,0], [2,0,-1], [0,0,-1]]
await edit(await inspect(), points.map(position => ({op: 'createVertex', position})))
const outline = await inspect()
const vertices = outline.topology.mesh.vertices.map(v => v.id)
const filled = await edit(outline, [{op: 'fill', vertices}])
const face = filled.selection.faces[0]
await edit(await inspect(), [{op: 'extrude', face, delta: [0, 0.2, 0]}])
console.log((await inspect()).topology.diagnostics)
```

`inspect({objectId,topology:true})` 校验并返回完整的控制网格和诊断，读取不会改写工程。使用 `topology.mesh` 中的持久 ID 指定元素。分页语义面、渲染三角形和坐标不能替代这些 ID。对尚未转换的模型，首次拓扑写入使用当前求值结果作为控制网格，保存原始文档作为来源。存在实时依赖或动画尺寸的基体无法直接转换。已有可编辑网格按基体 ID 编辑，保留其后续修改器。

每个批次包含 1 至 64 个拓扑操作，成功时只提交一次。参数修改器操作另开批次并省略 `expectedGeneration`。失败时查看 `details.index` 指示的操作下标，从 0 开始。遇到 `REVISION_CONFLICT` 应重新读取并核对 ID。普通拓扑批次返回新代次 `generation`、`diagnostics`、本次操作新增的 `selection` 和旧 ID 到新 ID 列表的 `remap`。批量建点后请重新读取完整结果。

| 操作 | 参数和行为 |
| --- | --- |
| `polyline` | 单独提交 `{op: "polyline", points: [[x,y,z], ...], closed?: boolean}`，输入 2–32 个局部坐标；闭合时至少 3 个。返回的 `selection.vertices` 按输入顺序列出新点 ID，便于后续构面。相邻重合点之间不建边。 |
| `createVertex`、`connect` | 分别传 `position: [x,y,z]` 和 `vertices: [a,b]`。重合点独立存在。 |
| `fill` | 传有序 `vertices` 或闭合环 `edges`，二选一。简单共面环的首点无需重复。 |
| `extrude` | 传 `face` 和 `delta: [x,y,z]`。挤出独立面会封底。 |
| `delete` | 传 `selection` 和 `mode`。可选 `vertices`、`edges`、`faces`、`onlyFaces`、`onlyEdgesAndFaces`、`loose`。仅删面保留边点。清理孤立元素可传空选区。 |
| `duplicate`、`transform` | 传 `selection`，其中 `vertices`、`edges`、`faces` 为 ID 数组。复制默认在原位生成新 ID。可用列主序 4 × 4 仿射 `matrix` 同时移动副本。`transform` 必须传入该矩阵。 |
| `slide` | 传 `selection: {vertices: [...]}` 或 `{edges: [...]}`，以及 `factor`（-1 到 1，不含端点和零）；正负值选择相反方向。 |
| `merge` | 传 `vertices`，默认焊接至首点。按距离合并时同时传 `distance`。 |
| `separate` | 单独提交，先用 `api.selection.selectObject({objectId})` 单选该静态对象。传 `selection` 分离选区，或传 `mode: 'loose'` 按连通块拆分。读取 `created` 和 `remaps` 确认新对象和 ID 对应关系。 |

`transform` 可选 `proportional: {radius, falloff, connected}`，半径范围 0.001–10000，`falloff` 为 `smooth`（默认）、`linear` 或 `constant`，`connected` 默认 `false`。连续点链可多次提交 `createVertex`，读取持久 ID 后用 `connect` 依次连接。

## A7～A12 动画工具

`api.motion` 共用 Workbench 的关键帧、动作和历史记录。用 `api.scene.getSnapshot()` 取得人物的 `objectId`，从 `api.animationStrips.list({objectId})` 取得原始片段 ID。位置轨迹与未插帧姿势使用秒，接触区间与片段时间使用毫秒。

```ts
const pending = await api.motion.status({objectId})
if (pending.data.positions.length) {
  // 请用户决定是否插帧。暂停预览的姿势不参与播放、导出或烘焙。
  return pending.data.positions
}
const aligned = await api.motion.align({
  objectId, fromStripId, toStripId, blendMs: 150,
  expectedRevision: pending.revision,
})
const baked = await api.motion.bake({
  objectId, fps: 24, expectedRevision: aligned.revision,
})
await api.motion.refine({
  objectId, stripId: baked.data.stripIds[0], operation: 'simplify',
  tolerance: 0.001, expectedRevision: baked.revision,
})
```

动作衔接会移动、裁剪入场片段，要求两段为兼容的全身替换动作。烘焙会新建物体和可选的骨骼片段，源轨道保留。重新烘焙前需撤销或移除已有烘焙片段。详见[动画操作与 Scene Pipe 对照](../../.claude/skills/studio-agent/references/workflows.md#motion-editing)。

## 建模预检与关联参数

运行[场景 Pipe 示例](../../examples/pipe/wall-door.pipe)，将结果中的 `objects.wall` 作为 `objectId`。下面按门洞左框和墙体正面的交线定位，检查改宽的影响，再执行同一份请求。

```ts
const edge = await api.modeling.features({
  objectId,
  query: {kind: 'edge', owner: 'opening01', role: 'jambLeft', adjacent: 'front'},
})
if (edge.diagnostic) throw new Error(edge.diagnostic.message)
const request = {
  objectId, expectedRevision: edge.revision, expectedInputHash: edge.inputHash,
  ops: [{op: 'bindParam' as const, id: 'opening01', field: 'width', expression: 'box.width / 5'}],
}
const plan = await api.modeling.preflight(request)
if (plan.writes.length === 1 && plan.writes[0] === objectId) {
  await api.modeling.apply(request)
}
```

`kind` 支持 face、edge、feature。默认要求唯一命中，可指定 `cardinality: 'many'`。顶层 offset 从 0 开始，limit 默认 64、上限 128。totalMatches 和歧义诊断针对整个结果。数字 ID 仅适用于当前几何，改形后按语义重新查询。遇到 noMatch 或 ambiguous 应检查 owner、role、adjacent 等条件。

预检返回 targets、reads、writes、revision、inputHash、可选 generation 和候选 budget。拓扑操作与 apply 一样传 expectedGeneration。实际提交会重新验证整场景版本、输入和权限，冲突后需重新读取再规划。预检不锁定资源。applyMulti 沿用逐对象校验。预算中 documentUnits 按 UTF-16 码元计，maxImportBytes 是建模工具文件导入上限。
