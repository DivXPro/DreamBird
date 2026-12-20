# 空间计算接口

最新结果见 [I4 与 I4.R 集成验收](i4-i4r.md)。本节记录当前冻结的 Agent、Scene Pipe、协作桥接与 Headless SDK 接口。R6 独立计算层入口继续保留，作为上述接口的底层实现。

最新结果见 [I3 协作与持久化收尾](i3-closeout.md)。导入历史、资源引用、实时姿势校验及复测数据以该文为准。

当前集成状态见 [DB-01.I0–I3 接口与验收](i0-i3.md)。以下为独立计算层阶段记录。

最新结果见 [R6 独立计算层验收](r6.md)。下文保留此前阶段记录。

## I4 与 I4.R 冻结接口

### 命令与版本

公开空间命令固定为六项。`SPATIAL_SCHEMA_VERSION` 为 `db01.i4/1`，`SPATIAL_API_VERSION` 为 `1`。兼容变更只允许新增可选字段；删除字段、改变字段语义或增加新的已注册命令名需要同步提升版本并更新消费端契约。

|命令|类别|状态域|撤销语义|需要完成阶段|用途|
|---|---|---|---|---|---|
|`spatial.query`|query|project|none|无|执行只读几何、碰撞、摄影机、布局空间查询与场景诊断|
|`spatial.solve`|query|project|none|无|计算落地、吸附、排列、布局与取景提案|
|`spatial.apply`|mutation|project 或 transport|single-step|`committed`|预检、开始租约或原子提交提案|
|`spatial.commit`|mutation|project 或 transport|single-step|`committed`|提交已经开始的租约|
|`spatial.cancel`|mutation|project 或 transport|none|`committed`|取消已经开始的租约|
|`spatial.recover`|mutation|project 或 transport|none|`committed`|恢复未知提交结果并查询同一请求回执|

`SPATIAL_QUERY_OPERATIONS` 冻结 51 项，包含以下名称及其兼容别名。

```text
getBounds getWorldBounds getCombinedBounds bounds
raycast raycastAll raycastBatch
closestPoint nearestObject nearestObjects
distanceBetween distanceToSurface
queryBox querySphere queryRadius
findObjectsInRegion findObjectsInDirection
intersects containsPoint containsObject
checkCollision collision checkCollisions collisions
findOverlaps overlaps findIntersections intersections
checkClearance clearance validateTransform
projectPoint unprojectPoint screenRay
getScreenBounds screenBounds isInFrustum
analyzeVisibility visibility analyzeOcclusion occlusion
findOccluders occluders measureScreenCoverage screenCoverage
composition diagnostics
findFreeSpace findPlacementCandidates findAvailableSurface
cameraTimeline
```

`SPATIAL_SOLVE_OPERATIONS` 冻结 18 项。

```text
findGround dropToGround placeOnSurface
snapToSurface snapToVertex snapToEdge snapToFace alignToNormal
placeAgainstWall alignObjects distributeObjects spaceObjects arrangeGrid
solveLayout
fitCameraToObjects suggestCameraDistance suggestCameraTransform evaluateCameraCandidates
```

### DTO 与预算

`SpatialQueryRequest` 含 `operation`、可选 `input`、`expectedRevision`、`time` 与 `budget`。`SpatialSolveRequest` 复用同一信封。`SpatialApplyRequest` 含 `proposal`、`expectedRevision` 与可选 `mode`，`mode` 为 `preflight`、`begin` 或 `submit`。

`SpatialCommandResult` 固定返回 `schemaVersion`、`apiVersion`、`command`、`operation`、`status`、`revision`、`snapshot`、`precision`、`result` 以及求解产生的可选 `proposal`。`snapshot` 只包含场景身份、修订、场景版本、时间、对象数、可选 `spatialRevision` 和问题列表，不包含几何数组或 Three.js 对象。

`SpatialProposalDto` 固定包含 `schemaVersion`、`apiVersion`、`kind = "spatial-proposal"`、`status`、`changed`、`operation`、`cursor`、可选 `spatialRevision`、全量 `dependencies`、`objects` 与 `transforms`。`cursor` 由 `scene`、`incarnation` 与 `revision` 组成。`transforms` 每项只有 `uid` 与可写属性补丁，当前允许 `position`、`rotation`、`scale` 的有限数值分量。

