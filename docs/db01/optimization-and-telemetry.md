# DB-01 凹形候选剪枝、批量射线与内存遥测

最新结果见 [R6 独立计算层验收](r6.md)。

本轮在独立 Worktree `/Users/huhui/Projects/theatre-db01-spatial` 的 `codex/db01-spatial` 分支推进，从 `36fabd495d13569c0e2863fbc8b9f165e5e81e1c` 继续，原始开发基线为 `16784cded0518b547980a2ce06338ea4ee446329`。代码和测试均位于 `packages/workbench/src/scene/spatial/`。未修改 `AGENTS.md`、已有截图基线、现有 UI、协作事务、SDK 顶层导出或其他 Worktree。T5 与 R3F 动态树的既有截图差异按原记录保留。

环境为 Apple M1 Pro、10 个逻辑核、Darwin 27.2.0 arm64、Node.js 24.15.0、pnpm 10.34.7、Three.js 0.187.0、three-mesh-bvh 0.8.3、Chromium 158.0.8127.18。硬件图形后端为 ANGLE Metal Renderer: Apple M1 Pro，软件对照为 ANGLE Vulkan SwiftShader。除非特别说明，耗时单位为毫秒，内存单位为字节或 KiB。

## 后续复测

本轮从 `dcba6ec150e43ed5aad2583017460f6d26a6ad79` 继续，实现提交为 `67e555f823d74bf4fba3c387cdfdfc4fdb161c18`、`b70da51c51946de407f24c470ce617fab788835f` 与 `dd1a78685eb2dd7e58274d3a586846921e0be6cd`。以下数据均来自本轮源码，未修改依赖、截图基线、UI、协作协议或 SDK 顶层导出。

### three-mesh-bvh 模块级根缓冲复位

`three-mesh-bvh` 0.8.3 的 `buildUtils.js` 使用模块级 `Float32Array`、`Uint32Array`、`Uint16Array` 和 `Uint8Array` 视图保存最近一次 `populateBuffer` 写入的根缓冲。BVH 对象释放后，这些视图仍使根缓冲的 `ArrayBuffer` 可达。此前 10 万面和 100 万面基准在释放并强制 GC 后分别保留 819,168 和 6,553,568 字节，与对应根缓冲大小一致。

`cache.ts` 新增内部函数 `releaseBvhBuffers()`，用单三角形哨兵几何触发一次极小的 `MeshBVH` 构建，替换模块级视图。该函数在 `treeFor` 构建结束、几何缓存替换与淘汰、`invalidate()`、`createGeometryCache().dispose()`、`createSpatialIndex().dispose()` 以及内存基准释放阶段调用。复位只替换第三方模块的静态视图，不修改 `node_modules`，不影响已经持有树的查询；`resources.test.ts` 验证释放索引并复位后重新查询仍返回正确距离。`releaseBvhBuffers()` 保持为空间层内部能力，不加入 `spatial/index.ts` 顶层导出。

独立 `--expose-gc` 子进程测试覆盖原始 `MeshBVH` 工作负载、复位和空间层工作负载。10 万面与 100 万面内存基准释放并强制回收后，`arrayBuffers` 相对基线均只保留 32 字节，哨兵本身约占 32 字节。该结果仍依赖 `three-mesh-bvh` 0.8.3 的内部实现，升级依赖时须重新核对 `buildUtils.js` 的静态视图。

### 凹形网格全局分离热路径

本轮在 `collision/global.ts`、`mesh.ts`、`solid.ts`、`triangle.ts`、`geometry.ts` 和 `types.ts` 中继续复用临时数组、世界顶点缓存、逆矩阵、拓扑、点分类器、表面成员标记和按几何/变换版本校验的全局特征缓存。`globalSeparation()` 无论探测结果如何，都会对最终候选执行一次完整 `measure(candidate, true)` 复核。只有复核为 `TOUCHING`、距离为零且精度为 `exact` 时返回 `exact`，其余通过复核的结果返回 `conservative`。`surfaceMembership()` 遵守 `drawRange`，支持复用并清零调用方提供的临时标记数组。单壳对象在已确认没有表面横穿时允许提前结束成员采样。

2 至 192 级阶梯的解析深度均为 √13/16，所有级别与解析值比较到 1e-7，并检查 `separationVerified`。每种规模执行 11 次，首次为冷调用，其余 10 次计算热 P50 和 P95。192 级为 1,540 个三角形。

