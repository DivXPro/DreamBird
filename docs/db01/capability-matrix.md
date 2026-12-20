# 功能与证据矩阵

当前集成结果见 [I4 与 I4.R 集成验收](i4-i4r.md)。以下矩阵先列出 I4 集成层能力，再保留独立计算层各阶段结果。

## I4 与 I4.R 验证矩阵

|功能|代码位置|Node.js|浏览器|精确或近似|测试证据|剩余限制|
|---|---|---|---|---|---|---|
|六命令冻结契约与版本 DTO|`spatial/dto.ts`、`spatial/commandEngine.ts`|已测|已测，SDK 子路径打包|结构化精确字段与明确错误码|`commandEngine.test`、`contractCoverage`、解包消费验证|兼容变更仅允许可选字段，破坏性变更需升级版本|
|只读查询与求解命令|`spatial/commandEngine.ts`、`spatial/query.ts` 等|51 项查询、18 项求解已覆盖|经 SDK 子路径可用|沿用 R6 几何与采样精度|`spatialCommands.realStudio`、`spatial.integration`|高级凹形分离仍可能返回 `UNKNOWN`|
|本地 Agent 与 `WorkbenchApi.spatial`|`agent/runtime/localSpatialHost.ts`、`agent/spatialDto.ts`、`agent/api.ts`|已测|真实 Studio 测试通过|本地原子提交，一次提案一个撤销单元|`spatialCommands.realStudio` 5/5|`begin` 等租约命令返回 `CAPABILITY_UNAVAILABLE`|
|Scene Pipe 工具|`agent/commands/pipe.ts`、`agent/pipe/runner.ts`|已测|真实 Studio 测试通过|复用同一命令引擎与校验|`spatialCommands.realStudio` 5/5|只暴露 `spatial_query`、`spatial_solve`、`spatial_apply`|
|远程授权桥接|`agent/remoteSpatialBridge.ts`、`agent/editBridge.ts`|真实 HTTP 已测|可打包|委托、能力开关、版本与租约精确校验|`spatialBridge.integration` 4/4|实时 `verify` 仅在持有实时模型的进程有效|
|生命周期与恢复|`agent/spatialBridgeProtocol.ts`、`collaboration/spatialBridge.ts`|已测|可打包|`apply`、`commit`、`cancel`、`recover` 均含完成阶段元数据|`contractCoverage`、`spatialBridge.integration`|跨进程恢复依赖权威端幂等请求记录|
|Headless Session 与 Node Worker 池|`spatial/headless.ts`、`spatial/node.ts`|真实 Worker 与独立打包均已测|浏览器使用外部 Worker|取消、超时和释放返回结构化错误|`headless.test`、解包消费验证|会话不拥有外部线程池或渲染器|
|组合业务 UID 与嵌套 Group|`spatial/targets.ts`、`spatial/integration.ts`|已测|可打包|精确网格优先，查询为组级保守结果，碰撞保留真实成员|`compositeTargets.test`、`composite.test`、`spatialCommands.realStudio`|组合边界与距离为保守几何结果|
|外部资产与真实动画姿势|`spatial/headless.ts`、`spatial/snapshot.ts`|Y Bot 与 Mixamo 已测|可打包|绑定姿势不被视为当前动画姿势，摘要保留变化语义|`headless.test`、`dependencies.test`、`dreamLoomSpatial.integration`|外部资产解析函数由宿主提供|
|DreamLoom HTTP 接入示例|`examples/playground/devEnv/dreamLoomSpatial.integration.ts`|通过，修订 0、1、3|不涉及|真实 HTTP 权威、WASM、播放头与委托|六命令、撤销、过期与恢复均执行|DreamLoom 仓库尚未合入该示例对应的服务端变更|
|SDK 生产构建与消费者类型|`packages/workbench/package.json`、构建产出的 `spatial.mjs`、`spatial.node.mjs`|独立 `pack` 与解包运行通过|ESM 构建完成|严格类型与 bundler 消费检查通过|`build`、`pack`、`.tmp/i/i4-consumer-verified`|顶层默认导出保持不变，接入方需使用子路径|

## 独立计算层阶段验证矩阵

最新结果见 [I3 协作与持久化收尾](i3-closeout.md)。导入历史、资源引用、实时姿势校验及复测数据以该文为准。