预算字段为 `timeoutMs`、`maxTriangles`、`maxCandidates` 与 `maxBytes`。硬上限分别是 `2147483647` 毫秒、`50000000` 三角形、`1000000` 候选和 `4294967296` 字节。像素请求受 `8388608` 总像素上限约束。超限返回 `BUDGET_EXCEEDED`，不会截断后当作完整结果。

### 宿主与消费入口

|入口|导入或调用位置|能力|
|---|---|---|
|内部统一入口|`packages/workbench/src/scene/spatial/index.ts`|R6 计算函数、I4 DTO、命令引擎、提案校验与 Headless 会话|
|浏览器 SDK 子路径|`@dreamerbird/workbench/spatial`|浏览器可用的空间 API 与 Headless 会话|
|Node SDK 子路径|`@dreamerbird/workbench/spatial/node`|`createNodeSpatialPool` 与 Node Worker 建树|
|Agent API|`WorkbenchApi.spatial`|`query`、`solve`、`apply`、`commit`、`cancel`、`recover` 六个 Promise 方法|
|Scene Pipe|`agent/commands/pipe.ts`、`agent/pipe/runner.ts`|`spatial_query`、`spatial_solve`、`spatial_apply` 三个工具|
|远程授权桥接|`agent/remoteSpatialBridge.ts`、`agent/editBridge.ts`|委托权限、`preflight`、`begin`、`submit`、生命周期命令与恢复|
|共享权威协议|`collaboration/spatialBridge.ts`、`collaboration/protocol.ts`|空间意图、依赖守卫、租约、资源与场景版本校验|

`SpatialCommandHost` 提供 `capture`、可选 `createIndex`、`camera`、`renderer` 与 `apply`。`createSpatialCommandEngine(host)` 负责解析输入、管理索引生命周期、校验提案和统一返回 DTO。`createHeadlessSpatialSession(options)` 把共享事务总线适配为同一命令引擎。

### Headless Session

`createHeadlessSpatialSession` 接受 `bus`、`describe`、`dispatch`，以及可选的 `resolve`、`readTime`、`spatialRevision`、`pool`、`renderer`、`camera` 与 `onDispose`。返回对象含 `query`、`solve`、`apply`、`capture`、`dispose` 和只读 `disposed`。

外部 `pool` 与 `renderer` 由调用方持有。`dispose()` 取消会话任务、等待已启动任务结束并调用 `onDispose`，不会释放调用方拥有的 Worker 池或渲染器。取消中的只读查询返回 `ABORTED`。释放后的调用返回 `DISPOSED`，迟到任务结果被忽略。

```ts
import {createNodeSpatialPool} from '@dreamerbird/workbench/spatial/node'
import {createHeadlessSpatialSession} from '@dreamerbird/workbench/spatial'

const pool = createNodeSpatialPool(2, 32)
const session = createHeadlessSpatialSession({
  bus,
  describe: describeSharedScene,
  dispatch: dispatchSharedProposal,
  readTime: () => playhead.seconds,
  spatialRevision: () => assetAuthority.revision,
  resolve: resolveExternalAsset,
  pool,
})

try {
  const result = await session.query({
    operation: 'checkCollision',
    input: {a: 'actor-root', b: 'chair-root'},
  })
  console.log(result.status, result.revision)
} finally {
  await session.dispose()
  await pool.dispose()
}
```

`resolve(item, time)` 返回独立内容根 `content`、非空资源修订 `revision` 与动态对象可选已求值局部矩阵 `local`。缺少动态姿势或把绑定姿势作为当前动画姿势会返回结构化错误。长蒙皮资源版本在依赖中使用 `sha256:<64hex>` 压缩，原值与姿势变化语义在 `tests/dependencies.test.ts` 验证。

### 组合对象与成员身份

目标解析支持精确网格 ID、业务 UID 组合对象与实例容器。共享业务 UID 先匹配精确网格，再展开所属父 Group、嵌套 Group 与实例容器子树。`include`、`exclude`、白名单和支撑目标均接受组合 ID。碰撞结果保留真实几何成员 `memberA` 与 `memberB`。

边界、最近点、距离、包含、相交、碰撞与净空查询对组合目标返回保守且可解释的组合结果。共享几何只保留一份底层 BVH，每个实例继续使用独立世界矩阵。

### 受控执行与生命周期

