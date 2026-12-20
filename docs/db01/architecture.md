# DB-01 空间计算层

当前集成结果见 [I4 与 I4.R 集成验收](i4-i4r.md)。I4 分支从 `6d7019b8abfe5f2612b4957dd425af3a770e06c3` 建立，并合入本地 main `c118aaf2d24dba247253da2f4a8d9ef492fe96a6`，对应 `@dreamerbird/workbench` `2.13.1`。以下先记录 I4 集成结构，再保留 R6 独立计算层结构。

## I4 与 I4.R 集成结构

集成层保持空间计算只读，并通过既有编辑命令、共享场景总线、权威租约与撤销历史完成受控执行。模块依赖方向为宿主适配、命令引擎、空间计算、只读快照与索引。空间层不反向依赖 Studio UI、Agent 命令注册表或 DreamLoom 服务端代码。

|层级|主要文件|职责|
|---|---|---|
|公共契约|`spatial/dto.ts`、`spatial/commandEngine.ts`、`spatial/index.ts`|冻结六命令、51 项查询、18 项求解、DTO、预算检查和提案解析|
|组合目标与场景捕获|`spatial/targets.ts`、`spatial/integration.ts`|把共享场景描述、外部资产解析与组合业务 UID 转为只读快照|
|Headless 会话|`spatial/headless.ts`、`spatial/node.ts`|包装共享总线、Node Worker 池、捕获、提案派发、取消和释放|
|本地 Agent 宿主|`agent/runtime/localSpatialHost.ts`、`agent/spatialDto.ts`、`agent/api.ts`|向 `WorkbenchApi.spatial` 提供六个方法，执行本地预检与原子提交|
|Scene Pipe|`agent/commands/pipe.ts`、`agent/pipe/runner.ts`|暴露 `spatial_query`、`spatial_solve` 与 `spatial_apply`|
|远程授权桥接|`agent/remoteSpatialBridge.ts`、`agent/spatialBridgeProtocol.ts`、`agent/editBridge.ts`|把委托 Agent 的空间意图转换为共享编辑事务、租约与恢复请求|
|共享权威协议|`collaboration/spatialBridge.ts`、`collaboration/protocol.ts`、`collaboration/sharedEditBus.ts`|校验身份、权限、场景修订、资源版本、租约、批次上限与实时守卫|

公开命令为 `spatial.query`、`spatial.solve`、`spatial.apply`、`spatial.commit`、`spatial.cancel` 与 `spatial.recover`。`spatial.query` 与 `spatial.solve` 只返回 JSON 结果或提案。`spatial.apply` 的 `preflight` 在宿主内重新捕获并校验提案，不取得租约，不进入撤销栈和事务审计。`submit` 以一次原子编辑提交提案。`begin`、`commit`、`cancel` 与 `recover` 在具有租约能力的远程或共享权威路径执行；本地宿主返回结构化的 `CAPABILITY_UNAVAILABLE`。

提案以 `cursor` 标识场景、实例与修订，以全量 `dependencies` 记录场景版本、采样时间、节点、对象、层级、变换、资源与外部资产版本。对象位置、旋转和缩放以可写属性补丁表达，并保留可表达时的局部 TRS 与完整世界矩阵。提交前 `assertSpatialProposalFresh` 比较当前捕获，拒绝场景身份变化、修订漂移、源节点变更、资源替换、外部资产修订变更和动画姿势变化。长蒙皮版本使用稳定摘要，避免把大体积骨骼表直接放入传输依赖，同时保留真实姿势变化检测。

组合目标解析优先匹配精确网格 ID。业务 UID 未命中精确网格时，依次解析所属父 Group、嵌套 Group 与实例容器子树。查询和求解返回组级保守结果，碰撞结果保留真实几何成员。共享几何继续复用同一 BVH，实例只维护独立世界矩阵。

Agent、Scene Pipe 与远程桥接共享同一命令契约。权限关闭时返回 `CAPABILITY_UNAVAILABLE`。委托校验失败返回 `FORBIDDEN`。租约、场景、实例或资源冲突返回 `REVISION_CONFLICT`，在空间层内部仍保留 `STALE_SNAPSHOT`、`ABORTED`、`BUDGET_EXCEEDED` 等细分原因。`recover` 只查询同一待提交请求的回执，避免响应丢失后重复写入。

浏览器包通过 `@dreamerbird/workbench/spatial` 导出统一计算与 Headless 会话。Node 包通过 `@dreamerbird/workbench/spatial/node` 导出 `createNodeSpatialPool`，实际执行 `worker_threads` 建树。两者复用 `spatial.mjs` 与 `spatial.node.mjs` 产物。SDK 顶层 `index` 导出、包版本与场景序列化格式保持原状。