| 阶梯级数 | 三角形 | 冷调用 | 热 P50 | 热 P95 |
|---:|---:|---:|---:|---:|
| 2 | 20 | 14.64 | 1.75 | 4.53 |
| 8 | 68 | 5.20 | 1.97 | 2.59 |
| 24 | 196 | 8.75 | 1.31 | 1.90 |
| 48 | 388 | 10.62 | 1.36 | 1.87 |
| 96 | 772 | 24.00 | 1.29 | 1.41 |
| 192 | 1,540 | 54.53 | 1.34 | 1.64 |

### 万条共享实例批量射线

`tail.ts` 使用 10,000 个共享立方体实例，预热 5 批后记录 40 批，逐条检查 10,000 个命中的实例编号、解析距离和方向。P50 为排序后第 20 个样本，P95 为第 38 个样本。

| 方向 | P50 | P95 | 进程 peakRSS KiB |
|---|---:|---:|---:|
| 垂直 | 25.89 | 29.69 | 465,632 |
| 斜射 | 26.71 | 29.31 | 499,904 |

### JavaScript 堆、ArrayBuffer 与阶段 RSS

`benchmarks/memory.ts` 在每个规模的独立 Node 子进程中启用 `--expose-gc`。子进程在快照、BVH、查询和释放阶段前后记录 `process.memoryUsage()` 并连续强制回收；父进程每 5 毫秒读取子进程 RSS，并在阶段标记处补充采样。阶段峰值包括第三方临时分配，内核 `maxRSS` 为进程级高水位。当前实现等待 readline 关闭后再汇总结果，阶段 RSS 在复测中正常产生。

| 三角形 | 快照 ms | BVH ms | 查询 ms | 快照阶段峰值 RSS KiB | BVH 阶段峰值 RSS KiB | 内核 maxRSS KiB | 缓存缓冲字节 | GC 后保留 arrayBuffers |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 100,000 | 27.67 | 28.53 | 2.79 | 129,168 | 117,056 | 129,168 | 2,831,188 | 32 |
| 1,000,000 | 128.36 | 235.50 | 2.86 | 326,704 | 308,368 | 326,704 | 32,655,588 | 32 |

`benchmarks/resources.ts` 复测结果如下。`refit` 为修改首顶点后复用树拓扑，`rebuild` 为调用 `invalidate()` 后重建。

| 三角形 | refit P50 / P95 | rebuild P50 / P95 | 缓存字节 |
|---:|---:|---:|---:|
| 10,000 | 1.46 / 6.08 | 3.38 / 5.04 | 285,452 |
| 100,000 | 10.07 / 10.50 | 21.31 / 23.44 | 2,831,252 |
| 1,000,000 | 44.32 / 55.84 | 245.58 / 257.53 | 32,655,652 |

LRU 1,000 次循环 P50 / P95 为 0.10 / 0.13，淘汰 990 项，保留 10 项、60,360 字节，释放后为 0。Node Worker 冷启动 54.22，热 P50 / P95 为 1.67 / 6.09，取消到拒绝 0.75，到线程退出 1.70，结束后 running、queued、stopping 与 workers 均为 0。该脚本进程峰值为 697,120 KiB。

`benchmarks/cpu.ts` 的 10、100、1,000 个独立对象和 10,000 个共享实例快照与索引用时分别为 3.19、5.47、40.94、115.33；全部 BVH 分别为 1.44、2.07、9.50、3.08。10,000 实例的 100、1,000、10,000 条批量射线 P50 / P95 为 0.53 / 1.68、2.62 / 3.35、27.54 / 30.64。碰撞 100 次 P50 / P95 为 0.11 / 0.20，布局 20 次为 0.26 / 0.78，CPU 可见性 10 次为 21.60 / 29.09，24、120、300 帧时间分析为 37.30、144.20、356.60，进程峰值 RSS 为 683,472 KiB。几何基准 1 万、10 万、100 万面的快照为 3.64、18.48、109.75，BVH 为 2.61、21.44、216.89，顶点失效与重建为 3.48、12.43、119.80。

### WebGL、多重采样与驱动显存