本地宿主支持 `preflight` 与 `submit`。`spatial.apply(mode = "begin")` 及独立 `commit`、`cancel`、`recover` 在本地返回 `CAPABILITY_UNAVAILABLE`，错误详情包含 `fallback = "local-atomic"`。本地提交通过既有静态属性写入路径完成，一次提案形成一个撤销单元。

远程桥接完整支持 `preflight`、`begin`、`commit`、`cancel` 与 `recover`。计算端提交前检查 `readTime`、外部资产 `resolve` 与 `spatialRevision`。权威端校验委托、能力开关、租约、场景与实例身份、修订及批量上限。`DENIED`、`CONFLICT`、`EXPIRED`、`DISABLED` 分别映射为 `FORBIDDEN`、`REVISION_CONFLICT`、`REVISION_CONFLICT` 与 `CAPABILITY_UNAVAILABLE`。跨进程的资源与姿势过期校验依赖单调 `spatialRevision` 和计算端重新求解。

## R6 内部 API 冻结范围

固定从 scene/spatial 导入 createSpatialSnapshot、createSpatialIndex、createSpatialQuery、createCollisionDetector、createPlacementSolver、createCameraAnalyzer、createLayoutSolver 和 createSpatialDiagnostics。八个入口沿用下表参数与返回类型。tests/r6.test.ts 及 benchmarks/app.mjs 作为消费端契约用例。R6 阶段未新增 SDK 导出，I4 已增加 `spatial` 与 `spatial/node` 子路径。缓存、异步建树、dependencies 和 assertFresh 沿用当前辅助接口。Node 线程池单独从 spatial/node 导入。

调用方持有缓存、索引、Worker 池和渲染器。先停止任务再释放资源。保留快照可重建索引。建议按世界矩阵传递，附带依赖，提交前重新取快照并验证版本。保留精度字段、UNKNOWN、null、部分解及结构化错误语义，禁止按无冲突处理不确定结果。后续兼容扩展采用可选参数，破坏性修改需同步迁移消费端及契约测试。

从 Workbench 内部的 `./spatial` 导入。输入使用 Three.js 的 Vector3、Matrix4、Ray、Box3、Sphere、PerspectiveCamera 或 OrthographicCamera。以下示例在 scene 下调用，真实可执行入口见 [CPU 脚本](../../packages/workbench/src/scene/spatial/benchmarks/cpu.ts) 与 [独立浏览器应用](../../packages/workbench/src/scene/spatial/benchmarks/app.mjs)。

```ts
import {BoxGeometry, Mesh, Ray, Vector3} from 'three'
import {assertFresh, createGeometryCache, createPlacementSolver,
  createSpatialIndex, createSpatialQuery, createSpatialSnapshot} from './spatial'

const item = new Mesh(new BoxGeometry())
item.position.y = 3
const floor = new Mesh(new BoxGeometry(6, 0.25, 6))
floor.position.y = -0.125
const cache = createGeometryCache(64)
const capture = () => createSpatialSnapshot([item, floor], {cache, sceneVersion: '42'})
const index = createSpatialIndex(capture())
try {
  const query = createSpatialQuery(index)
  const hit = query.raycast(new Ray(new Vector3(0, 6, 0), new Vector3(0, -1, 0)))
  const plan = createPlacementSolver(index).dropToGround(item.uuid, {supportId: floor.uuid})
  assertFresh(plan.dependencies, capture())
  console.log(hit?.objectId, plan.status, plan.world.elements[13])
} finally {
  index.dispose()
  cache.dispose()
}
```

## 数据类型

