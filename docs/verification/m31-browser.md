# M31-A · 浏览器建模基准

[原生和存储实测](m31-a.md)使用相同的[棱柱工程](samples/m31/prism.json)和[合成网格](../../examples/playground/devEnv/modeling-bench/m31-grid.mjs)。本轮沿用 [M23](m23.md) 的 400 × 400 画布、SwiftShader 和 100 × 50 四边形网格，增加大网格的 WASM、Worker 和投影测量。棱柱通过 Playground 的 `api.modeling.create` 创建空网格，`apply` 一次提交四点、构面和挤出，再导出 `getCommittedSceneState()`。

Linux 6.18.64 x86_64，AMD EPYC 9V74，容器共享 4 核配额和 16 GiB 内存。Node 24.22.3，Chromium 156.0.8078.79，ANGLE Vulkan SwiftShader。WASM ABI 24，1,772,813 字节，SHA-256 为 `667bb48bb29984ea92cf56cbd32d3c90fd5e4011bb92423d2e6e38f2612fafca`。每组单独页面，预热 5 轮，取随后 30 轮升序第 29 个值作为 P95。表中数据在其余测试和构建结束后单独测量。

## 延迟与载荷

| P95 (ms) | 可保存棱柱，12 个三角形 | 合成网格，10,000 个三角形 |
| --- | ---: | ---: |
| 直接 WASM 往返 | 0.7 | 115.2 |
| Worker 编辑往返 | 2.1 | 193.2 |
| 投影到渲染缓冲 | 0.2 | 22.0 |
| 同步拾取 | 4.2 | 6.4 |
| 提交重绘 | 4.3 | 6.6 |
| 拾取开始至下一帧 | 29.8 | 37.9 |
| 保存已提交工程 | 0.1 | 超过文档上限 |
| 读档至几何求值完成 | 1.3 | 拒绝解码 |

每轮从相同原始拓扑发起变换，棱柱全部顶点沿 X 平移 0.5 米，网格原点沿 X 平移 −0.01 米。直接调用 `bindTopology` 的计时含请求 JSON 编码、WASM 执行与返回 JSON 解码。单独调用 `editTopology` 的计时含校验、结构化克隆和真实 Worker 内的 WASM 求值。两种调用均检查代次、位置和三角形数。另测投影函数 `projectTopology`。各项独立取分位数，不能相加或相减推算某个子步骤的 P95。

拾取和重绘在最后一次投影结果上另测。每帧在中心 2 × 2 像素范围内拾取面，断言选中一个面，再提交渲染并等待下一次 `requestAnimationFrame`。提交重绘仅计 `renderer.render` 调用，未等待 GPU 完成。帧间隔包含同步读回、绘制和浏览器调度。

| 字节数 | 棱柱 | 合成网格 |
| --- | ---: | ---: |
| 建模文档 UTF-8 | 1,010 | 769,218 |
| 编辑请求 / 响应 JSON | 994 / 1,209 | 769,186 / 907,721 |
| 渲染包顶层类型数组 | 1,200 | 1,001,800 |
| 主线程直接 WASM 线性内存容量 | 1,245,184 | 42,008,576 |
| 编辑与拾取页 JS 堆采样峰值 | 19,874,157 | 107,996,640 |

这两份文档都只含 ASCII，字节数与 UTF-16 码元数相同。合成网格满足三角形预算，超过 262,144 码元的文档预算。脚本断言 `topologyShape` 拒绝保存且 `decode` 拒绝重开，不修改产品上限。请求和响应按紧凑 JSON 计量，Worker 结构化克隆在浏览器内部的实际字节数未知。JS 堆按阶段结束时的 `performance.memory.usedJSHeapSize` 取最大值，包含预热。直接 WASM 容量读取不可缩小的线性内存长度。两项均不能代表浏览器总 RSS、Worker 独立内存或 GPU 显存。

## 保存、重开与预算

脚本在 Playground 的 takeover 宿主中加载 1,536 字节工程，等到 API 就绪且首屏消失，核对整份已提交状态。此次从导航到取回状态为 10.55 秒，含 Vite 加载和编辑器初始化，仅测一次。保存计时包含读取已提交状态、紧凑 JSON 编码和写入 sessionStorage。重开计时包含从 sessionStorage 读取、解析整个工程、解码建模文档和用已预热的 `ModelingRuntime` Worker 重新求值。每轮校验工程、完整拓扑、12 个渲染三角形和闭合体诊断。保存重开页 JS 堆采样峰值 156,672,215 字节。磁盘持久化、HTTP 同步和重复启动整个编辑器均不计入这两个 P95。

脚本同时用 `api.modeling.inspect` 核对冷启动后实际生成 12 个三角形，导航至检查完成为 10.55 秒。与其他浏览器和构建并发时，多轮冷启动出现 `Exact geometry unavailable`，因此不能从预热结果推断完整编辑器启动的稳定性。未修改生产超时或错误处理。

并发运行其他检查时，棱柱和合成网格的 Worker P95 分别升至 5.5 ms、584.2 ms，拾取重绘为 77.3 ms、87.8 ms。建议固定设备并隔离负载。可保存棱柱的回归预算为保存 P95 ≤ 2 ms，Worker 编辑和预热重开各 ≤ 16 ms。沿用 M23 拾取帧约 32 ms 的量级，把 33.3 ms 作为拾取重绘的改进目标。合成网格首次单独测量时，直接 WASM、Worker、投影、拾取帧 P95 分别为 121.6、213.2、36.4、43.4 ms。建议把 Worker P95 ≤ 250 ms 和投影 P95 ≤ 50 ms 作为大网格离线试验的初始预算。单独复测时棱柱达到目标，合成网格拾取重绘仍超出 33.3 ms 目标。现阶段应避免每帧发起整网格编辑，优先在 M31-B 分离传输、重新求值与投影开销，再评估缓冲复用和局部投影。

## 复测

从仓库根目录运行，使用已安装的工作区依赖和与当前 ABI 匹配的内核。脚本自行启动本地 Vite 5294，结束后关闭服务和 Chromium。

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium \
  pnpm --filter dreambird-playground exec node devEnv/modeling-bench/m31.mjs
```

[运行脚本](../../examples/playground/devEnv/modeling-bench/m31.mjs)与[浏览器计时逻辑](../../examples/playground/devEnv/modeling-bench/m31-browser.js)。原始逐轮数据和汇总写入 `scene-results/m31-browser/`。