## 独立计算层阶段记录（R6）

最新结果见 [I3 协作与持久化收尾](i3-closeout.md)。导入历史、资源引用、实时姿势校验及复测数据以该文为准。

当前集成状态见 [DB-01.I0–I3 接口与验收](i0-i3.md)。以下为独立计算层阶段记录。

最新结果见 [R6 独立计算层验收](r6.md)。下文保留此前阶段记录。

开发基线为本地 main 的 `16784cded0518b547980a2ce06338ea4ee446329`，包含 `d2a693457`。分支为 `codex/db01-spatial`。源码以 `packages/workbench/src/scene/` 为下列相对路径的起点。统一入口为 [spatial/index.ts](../../packages/workbench/src/scene/spatial/index.ts)。本分支未增加依赖，使用 Three.js 0.187.0 和 three-mesh-bvh 0.8.3。

## 数据与调用关系

1. 宿主传入 Three 场景根、多个根、单个几何体或已求值的建模数据。坐标为右手系，+Y 向上，+Z 为模型正面，摄影机沿局部 −Z 观察。沿用建模内核的米制，采样时间按秒计，角度按弧度计。列向量先乘局部矩阵再乘父级世界矩阵。祖先矩阵从当前 TRS 或显式矩阵计算，不调用源对象的 updateMatrixWorld。
2. `snapshot.ts` 保存节点层级、局部和世界矩阵、展开的网格实例、材质副本、骨骼位置、资源与修订。实例键为对象 ID 加 # 和实例序号。业务 ID 通过 id 回调或 userData.spatialId 传入，缺省 UUID 仅在对象生命周期内稳定。快照保留遮挡计算使用的材质字段，隔离 Alpha Test 数据纹理、矩阵及版本。DOM 图片仍由宿主管理。记录、列表、局部和世界矩阵及其元素、对象包围盒及端点均冻结。readonly.ts 通过只读视图提供标量访问。显式访问几何 array 返回副本，骨骼表不提供写方法，BVH 的 refit 对外禁用。
3. `cache.ts` 按几何引用、属性身份、属性版本、分组、绘制范围与资源版本缓存私有几何，默认 LRU 上限为 128 项和 256 MiB，按属性、索引、面映射和已建树缓冲字节淘汰。相同拓扑的 Float32 位移复制旧树，按变化顶点原位置覆盖的节点更新边界。全范围变动使用整树 refit。拓扑、绘制范围变化则重建。静态几何只在失效时复制。索引为 indirect，BVH 缓存在弱引用表，实例和变换更新共享该树。逐实例形变从 morphTexture 读取权重，在同一实例容器内按姿势复用几何与 BVH。修改缓冲区后需设置 needsUpdate 或递增资源版本。姿势网格按采样烘焙形变与骨骼权重，不复用绑定姿势。显式时间值只记录采样时刻，独立播放由 adapters/animation.ts 完成。`three-mesh-bvh` 0.8.3 在 `buildUtils.js` 中保留模块级根缓冲视图；空间层在 BVH 构建、缓存替换与淘汰、失效、缓存释放和索引释放后调用内部 `releaseBvhBuffers()`，以单三角形哨兵替换这些视图。该函数不进入统一顶层导出，也不修改依赖文件。
4. `spatialIndex.ts` 沿最长轴分割对象包围盒。当对象集合不变时，update 跳过复用的叶子，自底向上对每个受影响的祖先重算一次边界。传入 previous 时，按 ID、资源、姿势、层级、材质以及局部和世界矩阵匹配旧记录。添加或删除对象时重建对象树。同步构建按需创建几何树，异步入口可复用现有拾取 Worker。Worker 拷贝后转移数组，结束、失败、超时与取消均终止任务并解除监听。浏览器按 drawRange 切出索引并还原原始面号。Node 的独立入口 node.ts 负责 worker_threads 排队、复用和终止。未提供线程时在每个几何构建前让出事件循环。
5. 查询使用对象树筛选后进入局部 BVH。限制个数的最近邻查询先访问下界较小的分支，以当前最远入选距离剪枝，保留等距候选。最近点和网格间距以变换到世界空间的三角形、线段和点求值，节点下界也在世界空间计算。世界 AABB 来自局部盒角点变换，可能宽于模型。OBB 在剪切下退回世界轴对齐盒并标记 conservative。球体包围整个 OBB。区域查询返回包围体候选。
6. 碰撞沿 BVH 同步遍历网格，检查三角形相交和共面裁剪。检查焊接后的边方向、顶点邻接、重复面、壳体和自交，点分类按三个方向奇偶投票。接触容差取最小非零边长的 1e−9、坐标绝对量级乘 16 倍机器精度及最小正数中的最大值。不超过 96 面且通过单壳凸性检查的两个网格采用完整分离轴测试，并平移第二个网格复核表面接触。其余网格的候选轴分离量为保守估计。闭合凹形网格的全局最小平移复用世界顶点缓存、逆矩阵、拓扑、点分类器、表面成员标记和按几何/变换版本校验的全局特征缓存，按当前搜索半径对顶点、面和棱建立保守包围树并筛选候选，再枚举接触平面。最终候选执行一次完整 `measure(candidate, true)` 复核，只有精确零距离接触返回 `exact`，其余通过复核的结果标记为 `conservative`。`surfaceMembership()` 遵守 `drawRange` 并复用临时标记数组。开放体或预算不足保留 UNKNOWN。实体间碰撞距离为零，网格表面距离可在包含时大于零。
7. 放置按三角形投影重合区域的顶点和交点求首接触，稳定性按支撑凸包与质心投影估计。默认质心取组合边界中心。纯组沿父链展开随动网格，手工固定世界矩阵的分支保留原位。排列基于参考父坐标系或世界坐标。布局在有界候选集上按输入次序贪心选取，按随动子树的合并边界确定采样点，逐网格复核整组世界变换。失败对象恢复原位后迭代撤回被阻挡的建议。诊断读取同一快照。所有求解只产生返回值。
8. 摄影机先在齐次裁剪空间裁剪实际三角形。CPU 按像素中心发射有近远界限的射线。WebGL 用临时场景、几何副本、标识材质与离屏深度目标分别绘制整场和各主体。读取颜色标识后统计遮挡来源。组合主体按成员像素并集计数，参考渲染保留全部成员之间的深度关系。材质规则见能力矩阵。时间分析按回调获取机位与索引，不访问 Studio 播放头。
9. `telemetry.ts` 提供只读内存观测。Node 读取 `process.memoryUsage`，Chromium 回退到 `performance.memory`，不可用时返回 `CAPABILITY_UNAVAILABLE`。`benchmarks/memory.ts` 在启用 `--expose-gc` 的独立子进程中记录快照、BVH、查询与释放阶段，并由父进程采样阶段 RSS。`benchmarks/webglMemory.mjs` 与 `browser.mjs` 记录 WebGL2 客户端 API 请求字节、页内堆、CDP 堆与 GPU、渲染、浏览器进程 RSS。多重采样观察覆盖 `renderbufferStorageMultisample`、`texStorage2DMultisample` 与 `texStorage3DMultisample`，区分已包装、接口缺失与属性不可写。macOS 通过 `ioreg` 读取 `IOAccelerator` 的系统级驱动统计，可选 `DB01_DRIVER_PROBE=1` 分配 8192×8192 纹理并记录客户端与驱动字段的前后变化；该驱动统计包含其他进程和分配器缓存，WebGL 本身不提供单上下文显存查询。