当前集成状态见 [DB-01.I0–I3 接口与验收](i0-i3.md)。以下为独立计算层阶段记录。

最新结果见 [R6 独立计算层验收](r6.md)。下文保留此前阶段记录。

前次结果见 [全局平移求解、批量射线和硬件 GPU 对照](global-and-gpu.md)。下文早期测试数字按对应版本保留。

路径相对 `packages/workbench/src/scene/spatial/`。浏览器列区分实际 Chromium 专项与可通过打包使用的纯计算路径。验收证据和复测命令见 [验收报告](acceptance-report.md)。

| 功能 | 代码位置 | Node.js | 浏览器 | 精度 | 测试证据 | 剩余限制 |
|---|---|---|---|---|---|---|
| DB-01.1 快照、层级、实例、姿势 | snapshot.ts、adapters/animation.ts | 支持 | 已测 | Three 顶点求值 | core、review、isolation、app.mjs | 独立实例形变在 Node 测试，单片段适配器 |
| 对象树、共享 BVH、失效和异步构建 | spatialIndex.ts、cache.ts、worker.ts、node.ts | 线程池已测 | Worker 已测 | 间接索引，局部绘制保留面号 | resources.test、resources.ts、app.mjs | 同步建树无法抢占 |
| BVH 模块级根缓冲释放 | cache.ts、spatialIndex.ts | 子进程 GC 已测 | 释放路径已测 | 单三角形哨兵替换第三方静态视图 | resources.test、memory.ts | 依赖 three-mesh-bvh 0.8.3 内部实现，升级需复测 |
| 包围体、区域、射线、最近点、间距 | bounds.ts、query.ts、distance.ts | 已测 | 已测 | 候选盒保守，表面按世界三角形求值 | query、core、review、角色采样 | 剪切 OBB 有保守标记，区域候选需进一步窄相位 |
| 建模数据 | adapters/modeling.ts | WASM 已测 | 可用 | 保留面编号 | query、kernel.test、ABI 脚本 | 仅消费已三角化结果 |
| DB-01.2 基本体、网格、间距与预检 | collision/ | 已测 | 人物与地面已测 | 球与胶囊解析，盒转三角形，已认证凸网格 SAT，其他网格分离量保守 | collision.test、app.mjs | 开放体、非流形和采样分类存在不确定性 |
| DB-01.3 落地、吸附、靠墙与对齐分布 | placement/ | 已测 | 可打包 | 首接触几何求解，稳定性估计 | placement.test | 三角化对角线属于可吸附边，局部轴使用参考父级 |
| DB-01.5 投影、裁剪、遮挡 | camera/projection.ts、visibility.ts | 像素中心射线 | WebGL 已测 | CPU 采样与无多重采样的离屏像素 | camera.test、app.mjs | 无透明混色贡献分解，CPU 对部分纹理采样近似 |
| 人物、构图、取景与机位排序 | camera/composition.ts、placement.ts | 已测 | 已测 | 骨骼投影，盒角点取景，面部射线估算 | X Bot、Y Bot、Mixamo、椅子 | 组合像素按组查询，骨骼构图仍需选取骨骼网格 |
| 时间区间 | camera/timeline.ts | 已测 | 可打包 | 按采样点记录 | camera.test、cpu.ts | 区间边界无亚帧插值 |
| DB-01.7 空闲搜索、房间、桌面与保留区域 | layout/ | 已测 | 可打包 | 有限离散候选，整组复核 | layout.test、review.test | 区域边界按保守 AABB，墙模式沿矩形周边，非全局最优 |
| 场景诊断 | diagnostics/ | 已测 | 可打包 | 几何、支撑、遮挡规则 | layout、review、isolation | 修复项为建议，需业务方提供装配豁免和支撑关系 |

## R2 与 R5 补充验证

