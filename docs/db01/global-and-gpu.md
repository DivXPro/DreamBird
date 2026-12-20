# DB-01 凹形分离、批量查询与硬件复核

后续复测已完成 `three-mesh-bvh` 根缓冲复位、192 级阶梯、万条批量射线尾延迟和 Metal 驱动显存探针。最新实现与完整数据见 [后续复测](optimization-and-telemetry.md#后续复测)。下文保留本轮之前的验证记录。

本轮从 codex/db01-spatial 的 1a698edebf07612545f1c0e8dcc9982b8ce580a5 开始。原始基线为 16784cded。生产源码、专项用例及基准共修改 13 个文件，新增 611 行，删除 16 行。未改 UI、截图、协作、SDK 出口或依赖。以下耗时单位为毫秒，平台为 Apple M1 Pro、Darwin 27.2 arm64、Node 24.15.0、pnpm 10.34.7。

## 全局平移分离

```ts
const result = detector.checkCollision('wall', 'object', {
  globalMinimum: true,
  maxTriangles: 5_000_000,
  maxBytes: 256 * 1024 * 1024,
  maxCandidates: 100_000,
})
```

仅单对查询 checkCollision 和 collideMeshes 接受 globalMinimum。固定 A，保持 B 的姿态和缩放，求世界空间中允许边界接触的最短平移。与 refineDirection 互斥。默认保留原路径。已认证凸体走 convex-sat。对闭合凹形网格，collision/global.ts 构造顶点与面、棱与棱的平移接触平面。多面体接触区域有分片平面边界，最近点可能在面内、交线或交点。三维中最多需要三个线性独立约束。依次投影原点到这些仿射子空间，按当前半径剪枝，实际平移 B 后用原网格重新检测。只有通过边界距离和碰撞复核的解才返回 mesh-global、separationVerified 和分离向量。向量只作为建议，原对象不动。

算法在浮点容差下对三角网格求解，拓扑焊接、近乎平行的约束和极小间隙仍受数值精度影响。候选平面数量为 P 时组合枚举最坏为 O(P³)，每次几何验证另计。大网格可能触发预算，不能把 UNKNOWN 当作已分离。平面生成、组合与复核使用同一计数器及截止时间，内存不足或候选耗尽时报告 UNKNOWN。没有连续扫掠和旋转优化。

验证覆盖两面内角的正反顺序及旋转、三面内角、内存和候选上限。三面解析向量为 (0.125, 0.1875, 0.0625)，长度为 √14/16。阶梯测试发现膨胀裁剪会将仅共享一个顶点的锐角三角形误判为自交。对共享单点采用未膨胀求交，再按接触直径和到共享点的距离判定，保留共享边的共面重叠检查。首次 8 级与后续 24 级失败均已复测通过。每种阶梯均验证解析深度 √13/16。

| 阶梯级数 | 三角形 | 冷调用 | 热 P50 | 热 P95 |
|---|---|---|---|---|
| 2 | 20 | 28.56 | 11.06 | 13.57 |
| 8 | 68 | 27.49 | 20.96 | 22.32 |
| 24 | 196 | 34.72 | 25.42 | 26.61 |

热调用 10 次，P95 为最大值。阶梯为程序化模型。真实角色资产用于接地、穿入及遮挡，未用自交角色认证全局最小平移。

## 一万条射线

benchmarks/tail.ts 使用一万个独立位置的共享实例。每种方向预热 5 批，记录 40 批，逐条验证实例 ID 与解析距离。P50 和 P95 分别取排序后第 20 和第 38 个样本。把基线空间源码和 editorOnly.ts 从 git archive 提取到工作树临时目录，放入同一基准并复用本工作树依赖。按旧、新、新、旧顺序测量。两轮并行负载不同。

| 路径 | 垂直 P50 / P95 | 斜射 P50 / P95 |
|---|---|---|
| 旧 1 | 65.56 / 73.33 | 62.91 / 65.74 |
| 新 1 | 50.98 / 54.77 | 51.66 / 54.77 |
| 新 2 | 52.12 / 59.68 | 53.04 / 55.43 |
| 旧 2 | 66.39 / 71.06 | 64.29 / 66.64 |

批量路径按轴裁剪射线区间，复用局部射线及三角形临时向量，只对胜出对象生成完整命中。32 面以内直接访问原面，较大几何继续使用 BVH。另用 200 条含镜像和零方向分量的射线与 Three Raycaster 对照距离、对象和 UV。命中槽按 8 字节、首次逆矩阵按 192 字节、返回命中按 512 字节估算。Alpha Test 纹理按数据大小和 RGBA 像素量的较大值计费，CPU 按两份、WebGL 按三份预留。预算是主要分配估算，无法替代进程 RSS 和驱动显存限制。

原规模 cpu.ts 的 10、100、1000 个独立对象及 10000 个共享实例冷采集和索引用时分别为 4.04、5.14、39.09、124.10。24、120、300 帧用时 37.87、150.24、365.59。resources.ts 百万面 refit 和重建中位耗时 46.60、255.43。取消到拒绝为 0.60，到线程退出为 1.88，释放后线程和队列均为零。两脚本峰值 RSS 为 674144 和 760080 KiB。

## WebGL

Chromium 158.0.8127.18。硬件模式关闭软件回退并核验渲染器字符串，实测 ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)。软件对照为 ANGLE Vulkan SwiftShader。每个分辨率首次加五次热调用，表中为热 P50 / P95，包含提交、绘制和读回。

