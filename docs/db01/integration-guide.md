# P4–P5 之后的接入建议

最新结果见 [I3 协作与持久化收尾](i3-closeout.md)。导入历史、资源引用、实时姿势校验及复测数据以该文为准。

当前集成状态见 [DB-01.I0–I3 接口与验收](i0-i3.md)。以下为独立计算层阶段记录。

最新结果见 [R6 独立计算层验收](r6.md)。下文保留此前阶段记录。

当前入口为 `packages/workbench/src/scene/spatial/index.ts`，仅供内部引用。以下路径以 `packages/workbench/src/scene` 为起点。没有注册 Agent、Pipe 命令或新增 SDK 顶层出口。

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
