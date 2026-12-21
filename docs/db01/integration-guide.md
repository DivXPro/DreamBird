# DreamBird 与 DreamLoom 集成指南

最新结果见 [I4 与 I4.R 集成验收](i4-i4r.md)。I4 已提供冻结的六命令契约、Agent API、Scene Pipe、远程授权桥接、浏览器与 Node SDK 子路径以及 Headless Session。DreamLoom 接入可复用仓库中的可执行示例 [dreamLoomSpatial.integration.ts](../../examples/playground/devEnv/dreamLoomSpatial.integration.ts)。

## I4 已提供的接入入口

|接入面|当前入口|宿主职责|
|---|---|---|
|本地 Agent 与 Studio|`WorkbenchApi.spatial`|提供场景描述、批次上限、动画读取与本地提交实现；本地只开放 `preflight` 与 `submit`|
|Scene Pipe|`spatial_query`、`spatial_solve`、`spatial_apply`|沿用已有工具授权，查询参数只传 JSON，应用动作继续走已授权空间命令|
|授权远程 Agent|`agent/editBridge.ts` 的 `editBridgeRegistry(client, {spatial})`|传入 `spatial` 策略、`readTime`、外部资产 `resolve` 与 `spatialRevision`；`spatial: false` 显式关闭能力|
|共享权威服务|`collaboration/spatialBridge.ts` 与共享协议|校验委托、能力开关、身份、租约、场景修订、资源修订、幂等请求与批次上限|
|无头服务|`@dreamerbird/workbench/spatial`、`@dreamerbird/workbench/spatial/node`|创建 Headless Session 与共享 Node Worker 池，提供 `describe`、`dispatch`、`readTime`、`spatialRevision`、`resolve`|
|独立计算模块|`packages/workbench/src/scene/spatial/index.ts`|直接调用 R6 冻结的空间计算函数，自行管理缓存、索引与 Worker 生命周期|

接入端不得序列化 Mesh、BVH、材质、相机对象、函数或 Three.js 宿主对象。跨进程请求只携带带版本的 DTO。计算端重新求解产生提案，权威端只校验与提交提案。

## DreamLoom 最小接入范围

DreamLoom 仓库尚未在本 Worktree 内修改。示例验证了可复制到 DreamLoom 的服务端与客户端调用方式。建议按以下文件范围分步接入。

1. `apps/server/src/routes/stageProtocol.ts`
   - 增加受现有鉴权中间件保护的 `spatial` intent，沿用现有编辑事务信封与错误结构。
   - 接收查询、求解、应用、提交、取消和恢复请求，所有输入使用 `db01.i4/1` DTO 与 Zod 或等效 schema 校验。
   - 将结算交给现有权威事务服务，不新增绕开编辑历史的写入路径。
   - 为委托 Agent 返回显式能力集合。人类会话读取空间查询的权限策略与 Agent 委托策略分开配置。

2. DreamLoom 的 `createRemoteStageTransport()` 及 HTTP 传输实现
   - 增加空间批次通道，传输委托身份、`schemaVersion`、`apiVersion`、`expectedRevision`、`spatialRevision` 与幂等 `requestId`。
   - 传输 `DENIED`、`CONFLICT`、`EXPIRED`、`DISABLED`、`INVALID` 与 `receipt`，保留服务端修订。
   - 对同一 `requestId` 保存预检、租约与提交响应。`recover` 必须返回原回执，避免重复生成编辑事件。
   - 网络重试与取消分离。取消已完成的提交不会被报告为未写入。

3. DreamLoom 客户端依赖与注册
   - 将 `@dreamerbird/workbench` 升级到包含 `spatial` 与 `spatial/node` 子路径的构建版本，本次发布版本为 `2.14.0`。
   - 浏览器本地能力通过 `WorkbenchApi.spatial` 提供。授权 Agent 通过 `editBridgeRegistry(client, {spatial})` 暴露远程命令。
   - 保留 `spatial: false` 作为明确禁用开关。缺少空间能力时返回 `CAPABILITY_UNAVAILABLE`，不改派普通编辑命令。
   - 建议先以 `spatial.query`、`spatial.solve` 和 `spatial.apply` 的 `preflight` 提供只读体验，再开放提交。

4. DreamLoom 资源权威与动画时钟
   - 服务端为共享资源集合维护单调递增的 `spatialRevision`。任何资源替换、外部 GLB 重新上传、动画片段变化或缓存重建都应推进该值。
   - 客户端提供实时 `readTime`。离线场景可传入固定 `time`，在线协作必须读取当前播放头版本。
   - 客户端为外部资产实现 `resolve(item, time)`，返回独立内容根、非空资源修订与动态对象已求值局部矩阵。缺少姿势数据时返回无结果，由空间层报告结构化错误。
   - 跨进程提交前由发起端重新求解并验证新快照。服务端不执行 BVH 或碰撞计算。