| 功能 | 代码位置 | Node.js | 浏览器 | 精度 | 测试证据 | 剩余限制 |
|---|---|---|---|---|---|---|
| 只读视图与修订 | readonly.ts、snapshot.ts | 子进程已测 | 资产采集已测 | 显式业务版本 | resources.test、resources.ts | DOM 图像仍借用，版本须由宿主维护 |
| 增量更新与预算 | cache.ts、types.ts | 已测 | 已测 | 树拓扑复用，分配量估算 | reference.test、resources.test、composite.test | 仍扫描顶点及索引，预算不等于进程内存上限 |
| 多壳体与凸体 | collision/topology.ts、convex.ts | 已测 | 人物接触已测 | 奇偶分类与凸体分离轴 | collision.test、app.mjs | 凸性认证限单壳、最多 96 个面 |
| 刚性组合放置和布局 | placement/subject.ts、layout/ | 已测 | X Bot 落地 | 实际子网格求接触 | composite.test、app.mjs | 质心默认取组合边界中心 |
| 组合人物遮挡 | camera/visibility.ts | 采样已测 | WebGL 已测 | 成员投影并集 | camera.test、app.mjs | 材质规则同下 |

## 本轮优化与遥测验证

| 功能 | 代码位置 | Node.js | 浏览器 | 精度 | 测试证据 | 剩余限制 |
|---|---|---|---|---|---|---|
| 凹形网格全局最小平移 | collision/global.ts、proximity.ts、mesh.ts、geometry.ts | 已测 | 可打包 | 复用世界顶点、特征与拓扑缓存；最终候选完整复核，精确零距离接触标记 exact，其余标记 conservative | collision.test、concave.ts | 单次刚性平移，候选平面组合最坏 O(P³) |
| 万条共享实例批量射线 | query.ts、spatialIndex.ts、rayVisitor.ts | 已测 | 已测 | 内联 Three.js 水密求交，世界空间法线、UV 与重心坐标 | query.test、tail.ts | 单批耗时随系统负载与垃圾回收波动 |
| 凹形与射线专用基准 | benchmarks/concave.ts、tail.ts | 已测 | 可打包 | 解析分离深度与逐条命中核对 | concave.ts、tail.ts、optimization-and-telemetry.md | 结果对应当前 M1 Pro 环境，耗时随负载波动 |
| 进程内存与分配遥测 | telemetry.ts、benchmarks/memory.ts、webglMemory.mjs、browser.mjs | 进程堆、arrayBuffers、阶段 RSS | 页内堆、CDP 堆、进程 RSS、WebGL 请求字节、macOS 驱动系统统计 | 5 ms RSS 采样、API 请求字节与系统级驱动统计 | resources.test、memory.ts、browser.mjs | 驱动统计含其他进程与分配器缓存；当前 WebGL2 不提供 texStorage2DMultisample |

`observeMemory()` 与 `createMemoryTracker()` 在 Node 读取 `process.memoryUsage()`，在 Chromium 回退到 `performance.memory`，两者都不可用时返回 `CAPABILITY_UNAVAILABLE`。`benchmarks/memory.ts` 在启用 `--expose-gc` 的独立子进程中区分快照、BVH、查询与释放后的保留量，父进程每 5 毫秒采样子进程 RSS，并等待 readline 关闭后汇总阶段数据。WebGL 分配统计通过包装 `WebGL2RenderingContext` 的缓冲区、纹理、渲染缓冲和多重采样接口得到，口径为客户端 API 请求字节。`renderbufferStorageMultisample` 已在 Metal 与 SwiftShader 上实际执行并核对 512×512、4 采样、RGBA8 的 4,194,304 字节分配和释放。两个当前上下文均缺少 `texStorage2DMultisample` 与 `texStorage3DMultisample`，观察器记录 `method-missing`；宿主提供方法时会进入同一计数分支。macOS 驱动统计通过 `ioreg` 采集，范围为系统级 `IOAccelerator` 性能字段，不能作为单个 WebGL 上下文的独占显存。

## 像素口径

画面占比为 visiblePixels 除以 width × height。遮挡率为 1 − visiblePixels / referencePixels，参考为零时为 null。screenBounds 由裁剪后几何求得，visibleScreenBounds 由实际可见像素求得，cropped 分别报告六个裁面。遮挡物按覆盖参考像素数排序。

跳过隐藏对象、登记的编辑器辅助物、不可见材质、关闭颜色写入或零透明度材质。透明混合和 alphaHash 默认排除，有 alphaTest 时依照阈值处理纹理和透明度。保留材质正面、背面、双面规则。CPU 无法按原过滤器读取时记录 approximations。骨骼缺失、方位不明和可见性无有效参考时分别使用 missing 和 null。