- `createSpatialSnapshot(input, options?) → SpatialSnapshot` 支持 Object3D、根对象数组和 BufferGeometry。选项含 sceneVersion、time、cache、previous、id、include、onInvalid、authority 和 Budget。默认遇到非法几何抛错。使用 onInvalid 为 collect 时，在 issues 保留错误并排除无效输入。nodes 保存层级，objects 保存可查询网格和实例。独立根外部父级参与矩阵和可见性求值。可用 `index.update(createSpatialSnapshot(roots, {cache, previous: index, sceneVersion}))` 复用未变化对象，previous 与 cache 应来自同一会话。
- `sampleAnimationSnapshot(root, clip, time, options?)` 克隆骨架并独立求值单段动画。时间须在片段范围内。传入已转换单位的 AnimationClip。宿主混合动画可直接提交求值后的场景。
- `modelingMesh(packet, objectId, resourceId, version)` 生成空间层可读取的独立 Mesh。射线结果 modelingFace 返回源面编号。
- `createGeometryCache(capacity?, maxBytes?)` 提供 stats、invalidate、dispose。缓存与索引均由调用者持有。`createSpatialIndex(snapshot)` 提供 get、visit、search、update、dispose。`buildSpatialIndex(snapshot, {worker,signal,timeoutMs,maxTriangles})` 返回 Promise。浏览器 worker 工厂可返回 `new Worker(new URL('./staticMeshPicking.worker', import.meta.url), {type: 'module'})`，路径相对 scene 下的调用文件。缓存替换、淘汰、invalidate、缓存 dispose 和索引 dispose 会复位 `three-mesh-bvh` 的模块级根缓冲视图；复位函数属于内部实现，不增加顶层 API。
- `dependencies(snapshot)` 和 `assertFresh(dependencies, current)` 比对场景、时间、对象、层级、可见性、材质、资源与变换。摄影机建议还返回 cameraVersion，提交时由宿主核对摄影机身份、世界矩阵和投影。

## 方法

| 工厂 | 方法与主要参数 | 返回值 |
|---|---|---|
| createSpatialQuery(index) | getBounds(id)、getWorldBounds(id)、getCombinedBounds(ids)，另有 boundsOf、resizeBounds、compareBounds，后两者接受 Box3、Sphere、OBB | 局部或世界 AABB、OBB、球，组合返回世界 Box3 |
| 同上 | raycast(ray, options)、raycastAll、raycastBatch(rays, options) | 最近命中或 null、全部命中、逐射线首命中。含对象、资源、实例、面号、世界点、法线、UV、重心、距离和版本 |
| 同上 | closestPoint(id,p)、nearestObject(p)、nearestObjects(p)、distanceBetween(a,b)、distanceToSurface(id,p) | 表面命中、最近点对与表面距离 |
| 同上 | queryBox(box)、querySphere(sphere)、queryRadius(p,r)、findObjectsInRegion(box)、findObjectsInDirection(origin,direction) | 候选对象或沿射线去重的 ID |
| 同上 | intersects(a,b)、containsPoint(id,p)、containsObject(a,b) | boolean 或未知值 null |
| createCollisionDetector(index) | checkCollision(a,b)、checkCollisions(pairs 或 options)、findOverlaps、findIntersections、checkClearance、validateTransform(id,world,options) | CollisionResult 或数组。预检支持网格、实例和组，校验随动后代并只返回冲突，零间距允许接触 |
| 独立碰撞函数 | collide、collideMeshes、collidePrimitives、collidePrimitiveMesh、containsMeshPoint | sphere 使用 center、radius，capsule 使用 start、end、radius，aabb 使用 min、max，obb 使用 center、halfSize、rotation 四元数。每个基本体需 id 和 type |
| createPlacementSolver(index) | findGround(point)、dropToGround、placeOnSurface、snapToSurface、snapToVertex、snapToEdge、snapToFace、alignToNormal、placeAgainstWall | 点查询或 PlacementResult。对象方法接收 objectId 和选项，常用 supportId、offset、world、clearance、maxDistance、direction、contactPoint |
| 同上 | alignObjects、distributeObjects、spaceObjects、arrangeGrid | 输入 ID 数组和 axis、space、referenceId、fixedIds、anchor、mode、spacing、columns 等对应选项。返回各对象变换、可表达的 localTRS、依赖与冲突 |
| createCameraAnalyzer(index) | projectPoint(camera,p)、unprojectPoint(camera,ndc)、screenRay(camera,ndc2)、getScreenBounds(camera,ids)、isInFrustum(camera,id) | NDC、左上原点归一化屏幕坐标、射线和裁切 |
| 同上 | analyzeVisibility、analyzeOcclusion、findOccluders、measureScreenCoverage、analyzeComposition、analyzeCharacterFraming | 前两项输入 camera、ids、{width,height,renderer?,signal?}。传 renderer 启用 WebGL。构图可传 safeMargin 和 front |
| 同上 | fitCameraToObjects、suggestCameraDistance、suggestCameraTransform、evaluateCameraCandidates | 目标 ID 数组，direction 从主体指向摄影机。frameFill 为投影线性尺寸比例。候选按碰撞、裁切、遮挡与覆盖排序 |
| 同上 | analyzeCameraTimeline({start,end,step,subjectIds,sample,maxSamples,timeoutMs,onProgress,signal}) | sample 返回 {camera,index} 或 Promise。返回首次出画、区间、最大遮挡和最小覆盖 |
| createLayoutSolver(index) | findFreeSpace、findPlacementCandidates、findAvailableSurface、solveLayout | 单项支持 ID 或尺寸向量，批量输入 ID 数组。选项包括 region、rotations、step、mode、center、radius、reserved、fixed、supportId、clearance。搜索状态 FOUND、NO_SOLUTION、BUDGET_EXCEEDED、INVALID_INPUT、UNKNOWN。批量状态 COMPLETE、PARTIAL、NO_SOLUTION |
| createSpatialDiagnostics(index) | analyze({include,exclude,allowed,supports,reserved,cameras,severity,clearance,tolerance,occlusionThreshold}) | issues 含 code、ids、severity、repair 和可选测量值。supports 为对象与支撑 ID 对 |

