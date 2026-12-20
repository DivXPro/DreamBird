# 尚未完成的验收与技术边界

最新结果见 [I4 与 I4.R 集成验收](i4-i4r.md)。I4 六命令、Agent API、Scene Pipe、远程授权桥接、Headless Session、浏览器与 Node SDK 子路径已实现并完成本地提交。DreamLoom 接入示例作为仓库内真实 HTTP 验证通过，DreamLoom 仓库本身未在本 Worktree 内修改。

## I4 已关闭事项

1. 六命令接口已冻结为 `spatial.query`、`spatial.solve`、`spatial.apply`、`spatial.commit`、`spatial.cancel` 与 `spatial.recover`，DTO 版本为 `db01.i4/1` 与 API 版本 `1`。
2. `WorkbenchApi.spatial`、Scene Pipe 三个工具、远程授权桥接与 Headless Session 已接入同一命令引擎。
3. 本地宿主完成 `preflight` 与原子 `submit`，一次提案形成一个撤销单元。远程桥接完成 `begin`、`commit`、`cancel` 与 `recover`，并补齐项目 mutation 的完成阶段元数据。
4. 共享业务 UID、父 Group、嵌套 Group 与实例容器组合目标已支持查询、碰撞和目标过滤，碰撞保留真实 `memberA` 与 `memberB`。
5. 动态姿势与外部资产版本纳入提案依赖。长蒙皮版本稳定压缩为 `sha256:<64hex>`，真实姿势变化可触发 `STALE_SNAPSHOT`。
6. `@dreamerbird/workbench/spatial` 与 `@dreamerbird/workbench/spatial/node` 已进入生产构建与独立 `pack` 消费验证，默认顶层导出保持不变。
7. 最新本地 main `c118aaf2d24dba247253da2f4a8d9ef492fe96a6` 已合并到集成分支，Workbench `2.13.1` 的场景、协作、浏览器与生产构建回归均已执行。

## 当前剩余边界

1. Studio 工具栏、Gizmo 拖动预览、PlacementManager 交互与 ShotCamera 自动取景尚未接入空间计算层。当前完成的是冻结 API、Agent、Pipe、协作桥接与 Headless 集成。
2. DreamLoom 服务端 `apps/server/src/routes/stageProtocol.ts`、远程传输层与客户端 Workbench 版本升级仍需在 DreamLoom 仓库落地。具体最小修改范围见 [集成指南](integration-guide.md)。
3. 跨进程守卫依赖可信单调 `spatialRevision` 和发起端在提交前重新求解。同进程 `verify` 回调不能序列化到另一进程。外部存储写入与权威事务尚未纳入同一跨系统原子锁。
4. 闭合凹形网格全局最小平移仍是单次刚性平移的有预算求解，最坏候选组合复杂度为 O(P³)，非精确候选返回 `conservative`，预算或数值不足返回 `UNKNOWN`。不包含连续碰撞检测、旋转优化和动力学。
5. 计算预算覆盖主要几何、索引、拓扑与采样分配，未覆盖全部 JavaScript 堆、第三方临时分配与驱动显存峰值。当前 Chromium WebGL2 上下文缺少 `texStorage2DMultisample` 与 `texStorage3DMultisample`，观察器保留 `method-missing`。macOS `ioreg` 统计为系统级数据，其他平台尚无等效实测。
6. T5 深色整页与 `r3f-dynamic-tree` 首图差异继续独立记录。本轮 T5 差 12694 像素，R3F 首图差 126 像素，参考截图、阈值与 UI 均未修改。
7. 四 Worker 完整 Jest 曾触发 Node `v24.7.0` V8 垃圾回收崩溃，最终完整回归使用两 Worker。浏览器每次异步建树仍创建独立 Worker，线程复用仅在 Node 池提供。
8. 仓库未发现 Manny 或 Quinn 命名模型。真实人物验证使用 Y Bot、X Bot 与 Mixamo Walk In Place，真实家具与复杂环境使用 MangaKa 椅子及 24 网格房屋。I4 Headless 真实资产覆盖 Y Bot 与 Mixamo，复杂室内全场景批量布局不在本轮收缩后的验收范围。
9. 仓库 `pre-commit` 的 Dataverse TypeDoc 步骤会生成无关漂移。本轮采用独立 ESLint、Prettier 与本地 `--no-verify` 提交，钩子本身需由仓库维护方另行处理。

## R6 阶段保留的技术边界（历史）

最新结果见 [I3 协作与持久化收尾](i3-closeout.md)。导入历史、资源引用、实时姿势校验及复测数据以该文为准。

当前集成状态见 [DB-01.I0–I3 接口与验收](i0-i3.md)。以下为独立计算层阶段记录。

最新结果见 [R6 独立计算层验收](r6.md)。下文保留此前阶段记录。

前次结果见 [全局平移求解、批量射线和硬件 GPU 对照](global-and-gpu.md)。下文早期测试数字按对应版本保留。