5. 权限、租约与过期校验
   - 权威端在预检、租约开始、提交和恢复各阶段复核委托有效性、能力开关、场景身份、对象身份、父子关系、场景修订及资源版本。
   - `expectedRevision` 与 `cursor.revision` 必须显式传递。禁止把客户端声明的版本当作授权依据。
   - 同进程总线可以执行实时 `verify` 回调。跨进程协议必须同时依赖可信 `spatialRevision` 和计算端重新求解，缺失版本时拒绝执行。
   - 外部存储写入与权威事务之间不存在跨系统原子锁。要求强一致的部署应把外部资源版本变更纳入同一权威队列。

## 推荐接入顺序与验收

1. 在 DreamLoom 服务端接入只读 `spatial.query` 与 `spatial.solve`，使用最新 Workbench 制品与真实场景快照。
2. 接入 `spatial.apply(mode = "preflight")`，确认没有租约、撤销记录或事务审计副作用。
3. 接入原子 `submit`，验证一次提交只产生一个撤销单元，且对端刷新后可见。
4. 如产品流程需要确认阶段，再接入 `begin`、`commit`、`cancel` 与 `recover`。在提交中改变播放头、资源修订或对象顺序，确认返回冲突且无写入。
5. 运行 DreamLoom 自身协作与持久化回归，并保留本分支的 T5 与 R3F 截图差异记录。接入验收不得修改既有截图基线。

可先执行本仓库示例验证服务端协议与客户端注册方式。

```sh
export PATH="/Users/huhui/.nvm/versions/node/v24.7.0/bin:$PATH"
pnpm exec tsx --tsconfig examples/playground/devEnv/tsconfig.spatial.json \
  examples/playground/devEnv/dreamLoomSpatial.integration.ts
```

预期输出 `scene = dreamloom-stage`，`beforeRevision = 0`，`submittedRevision = 1`，`committedRevision = 3`，`commandCount = 6`。示例覆盖双 Agent 委托、人类会话禁止查询、禁用 Agent、播放头变化拒绝、资源修订变化拒绝、无审计预检、单次提交、对端同步、撤销、取消租约、提交租约与恢复。

## 兼容性与回滚

本分支保留 `WorkbenchApi` 原有成员，新增 `spatial` 属性与独立子路径。宿主未注册空间能力时，Agent 列表与 Pipe 工具默认不新增空间命令。共享协议增加空间意图与守卫字段，原有事务字段保持不变。部署前确认服务端与所有写入端升级到同一空间能力版本。

回滚时先关闭服务端 `spatial` intent 与 Agent 委托中的空间能力，再停止客户端空间队列。已经完成的提交是普通编辑事务，继续使用原撤销历史。若外部系统持久化了 `db01.i4/1` 请求，回滚前清理待处理队列与幂等记录，保留普通场景与编辑历史格式。

未来 Studio、Gizmo、Agent 与协作权威的详细路径仍可参考下方独立计算层建议。该部分描述基础能力接入位置，I4 的实际冻结入口以上文为准。

## 独立计算层接入建议（R6 阶段）

最新结果见 [I3 协作与持久化收尾](i3-closeout.md)。导入历史、资源引用、实时姿势校验及复测数据以该文为准。

当前集成状态见 [DB-01.I0–I3 接口与验收](i0-i3.md)。以下为独立计算层阶段记录。

最新结果见 [R6 独立计算层验收](r6.md)。下文保留此前阶段记录。

R6 阶段入口为 `packages/workbench/src/scene/spatial/index.ts`，当时仅供内部引用。以下路径以 `packages/workbench/src/scene` 为起点。I4 已在此基础上注册 Agent、Pipe 命令并新增 SDK 子路径出口。