`benchmarks/webglMemory.mjs` 为 WebGL2 上下文安装分配观察器，记录缓冲区、纹理、渲染缓冲和多重采样接口的客户端 API 请求字节，并区分 `wrapped`、`unavailable`、`property-not-writable` 与 `method-missing`。`benchmarks/app.mjs` 先于 `WebGLRenderer` 构造探针，实际分配 512×512、RGBA8、4 采样的 renderbuffer，检查错误码、分配字节和释放回落；在可选 `DB01_DRIVER_PROBE=1` 下再分配 8192×8192 RGBA8 纹理，并采集驱动统计。

| 指标 | ANGLE Metal（Apple M1 Pro） | SwiftShader |
|---|---:|---:|
| 512×512 首次 | 9.00 | 42.20 |
| 512×512 热 P50 / P95 | 7.80 / 8.60 | 40.70 / 40.90 |
| 1280×720 首次 | 18.90 | 51.70 |
| 1280×720 热 P50 / P95 | 19.10 / 19.30 | 51.30 / 52.60 |
| 1920×1080 首次 | 38.80 | 68.80 |
| 1920×1080 热 P50 / P95 | 39.30 / 45.50 | 68.20 / 69.20 |
| 正常场景 WebGL 客户端请求峰值 | 16,589,420 | 16,589,420 |
| 释放后 WebGL 请求字节 / 纹理数 | 16 / 4 | 16 / 4 |
| GPU 进程 RSS 起点 / 峰值 / 终点 KiB | 54,928 / 92,384 / 84,240 | 64,912 / 170,000 / 161,856 |
| 渲染进程 RSS 起点 / 峰值 / 终点 KiB | 105,520 / 424,912 / 403,296 | 104,512 / 389,696 / 378,704 |
| CDP 采样 JS 堆峰值字节 | 8,547,364 | 8,290,492 |
| CDP 采样 backingStorageSize 峰值字节 | 112,589,283 | 87,245,291 |
| CDP GC 后 usedSize 字节 | 4,779,376 | 4,755,676 |

两种后端均成功执行 `renderbufferStorageMultisample`，请求 4 采样，512×512 RGBA8 的客户端记录为 4,194,304 字节，释放后回到调用前值。两种上下文均不提供 `texStorage2DMultisample`、`texStorage3DMultisample` 和 `WEBGL_multisampled_render_to_texture`，探针返回 `CAPABILITY_UNAVAILABLE` 与 `method-missing`；观察器在宿主提供这些方法时仍会包装计数。Metal 支持样本 `[4, 2]`，SwiftShader 支持 `[4]`，采样数量回退过滤非正整数，避免请求零采样。

`browser.mjs` 通过 macOS `ioreg` 读取 `IOAccelerator` 的 `PerformanceStatistics`，同时记录周期性采样和驱动探针阶段快照。该统计为系统级驱动统计，包含其他进程和分配器缓存，不能作为单个 WebGL 上下文的精确显存占用。Metal 驱动探针的客户端请求为 268,435,456 字节，客户端峰值 268,435,984 字节，释放后回到 528 字节。驱动统计如下。

| 驱动字段（Metal 探针） | 基线 | 分配后 | 释放后 | 相对基线峰值增量 |
|---|---:|---:|---:|---:|
| `Alloc system memory` | 5,227,167,744 | 5,504,581,632 | 5,236,211,712 | +277,413,888 |
| `In use system memory` | 390,627,328 | 457,801,728 | 457,490,432 | +67,174,400 |
| `In use system memory (driver)` | 0 | 0 | 0 | 0 |

Metal 的 8192×8192 纹理请求本身占 268,435,456 字节；驱动字段的增量受系统其他进程、分配器缓存和驱动统计粒度影响，不能等同于该纹理的独占显存。SwiftShader 和 Metal 的 128×128 固定面积场景可见像素均为 4096、2048、0；真实资产检查均通过，Metal 组合人物参考 / 可见像素为 6485 / 1495，SwiftShader 为 6481 / 1494，头部和左脚屏幕纵坐标为 0.21755 和 0.93986。Worker 初始化 Metal 26.50、SwiftShader 33.40，取消到拒绝均为 0.30，超时返回 `BUDGET_EXCEEDED`，取消后重新建树 4 次通过。

### 完整回归