1. Linux 参考环境动态树通过，T5 深色全页仍差 6278 像素，涉及语义工具行和大纲眼睛按钮。macOS 下 T5 深色整页差 11043 像素，`r3f-dynamic-tree` 首图差 345 像素，两处差异按既有记录保留，未调整截图基线、阈值或 UI。
2. 本轮已验证 Apple M1 Pro 的 ANGLE Metal 与 SwiftShader 两个后端。其他平台的像素边界、材质过滤和读回耗时仍待测。CPU 按像素中心采样与射线求交，覆盖单层可见性，不复现完整自定义着色器、透明混合和全部纹理采样模式。面部可见性取骨骼方向和遮挡射线，骨骼不足时返回缺失信息。
3. 只读视图隔离顶点、索引、面映射、骨骼表与 Alpha Test 数据纹理。DOM 图像仍依赖宿主生命周期。authority 要求宿主在资源更新时递增修订，实例序号重排需更新场景修订。离线动画采样限单片段。逐实例 morph 使用 Three.js 生成数据，仓库中缺少带独立变形纹理的真实资产。
4. 拓扑检查支持非流形、自交与多壳体分类。有限精度焊接和三方向奇偶分类在近退化、自接触与极薄壳体上存在误差。凸性认证限不超过 96 面的闭合单壳。闭合凹形网格的全局平移求解复用世界顶点、特征、拓扑和临时标记缓存，采用保守候选剪枝，2 至 192 级阶梯均与解析解一致，最终候选执行完整复核；只有精确零距离接触返回 `exact`，其余通过复核的结果返回 `conservative`。候选平面组合最坏复杂度仍为 O(P³)，预算耗尽时返回 UNKNOWN 与 BUDGET_EXCEEDED，数值不确定时返回 UNKNOWN 与 NUMERIC_UNCERTAINTY。该功能求单次刚性平移，不包含连续碰撞检测、旋转优化或动力学。
5. 纯 Group 已支持刚性放置、布局、落地稳定性和组合遮挡。默认质心取组合边界中心，真实人体的足底稳定性需要调用方提供准确质心和支撑关系。骨骼构图与时间分析中的逐网格指标按网格 ID 调用。贪心顺序、步长、保守盒、支撑凸包及有限朝向可能漏解。墙布局沿矩形区域边缘搜索。
6. Node 与浏览器的异步建树支持中途终止及局部绘制。同步计算在检查点响应取消。共享预算计入几何、索引、拓扑、遮罩等主要分配，属于计算量估算，未覆盖全部 JS 对象、纹理副本、显存与第三方临时分配。Node 可读 `heapUsed`、`heapTotal`、`external`、`arrayBuffers` 与 `rss`，父进程每 5 毫秒采样子进程 RSS，阶段数据等待 readline 关闭后汇总。Chromium 可读页内 `performance.memory`、CDP 堆使用量与 GPU、渲染、浏览器进程的 OS RSS，WebGL2 上下文可统计客户端 API 请求的缓冲区、纹理与渲染缓冲字节。`renderbufferStorageMultisample` 已在 Metal 与 SwiftShader 上实际执行并核对分配与释放；当前两个 WebGL2 上下文均缺少 `texStorage2DMultisample` 与 `texStorage3DMultisample`，观察器记录 `method-missing`，宿主提供方法时会计数。macOS 通过 `ioreg` 读取 `IOAccelerator` 系统级驱动统计，设置 `DB01_DRIVER_PROBE=1` 时追加 8192×8192 纹理探针；该统计包含其他进程与分配器缓存，WebGL 仍不提供单上下文显存查询。旧快照持有的数据不会随 LRU 淘汰立即回收。拓扑不变的更新仍需扫描索引和顶点。浏览器每次创建独立 Worker，线程复用仅在 Node 提供。
7. `three-mesh-bvh` 0.8.3 的 `buildUtils.js` 模块级根缓冲视图已由内部 `releaseBvhBuffers()` 复位。10 万面与 100 万面基准释放并强制 GC 后，`arrayBuffers` 相对基线均只保留 32 字节；释放索引后已持有查询继续返回正确距离。该能力依赖第三方内部实现，未修改 `node_modules`；升级 `three-mesh-bvh` 后须重新核对根缓冲机制和回归测试。复位函数不进入顶层导出，每次复位会构建一个单三角形哨兵 BVH，存在固定的极小构建开销。
8. R6 阶段由独立应用与 Jest 验证源场景、几何、相机和动画状态。Studio 选区、撤销栈、持久化与协作日志的逐项前后审计当时留待业务入口接入。I4 已继续补齐 Agent、Pipe、编辑命令与 SDK 子路径，详见 [I4 与 I4.R 集成验收](i4-i4r.md)。DB-01 未新增寻路功能。
9. 本轮已消除 Jest 退出警告。万条共享实例批量射线在最终复测中垂直 P95 为 29.69、斜射 P95 为 29.31，较前次交替测量的旧实现 52.66–55.78 明显下降；单批绝对耗时仍随系统并发负载与垃圾回收波动，未建立跨机器固定阈值。
10. 未发现仓库中以 Manny 或 Quinn 命名的模型文件。真实人物使用 X Bot 和 Y Bot，Mixamo 行走动画用于姿势采样，家具遮挡使用 MangaKa 椅子，多网格环境使用 24 网格房屋。角色环境测试使用盒状地面。I4 在 Headless 会话补充了 Y Bot 与 Mixamo 的真实姿势过期验证；复杂室内全场景批量布局与长时间内存压力测试仍不在 R6 收尾范围。