compareBounds 计算两个闭包围体之间的距离与最近点，重合区域的距离为零。resizeBounds 不改变输入，负数表示收缩。containsObject 对开放外壳或无法确定的边界返回 null。

QueryOptions 支持 include、exclude、visibleOnly、types、ancestor、region、maxDistance、limit。命中按距离、对象 ID、面号排序。方向、距离与作用范围依各查询适用。碰撞允许 whitelist 对象对。放置状态为 placed、no-support、unstable 或 blocked。UNKNOWN 始终保留为不确定结果。

默认计算预算为 30 秒、500 万三角形、10 万候选和 512 MiB 估算分配量，单网格上限 500 万面、标识数量上限 10 万、批量射线上限 10 万、并发 Worker 上限 4。布局默认 1000 次候选，硬上限 10 万。批量对象上限 512。取景候选最多 128，时间采样默认 240 帧，显式最多 10000 帧。分辨率乘主体数最多 8388608 像素，CPU 另限制候选对象数乘像素数。单次射线结果最多 10 万项。批量射线和多对象最近点在同一调用内共享预算。显式指定 maxTriangles 的射线按 BVH 实际访问面计费，小网格默认快速路径按候选总面数保守计费。场景碰撞遇到预算耗尽时在首个未完成的对象对返回 UNKNOWN 并停止扫描。预算在函数或阶段边界检查，非抢占式。

异常通过 SpatialError.code 区分 INVALID_INPUT、INVALID_GEOMETRY、INVALID_TRANSFORM、UNSUPPORTED_GEOMETRY、OBJECT_NOT_FOUND、STALE_SNAPSHOT、BUDGET_EXCEEDED、ABORTED、DISPOSED、CAPABILITY_UNAVAILABLE 等。碰撞预算耗尽可用 UNKNOWN 和 reason 表示，调用者须同时检查状态与异常。

## R2 与 R5 接口

`classifyMeshTopology(index.get(id), options?)` 返回 state、shellCount 和可选 reason。状态为 CLOSED、OPEN、NON_MANIFOLD、SELF_INTERSECTING、DEGENERATE 或 UNKNOWN。只有有充分证据的表面接触和横穿可独立于体积分类返回。凸体最小分离量检查 method 为 convex-sat 且 separationVerified 为 true，向量作用于第二个对象。

`createPlacementSolver(index).dropToGround(groupId, {supportId, requireStable:true})` 允许两个 ID 均为组。centerOfMass 用目标局部坐标表达。布局可按组搜索并验证各随动部件。摄影机的 `analyzeGroupVisibility(camera, groupIdOrIds, {width, height, renderer})` 合并重叠投影，返回单个主体的成员、遮挡物、可见与独立参考像素。无渲染器时执行 CPU 采样。

```ts
import {createNodeSpatialPool} from './spatial/node'
import {createSpatialSnapshot, dependencies, assertFresh, scopedBudget} from './spatial'
import {BoxGeometry, Mesh} from 'three'

const item = new Mesh(new BoxGeometry())
const capture = () => createSpatialSnapshot(item, {
  sceneVersion: '7',
  id: () => 'chair-01',
  authority: {
    sceneId: 'set-A',
    resource: () => ({id: 'chair', geometryRevision: 'g3', materialRevision: 'm2'}),
  },
})
const pool = createNodeSpatialPool(2, 16)
try {
  const scope = scopedBudget({maxBytes: 64 * 1024 * 1024, timeoutMs: 5000})
  const index = await pool.buildIndex(capture(), scope)
  try {
    const reference = JSON.parse(JSON.stringify(dependencies(index)))
    assertFresh(reference, capture())
  } finally {
    index.dispose()
  }
} finally {
  await pool.dispose()
}
```