| 命令或检查 | 结果 |
|---|---|
| `pnpm run build:ts` | 通过 |
| `pnpm --filter @dreamerbird/workbench typecheck` | 通过 |
| `pnpm --filter @dreamerbird/workbench build` | 通过，生成场景、Worker 与 WASM 制品 |
| 空间专项 Jest | 11 套、104 项通过 |
| Workbench 场景完整 Jest | 317 套、2804 项通过，30.599 秒 |
| `pnpm test:scenes` | 报告自检 3/3、Jest 59/59、Chromium 5/6；T5 深色整页差 11043 像素 |
| `pnpm test:browser` | 9/10；`r3f-dynamic-tree` 差 345 像素 |
| `node scripts/check-modeling-abi.mjs` | 建模 WASM ABI 25 一致 |
| ESLint、Prettier、`git diff --check` | 通过 |
| Chromium SwiftShader 与 Metal 专项 | 通过，像素、真实资产、Worker、多重采样与驱动探针均执行 |

T5 的 11043 像素和 `r3f-dynamic-tree` 的 345 像素均为此前记录的本机差异，本轮没有修改截图基线、阈值或 UI。完整场景 Jest 含建模、拾取、导入、骨骼、动画、摄影、导出与协作回归；WASM ABI 检查确认 `packages/workbench/dist/scene/modeling/kernel.wasm` 与源码一致。

复测命令如下。当前环境的沙箱禁止 `tsx` 本地 IPC 和父进程 `ps`，因此性能脚本使用等价的 `node --import tsx` 形式，并在授权命令中采集父进程 RSS；正常终端可使用 `pnpm exec tsx`。

```sh
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
p=packages/workbench/src/scene/spatial
node --import tsx "$p/benchmarks/concave.ts"
node --import tsx "$p/benchmarks/tail.ts"
node --import tsx "$p/benchmarks/memory.ts" --triangles=100000,1000000
node --import tsx "$p/benchmarks/cpu.ts"
node --import tsx "$p/benchmarks/resources.ts"
node "$p/benchmarks/browser.mjs"
DB01_GPU=hardware DB01_DRIVER_PROBE=1 node "$p/benchmarks/browser.mjs"
```

以下各节保留后续复测之前的记录。根缓冲保留、驱动统计与多重采样能力已由上方“后续复测”更新，旧段落中的限制以新记录为准。

## 凹形网格全局分离的候选剪枝

`collision/proximity.ts` 增加三角形和线段保守包围盒、包围盒距离、线段最短距离平方、包围树构建和按半径筛选遍历。`collision/global.ts` 将顶点与面、棱与棱的候选生成改为先按当前搜索半径筛选几何特征，再生成接触平面。`collision/mesh.ts` 为内部预检增加只复核状态和距离的路径，`geometry.ts` 增加只平移世界矩阵的 `translated`，减少每次探测的矩阵和接触轴构造。

剪枝条件是保守的。平面空间中的候选面来自顶点落在面上或两条棱相交。若两个特征的包围盒距离超过当前半径，或者两条棱的距离平方超过当前半径平方，则不可能在半径内形成该接触。后续探测若得到更短的有效向量，立即缩短半径和半径平方，跳过更远的平面、交线和交点组合。每个候选仍以实际网格重新求交，只有通过边界距离和碰撞复核的解才会返回 `mesh-global` 和 `separationVerified`。预算耗尽、拓扑不受支持或数值不确定时保留 `UNKNOWN`。

候选平面数量为 P 时，三平面组合枚举的最坏复杂度仍为 O(P³)。剪枝减少进入枚举的特征对和平面数量，未改变最坏情形下的上界。该功能只求单次刚性平移，不包含连续扫掠、旋转优化或动力学。

验证覆盖 2、8、24、48、96 级阶梯，96 级为 772 个三角形。解析分离深度为 √13/16，所有级别均与解析值比较到 1e-7。新增镜像、旋转父级、线段距离对称性和固定种子包围树对照。`maxCandidates: 1` 仍返回 `UNKNOWN` 与 `BUDGET_EXCEEDED`。

旧实现取自本轮开始前的临时基线副本，48 级和 96 级通过临时副本扩展脚本后测得。新实现为新、旧、新、旧交替中的两次新运行，均使用同一脚本和依赖，逐次断言方法、方向和深度。