## 仓库依据与复用边界

| 原实现 | 采用方式 |
|---|---|
| staticMeshIndex.ts:22–46、102–135，staticMeshPicking.ts:80–93，staticMeshPicking.worker.ts:1–25 | 沿用属性版本和间接 BVH 约定，直接复用 Worker 文件。空间快照独立管理缓存，不在源 Mesh 上安装拾取函数。 |
| skinnedMeshPicking.ts:19–67、299，assetLibrary/animationClipForModel.ts:4–55 | 按绑定矩阵、逆绑定和姿势求值。真实测试复用动画位移单位转换。 |
| viewportPicking.ts:8–24、viewportSnap.ts:31、dropPoint.ts:13、rootMotion/ground.ts:63、agent/commands/seatContact.ts:28 | 参考可见性、地面、表面与支撑语义。保持原交互入口独立。 |
| modeling/kernel.ts:67–85、645–873，packages/modeling/crates | 接收现有 WASM Packet 的坐标、索引、UV 和三角形到语义面的映射，不改 ABI。 |
| videoExport/observation.ts:31、135，observationRoots.ts:5，sceneCapture.ts:94，previsTypes.ts:18–22 | 参考独立渲染和画幅，复用 editorOnly.ts 的辅助对象登记查询，避免改变源场景可见性。 |
| aimTargets.ts:31–58、boneAnchors.ts:34–66、anchorsRegistry.ts:19–49 | 保留宿主对象键和骨骼名称，按骨骼别名计算构图，未写入锚点注册表。 |

模块没有挂载 Studio、调用协作写入或引入存储层。SDK 顶层导出、包版本和场景格式均保持原状。