示例仅有一个节点。实际项目按节点和网格分别返回稳定键与资源修订，几何、材质或实例顺序改变时更新相应版本。未使用 authority 时保留进程内身份。dependencies 包含全快照的节点和对象，assertFresh 对序列化表示进行严格比较，传输时应保持字段顺序。

`scopedBudget(options)` 为一次任务生成共享计数器。向后续调用传入同一返回值或其对象展开副本。每次新任务单独创建，避免沿用过期信号和截止时间。maxTriangles、maxCandidates、maxBytes 硬上限分别为 5000 万、100 万和 4 GiB，具体子模块另有上限。几何缓存 stats 的 bytes、evictions、refits 分别为当前缓冲字节、累计淘汰次数及累计复用树拓扑的次数。持有旧快照会延长旧缓冲生命周期。Node 池默认 2 线程、32 个等待任务，最多 4 线程、1024 个等待任务。stats 区分 running、queued、stopping 与 workers。取消返回后释放线程可能仍在进行，关闭时等待 dispose。

## 凹形网格定向复核

单对查询支持 `detector.checkCollision(a, b, {refineDirection: new Vector3(1, 0, 0)})`。方向为非零有限世界向量，作用于第二个物体。仅采纳经重新碰撞检测确认的更短位移，保留 conservative 精度。详见 [验证与限制](regression-followup.md)。

## 全局最小平移

单对 checkCollision 和 collideMeshes 可传 {globalMinimum: true}，与 refineDirection 互斥。保持 A 固定，对 B 应用世界空间 separationVector。有效解返回 method 为 mesh-global 且 separationVerified 为 true。候选特征按当前搜索半径剪枝，最终候选执行一次完整网格复核。只有复核为 TOUCHING、距离为零且精度为 exact 时返回 exact，其余通过复核的结果返回 conservative。预算耗尽时返回 UNKNOWN 与 BUDGET_EXCEEDED，数值不确定时返回 UNKNOWN 与 NUMERIC_UNCERTAINTY。UNKNOWN 需重新评估。详见 [调用与预算](global-and-gpu.md) 与 [本轮实测](optimization-and-telemetry.md#后续复测)。

## 内存与分配遥测

| 接口 | 参数 | 返回值 |
|---|---|---|
| observeMemory() | 无 | Node 返回 status、source、heapUsed、heapTotal、external、arrayBuffers、rss。Chromium 回退到 performance.memory，source 为 chromium-performance，external、arrayBuffers、rss 为 null |
| createMemoryTracker() | 无 | 返回 reset()、sample()、snapshot()。snapshot() 含 status、source、samples、baseline、current、peak 与相对基线的 delta |

创建跟踪器和 reset() 各记录一次基线并把 samples 置为 1。sample() 更新当前值、累加 samples 并逐字段保留峰值。snapshot() 的 delta 以峰值为准，即 peak 减去 baseline，不可用字段为 null。运行时不提供 process.memoryUsage 或 performance.memory 时，observeMemory() 返回 {status: 'unavailable', code: 'CAPABILITY_UNAVAILABLE', message}。跟踪器在任一状态不可用时，snapshot() 返回 CAPABILITY_UNAVAILABLE。

复测入口为 benchmarks/memory.ts --triangles=100000,1000000、benchmarks/webglMemory.mjs 与 benchmarks/browser.mjs。WebGL 分配统计记录客户端 API 请求的缓冲区、纹理和渲染缓冲字节，并覆盖 `renderbufferStorageMultisample`、`texStorage2DMultisample` 与 `texStorage3DMultisample` 的方法可用性。当前 Chromium WebGL2 不提供 `texStorage2DMultisample` 和 `texStorage3DMultisample`，探针返回 `CAPABILITY_UNAVAILABLE`；宿主提供方法时观察器会计数。WebGL 本身不提供单上下文驱动显存查询；macOS 的 `benchmarks/browser.mjs` 读取 `ioreg` 的 `IOAccelerator` 系统级性能统计，设置 `DB01_DRIVER_PROBE=1` 时增加 8192×8192 RGBA8 纹理分配探针。驱动统计包含其他进程与分配器缓存，客户端请求字节与驱动字段需分别记录。