| 阶梯级数 | 三角形 | 旧冷调用 | 旧 P50 / P95 | 新冷调用 | 新 P50 / P95 |
|---:|---:|---:|---:|---:|---:|
| 2 | 20 | 26.52 | 10.24 / 14.22 | 25.32–25.49 | 8.82–8.92 / 11.76–11.87 |
| 8 | 68 | 26.34 | 20.34 / 21.43 | 19.81–19.85 | 15.06–15.15 / 16.19–16.32 |
| 24 | 196 | 33.48 | 23.79 / 25.27 | 21.26–21.61 | 12.10–12.28 / 12.51–12.82 |
| 48 | 388 | 51.57 | 36.58 / 37.34 | 30.36–31.02 | 14.08–14.22 / 14.48–14.67 |
| 96 | 772 | 97.76 | 63.40 / 64.95 | 54.06–55.73 | 19.05–19.29 / 20.04–20.15 |

## 万条共享实例批量射线

`query.ts` 内联 Three.js 0.187.0 的水密射线三角形求交算法，非交错顶点和索引直接读取 TypedArray，绘制范围、索引、UV 和交错标记按几何视图缓存。交错属性保留 `fromBufferAttribute` 回退路径。批量首命中复用局部射线、临时向量和逆矩阵，命中距离平方随候选收紧。`spatialIndex.ts` 通过 `rayVisitor.ts` 的弱引用访问器提供专用包围盒遍历，`walkRay` 在递归子树入口检查当前 `limit.max`。

批量路径与 Three.js `Raycaster` 对照，覆盖非索引绘制范围、镜像和非均匀缩放后的世界法线、共面共享棱、交错 `InterleavedBufferAttribute`、UV 与重心坐标。每个批量测试逐条核对共享实例编号和解析距离。

`benchmarks/tail.ts` 使用 10000 个共享立方体实例，预热 5 批，记录 40 批。P50 为排序后第 20 个样本，P95 为第 38 个样本。垂直和斜射方向分开执行，逐条检查 10000 条命中、实例编号和距离。

| 顺序 | 方向 | P50 | P95 | 进程 peakRSS KiB |
|---|---|---|---:|---:|
| 旧 1 | 垂直 | 50.24 | 52.66 | 505008 |
| 新 1 | 垂直 | 27.31 | 30.60 | 472960 |
| 新 2 | 垂直 | 26.41 | 29.30 | 463152 |
| 旧 2 | 垂直 | 50.63 | 54.39 | 503680 |
| 旧 1 | 斜射 | 52.20 | 55.78 | 505200 |
| 新 1 | 斜射 | 28.47 | 31.02 | 498304 |
| 新 2 | 斜射 | 27.33 | 29.80 | 481424 |
| 旧 2 | 斜射 | 52.02 | 54.13 | 503840 |

该基准单批耗时受系统并发负载和垃圾回收影响，绝对毫秒数随运行波动。本轮同环境交替测量中，新实现 P95 为 29.30–31.02，旧实现为 52.66–55.78。共享实例只建立一份几何 BVH，关闭或重建缓存时不会改动原始顶点顺序。

## 进程内存、JavaScript 堆与第三方临时分配

新增 `telemetry.ts` 并通过 `spatial/index.ts` 导出 `observeMemory()` 与 `createMemoryTracker()`。Node 读取 `heapUsed`、`heapTotal`、`external`、`arrayBuffers` 和 `rss`。没有 Node `process.memoryUsage` 时读取 Chromium `performance.memory`，该接口不提供外部内存、ArrayBuffer 和进程 RSS。两者都不可用时返回结构化的 `CAPABILITY_UNAVAILABLE`。`createMemoryTracker` 提供 `reset`、`sample`、`snapshot`，快照区分基线、当前、采样峰值、采样数和相对基线差值。

`benchmarks/memory.ts` 每个规模在独立 Node 子进程中运行，启用 `--expose-gc`，在快照、BVH 构建、24 次单射线查询和释放阶段写入标记。子进程在检查点前后读取 `process.memoryUsage` 并强制回收，父进程每 5 毫秒读取子进程 OS RSS，同时记录内核 `maxRSS`。工作负载在独立函数作用域内结束后再执行最终回收，避免栈上仍持有大对象导致释放检查失真。

实测发现两个实现问题并已修复。原先的子进程没有传入 `--expose-gc`，名称为 `afterGc` 的数据实际上没有触发垃圾回收。加入参数后，Node 的外部内存统计需要在多次回收后才稳定，基准改为在每个检查点连续调用回收并记录结果。两项问题的修复使释放后残留从看似接近零变为真实可解释的第三方保留。