| 分辨率 | Metal | SwiftShader |
|---|---|---|
| 512 × 512 | 10.1 / 12.0 | 41.6 / 42.1 |
| 1280 × 720 | 22.4 / 23.4 | 52.0 / 57.3 |
| 1920 × 1080 | 40.7 / 51.1 | 70.2 / 71.9 |

已知面积场景两者均为 4096、2048、0 像素。X Bot、Y Bot、Mixamo、椅子和 24 网格房屋均通过独立应用。Metal 组合人物参考及可见像素为 6485、1495，SwiftShader 为 6481、1494。两者均识别两个遮挡网格，整体下落 1 米。结果差值只适用于实测姿势、机位和分辨率。其他硬件仍待验证。

## 验收

沿用 [验收命令](acceptance-report.md) 的独立端口和依赖。全场景 Jest 317 套 2792 项通过，无工作进程退出警告。Linux Debian 13、Chromium 156 通过冻结锁文件安装及工作区构建，pnpm test:browser 10/10，pnpm test:scenes 自检 3/3、Jest 59/59、Chromium 5/6，T5 深色全页仍差 6278 像素，保留 [原记录](regression-followup.md)。Linux 按 verify-linux.sh 的步骤传入本轮工作树文件。全场景和 Linux 回归在最后的阶梯修复前执行。修复后重新执行空间专项 11 套 93 项、阶梯基准、硬件和软件真实应用、全仓 build:ts、Workbench typecheck、生产构建及静态检查，均通过。首次新增测试材质类型错误和一条类型导入警告已修复。Rust 173 + 97 项、独立 release 编辑基准、WASM ABI 25 通过。ESLint、Prettier、Graft 和差异检查通过。提交时 HUSKY=0 隔离无关 Dataverse 文档生成钩子。

```sh
p=packages/workbench/src/scene/spatial
pnpm exec tsx "$p/benchmarks/concave.ts"
pnpm exec tsx "$p/benchmarks/tail.ts"
pnpm exec tsx "$p/benchmarks/cpu.ts"
pnpm exec tsx "$p/benchmarks/resources.ts"
node "$p/benchmarks/browser.mjs"
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$HOME/Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" DB01_GPU=hardware node "$p/benchmarks/browser.mjs"
bash docs/db01/verify-linux.sh
```

## 本轮实现提交

- 431e441b8c037e861d3195ca9cbeef9990adb174 feat(spatial): 枚举闭合凹形网格的全局平移接触约束并校验阶梯锐角拓扑
- 344bebe21c88d10dad59999e75177d8c4690c0f2 perf(spatial): 复用批量射线求交临时量并增加万条射线尾延迟对照
- f4d2e98613a09f145ba50c95217584de97b8b722 feat(spatial): 限制遮罩纹理内存并验证 Metal 硬件渲染