| 调用方 | 建议的最小接入位置 | 职责 |
|---|---|---|
| Studio | WorkbenchViewport.tsx、PlacementManager.tsx | 在场景完成求值后收集可参与的模型根。把 placement key、子网格路径、实例键与资源修订映射到快照。编辑期间只展示候选。 |
| Gizmo | TransformGizmo.tsx、viewportSnap.ts、dropPoint.ts | 拖动时向 validateTransform 传候选世界矩阵。吸附只提供预览，松手时通过原编辑命令提交一次。 |
| Agent API | agent/api.ts、agent/commands/seatContact.ts | 新增只读查询与预检包装层，限制输入规模，转换 Vector3、Matrix4 和错误。响应只传序列化结果，不传 Mesh、BVH 或材质。 |
| Scene Pipe | agent/pipe/parser.ts、agent/pipe/runner.ts | 通过已有工具分发调用与 Agent 同源的查询。布局或取景的应用动作应单独走已授权的编辑入口。 |
| Headless SDK | collaboration/headless.ts、modeling/kernel.ts、spatial/adapters/ | 由宿主加载资源和裁剪动画，使用 CPU 分支。正式子路径导出、包消费者测试与制品声明留给 SDK 集成阶段。 |
| 摄影机 | ShotCamera.tsx、CameraPath.tsx、videoExport/sceneCapture.ts | 复用离线求值上下文，传入相同时间和画幅。隔离渲染器或独占一帧，避免并发修改渲染状态。 |
| 编辑命令 | agent/editCommands.ts、collaboration/editBus.ts | 将可表达的局部 TRS 转成既有变换命令。不可表达的剪切由编辑层决定拒绝或改父级，禁止直接写 matrixWorld。 |
| 协作权威与历史 | collaboration/authority.ts、transactions.ts、sharedEditBus.ts | 复核对象、资源、父子关系、场景修订、租约、写权限和批量约束。由现有事务系统生成一个撤销单元，沿用原重做和冲突策略。 |

## 生命周期

1. 每个工程持有独立的 createGeometryCache 和索引。上传模型、建模 Packet 更新或导入几何释放时主动 invalidate。属性原地写入后调用 needsUpdate。业务资源使用 userData.resourceId 与 userData.version，切换工程时销毁旧缓存与索引。`createGeometryCache().dispose()` 与 `createSpatialIndex().dispose()` 会复位 `three-mesh-bvh` 的模块级根缓冲视图，调用方仍应按所有权释放不再使用的缓存和索引，避免保留旧快照。
2. 选择稳定、唯一、跨客户端一致的对象键。实例 #序号仅在未重排时稳定。宿主维护实例业务键到序号映射，重排后升级场景版本。Group 的 nodes 保留局部和世界变换，getCombinedBounds 可传组 ID。validateTransform 可传组或实例容器 ID，随父级同步变换的子网格一起预检，固定世界矩阵的后代仍作为静态障碍。组合放置直接传组 ID。按人物统计遮挡时调用 analyzeGroupVisibility，传人物根或多个网格 ID。逐网格分析继续使用 analyzeVisibility。
3. 外部播放头求值完成后调用 createSpatialSnapshot，显式提供 time 和 sceneVersion。当大部分对象保持静止时，传 previous 和同一几何缓存复用快照。整组实例持续移动时省略 previous，详见性能报告。单片段离线采样可使用 sampleAnimationSnapshot。多时间点回调自行管理索引生命周期。投影参数变更后由摄影机持有方事先调用 updateProjectionMatrix。
4. 预览前检查 status 和 UNKNOWN。应用前重新取快照并调用 assertFresh。材质、层级或资源变化时丢弃结果并重算。摄影机另核对 cameraVersion。默认属性身份令牌仅在同一进程有效。跨进程时按 [修订接口](api-reference.md) 提供 authority 回调。业务服务须独立取得可信修订和对象身份，不能把客户端宣称的版本当成授权依据。
5. 单独列出允许接触的组合与支撑关系。安全距离为正时明确区分支撑与障碍。部分布局需由调用方决定能否采用，禁止将其转成完整成功。
6. 请求取消由 AbortController 驱动。异步建树通过 worker 工厂创建单任务 Worker，传输独立数组，结束后终止。无头进程单独从 spatial/node 引入 createNodeSpatialPool，在任务关闭时 await pool.dispose()。浏览器入口不依赖 node:worker_threads。调用者拥有 WebGLRenderer、纹理、传入的索引和模型，按各自所有权释放。取消或重启后避免沿用旧任务回调。常驻内存观测使用 `observeMemory()` 或 `createMemoryTracker()`，Node 池与渲染器释放后重新采样，用于区分缓存、第三方模块保留与驱动资源。WebGL 客户端请求字节用于分配回归；macOS 的 `benchmarks/browser.mjs` 通过 `ioreg` 读取系统级 `IOAccelerator` 统计，设置 `DB01_DRIVER_PROBE=1` 可追加 8192×8192 纹理探针。驱动统计包含其他进程和分配器缓存，不能作为单个 WebGL 上下文的独占显存。

## 集成风险和回滚

与 P4–P5 直接重叠的可能位置主要为 devEnv 的类型检查配置、浏览器端口、Playground Vite 配置及 devEnv/sceneRegression/run.mjs 的 Jest 模块扫描参数。三个构建修复提交可独立审查。若主线已有同等修复，整合时按主线保留一个等效入口。运行包依赖构建、测试和截图复核后再合入。空间目录与业务入口独立，回滚可在集成分支按提交倒序 revert，主线未合并时继续使用原 main 即可。无需迁移场景、撤销历史或数据库。