| 三角形 | 内核 maxRSS KiB | 阶段采样峰值 RSS KiB | 快照 | BVH | 缓存缓冲字节 | 24 次查询 | 查询堆峰值增量 | GC 后保留 arrayBuffers |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 100000 | 127344 | 127008 | 29.39 | 29.36 | 2831188 | 2.83 | 961784 | 819168 |
| 1000000 | 310224 | 310240 | 123.03 | 248.67 | 32655588 | 3.59 | 1425112 | 6553568 |

释放并强制回收后，100000 三角形仍保留 819168 字节 ArrayBuffer，1000000 三角形保留 6553568 字节。该残留分别等于 25599 和 204799 个 32 字节节点，和 `three-mesh-bvh` 的 BVH 根缓冲完全一致。来源是 `node_modules/three-mesh-bvh/src/core/build/buildUtils.js` 中模块级的 `float32Array`、`uint32Array`、`uint16Array` 和 `uint8Array`，`populateBuffer` 赋值后没有清空。模块级视图使最近一次构建的根缓冲在 BVH 对象释放后继续可达。该保留量以一个 BVH 根缓冲为上限，下一次构建 BVH 会替换这些视图，不会线性累积为全部历史 BVH 之和。

本轮没有修改 `node_modules` 或引入依赖补丁。该保留量已从“未解释差异”变为可定位的第三方行为，并在剩余工作中列出。除上述根缓冲外，几何属性、索引、间接索引和所查询数据在释放后均可回收。`heapUsed` 释放后相对基线约增加 0.39 MiB，`heapTotal` 保留 V8 扩容容量，内核 RSS 不会立即归还操作系统。

## WebGL 分配、GPU 进程与显存口径

`benchmarks/webglMemory.mjs` 在创建 `WebGLRenderer` 前包装 WebGL2 上下文，统计客户端调用的 `bufferData`、`bufferSubData`、纹理上传与不可变存储、压缩纹理、渲染缓冲和多重采样接口。输出区分 `currentBytes`、`peakBytes`、分配请求数、更新次数、未分类次数和已包装或不可用的接口。当前 Chromium 上下文中 `texStorage2DMultisample` 不存在，已记入 `coverage.unavailable`。

该数值记录客户端 API 请求的缓冲区、纹理和渲染缓冲存储字节。WebGL 未提供驱动显存查询接口，两个后端均返回 `CAPABILITY_UNAVAILABLE`。驱动内部对齐、压缩格式实现细节、mipmap 生成和 GPU 进程的私有分配不在客户端统计范围内。

`benchmarks/app.mjs` 使用自行创建的 WebGL2 上下文，先安装分配观察器再构造渲染器。`createMemoryTracker` 以 10 毫秒间隔采样页内堆，`benchmarks/browser.mjs` 通过 CDP 每 25 毫秒读取 `Runtime.getHeapUsage`，并每 10 毫秒采样 GPU、渲染器和浏览器进程的 OS RSS。页内 `performance.memory` 与 CDP `usedSize`、`backingStorageSize` 的口径不同，报告同时保留两套字段。

Metal 与 SwiftShader 的固定面积检查和真实资产检查均通过。128 × 128 场景中完整、半遮挡、全遮挡可见像素为 4096、2048、0。X Bot、Y Bot、Mixamo 行走、MangaKa 椅子与 24 个网格的房屋均实际加载，角色整体下落 1 米并完成接地、穿入和遮挡复核。Metal 组合人物参考和可见像素为 6485 和 1495，SwiftShader 为 6481 和 1494，两者均识别到两个遮挡网格。真实椅子加入前后主网格可见像素为 5844 和 1335。头部和左脚的归一化屏幕纵坐标为 0.21755 和 0.93986。

| 分辨率 | Metal 首次 | Metal 热 P50 / P95 | SwiftShader 首次 | SwiftShader 热 P50 / P95 |
|---|---:|---:|---:|---:|
| 512 × 512 | 9.20 | 8.30 / 9.30 | 43.50 | 41.10 / 42.30 |
| 1280 × 720 | 19.90 | 19.80 / 20.70 | 51.30 | 51.80 / 53.10 |
| 1920 × 1080 | 39.30 | 39.00 / 45.40 | 69.10 | 69.00 / 70.80 |

热统计取首次之后的 5 次样本，P50 为中位数，P95 按最近秩取最大值。不同平台和负载下耗时不同，这些数据只对应本机本轮实测。

| 指标 | Metal | SwiftShader |
|---|---:|---:|
| WebGL 请求峰值字节 | 16589420 | 16589420 |
| WebGL 稳定字节 | 528 | 528 |
| WebGL 释放后字节 / 纹理数 | 16 / 4 | 16 / 4 |
| GPU 进程峰值 RSS KiB | 124992 | 262016 |
| 渲染进程峰值 RSS KiB | 619072 | 579680 |
| 浏览器进程峰值 RSS KiB | 192336 | 196192 |
| 跟踪进程合计峰值 RSS KiB | 927888 | 1029104 |
| CDP 采样 JS 堆峰值字节 | 8456356 | 8274680 |
| CDP 采样 backingStorageSize 峰值字节 | 112528787 | 87184813 |
| CDP GC 后 usedSize 字节 | 4757072 | 4754236 |
| performance.memory 峰值字节 | 173819792 | 132315042 |

释放后剩余的 16 字节和 4 个纹理来自 Three.js `WebGLState` 内部的四张空纹理，分别为 2D、立方体、2D 数组和 3D 默认绑定，各占 1×1 RGBA 的 4 字节。渲染器释放后缓冲区、渲染缓冲和场景临时遮罩目标均已清零。CDP 释放后 `usedSize` 约 4.76 MiB，`backingStorageSize` 仍保留运行时内部缓冲，`performance.memory` 的稳定值包含宿主页面的长期状态，这些字段与本次空间计算层的分配量没有直接对应关系。

## 回归与验收

以下命令和结果来自本轮独立 Worktree。浏览器回归使用真实 Chromium，未替换为 Mock。场景回归中首次执行因为未传入 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 导致首个 Playwright 用例等待超时，已停止并清理本次独立端口上的测试服务，随后设置可执行路径重跑。

| 命令或检查 | 结果 |
|---|---|
| `pnpm run build:ts` | 通过 |
| `pnpm --filter @dreamerbird/workbench typecheck` | 通过 |
| `pnpm --filter @dreamerbird/workbench build` | 通过，场景生产构建与声明产物生成 |
| `pnpm exec jest packages/workbench/src/scene --maxWorkers=4 --modulePathIgnorePatterns='/(\.worktrees|\.claude)/'` | 2799 项通过，0 失败 |
| `pnpm test:scenes` | 自检 3/3，Jest 59/59，Chromium 5/6。T5 深色整页差 11043 像素，保留原基线与阈值 |
| `pnpm test:browser` | 9/10。`r3f-dynamic-tree` 首图差 345 像素，保留原基线与阈值 |
| 定向空间 Jest | 新增与相关 62 项通过 |
| ESLint、Prettier、`git diff --check` | 通过 |
| 独立 Chromium Metal 与 SwiftShader | 通过，像素、真实资产、Worker、分配遥测均执行 |

T5 的 11043 像素与 R3F 动态树的 345 像素是此前已记录的既有截图差异，本轮没有修改截图基线、断言阈值或已有 UI，也没有通过跳过测试处理失败。全量回归的失败项仍按实际状态保留在验收报告。

## 复现命令

```sh
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
p=packages/workbench/src/scene/spatial
pnpm exec tsx "$p/benchmarks/concave.ts"
pnpm exec tsx "$p/benchmarks/tail.ts"
pnpm exec tsx "$p/benchmarks/memory.ts" --triangles=100000,1000000
node "$p/benchmarks/browser.mjs"
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$HOME/Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" \
  DB01_GPU=hardware node "$p/benchmarks/browser.mjs"
export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$HOME/Library/Caches/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-mac-arm64/chrome-headless-shell"
pnpm test:scenes
pnpm test:browser
```

## 实现提交

- `97f07427feeb1db757a37555e559d08527b97e85` perf(spatial): 优化凹形网格全局分离候选剪枝与探测
- `d6bcce19ebe2bf7616d7e54661499d29b86a7942` perf(spatial): 优化万条批量射线遍历与几何访问
- `2a66f00c626cec244642a4c41d842dc8b8878241` feat(spatial): 增加进程堆、第三方缓冲与 WebGL 分配峰值遥测

验收文档提交记录见最终 `git log --oneline`。
