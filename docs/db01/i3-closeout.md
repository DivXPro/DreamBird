# DB-01.I3 协作与持久化验收

本轮从 codex/db01-integration 的 08fffdf39 开始，沿用本地 main 92307a16b 和 R6 引入版本。仅在 theatre-db01-integration 内运行。I3 目标用例已通过，仓库全量回归仍有多语言和截图失败。

## 历史和资源

03a828199、ffcfd364a 修改 collaboration/authority.ts、historyDocuments.ts、geometryArchive.ts、geometryAssets.ts。保留现有场景 solid-v1 编码和项目归档版本。正常场景中的导入数据仍可使用原始编码，历史不再逐行复制原始建模文档。

- 导入对象的前后快照通过 historyDocumentId 引用文档。权威记录的可选 historyDocuments 保存内容摘要到文档分块的映射，historyBlocks 保存按摘要去重的二进制块。两张表不进入 SharedSnapshot。原生 JSON 记录需要保留这两个字段。历史索引大小不包含资源表。
- 读取先校验块、文档和展开后的历史摘要，再允许撤销或重做。可读取有效的旧内联快照。旧版已经缺块、摘要损坏或携带非法 upload 的记录继续拒绝，不能凭空恢复丢失字节。
- 新编辑丢弃重做分支时，保留所有作者仍引用的资源。撤销和重做只移动步骤。项目归档继续使用既有几何块和校验编码。通用 packGeometry 也会提取历史资源块。首次分块改造后，通用清单曾内联二进制数据，修复后新增 packGeometry 和 unpackGeometry 逐值回读测试。
- 旧客户端不能直接解释新增的私有权威记录字段。跨版本迁移优先使用 exportProjectArchive 和 importProjectArchive。回滚前备份项目并确认目标版本可以完整重开，避免旧程序直接覆盖新记录。

## 空间提案

b8f498803 修改 spatial/integration.ts、collaboration/spatialGuard.ts、spatialBridge.ts、client.ts、editBus.ts 和 localEditClient.ts。沿用位置、旋转、缩放编辑命令及原持久化路径。

```ts
const input = captureSharedSpatialSnapshot(describeSpatialScene(bus.snapshot()!), {
  readTime: () => playback.seconds,
  resolve: (item, time) => assets.evaluatedRoot(item.uid, time),
  spatialRevision: sharedResourceRevision,
})
const plan = createSpatialProposal(input, suggestion)
const preview = await dispatchSpatialProposal(bus, plan, 'preflight')
if (preview.ok) {
  const result = await dispatchSpatialProposal(bus, plan, 'submit')
  if (!result.ok && result.code === 'CONFLICT') requestRecompute()
}
```

- readTime 每次获取实时秒数。固定 time 仍适合离线采样。resolve 应同步返回当前模型内容、非空 revision 和动态对象的已求值 local。模型替换与材质变化需更新 revision，修改 BufferAttribute 时设置 needsUpdate。读取回调应无写入副作用。
- 带实时依赖的方案在预检、申请租约、提交和必要的重试前重新取样，检查层级、姿势、几何版本和时间。模型缺失、姿势变化或实时校验函数在 JSON 传输中丢失会触发 CONFLICT。请在拥有资源的进程创建方案，将变换和版本通过总线发送。使用 begin 后通过原 commit 或 cancel 结束。恢复未知结果先查询回执，防止重复提交。
- 权威端可配置 spatialRevision 函数返回当前共享资源版本。启用后，客户端提交的 spatialRevision 必须一致，缺失、空白、超过 256 字符、回调异常或租约后变化均拒绝。服务端未配置时不接受带此版本的请求。版本不可复用，应覆盖资产替换和需要权威校验的姿势变化。未配置时服务端仍检查场景实例和修订，实时模型检查由发起方执行。服务端未重新求解碰撞。
- 读取与已开始的外部异步存储写入之间没有跨系统原子锁。需要更强一致性时由宿主将资源变更与提交放入同一权威队列。实际写入失败后的本地重试再次检查版本。当前未改 UI、Agent 注册、Pipe 语法或截图。

## 验收

|项目|结果|
|---|---|
|全量场景 Jest|320/321 套件，2853/2860 测试。仅 i18n.test.ts 失败，ja、ko、ru、de、es、pt、fr 各缺 18 个建模词条。前轮已在 92307a16b 复现，保留原断言|
|最终协作与空间复测|63 套件 543/543。全量后增加共享引用回收用例并完善通用清单，针对受影响的两个目录复测，未将复测数字合并进全量统计|
|本地、单人共享、多人共享及授权代理|editBusParity 15/15，之前失败的 binary imports 及 4 MiB 重开均通过。collaboration 19/19，authorityStorage 11/11|
|补充集成|advancedParity 4/4，workflowParity 1/1，textureStorage 6/6，editBridge 1/1|
|真实 HTTP 双代理|取得租约后仅修改服务端资源版本或仅推进客户端时间均拒绝，修订维持 0。随后第三方移动环境对象，旧提案冲突，重算成功写入修订 2，仅写 transform:box-a|
|真实 GLB、WebGL 和 Worker|Chromium 158.0.8127.18，Apple M1 Pro Metal 与 SwiftShader 通过。X Bot 使用 Mixamo 动画，在采样标签仍为 0.35 秒时把模型求值到 0.65 秒，检测到 STALE_SNAPSHOT，恢复原姿势后再次匹配。保留五个业务流程检查|
|test:scenes|报告检查 3/3，单元回归 59/59，Chromium 5/6，T5 差 12694 像素，退出 1|
|test:browser|显式 Metal，9/10，R3F 差 126 像素，退出 1。两项截图均未改动|
|构建与发布前验证|全仓 build:ts、Workbench typecheck、生产 build、pack、WASM ABI、改动文件 ESLint 零警告与 Prettier 通过。解包后独立消费目录加载三个子路径，Node Worker 射线距离 4，消费端 TypeScript strict 和 bundler 模式通过，使用 skipLibCheck|
|Rust|173 + 97 通过，默认忽略的性能用例用 release 单独执行通过，万面千次单顶点移动 P50/P95 为 1903/2295 微秒|

## 性能与限制

环境为 Apple M1 Pro、Darwin arm64、Node 24.15.0、pnpm 10.34.7。新增 examples/playground/devEnv/spatialHistory.bench.ts 使用真实 WASM 和 SDK。固定种子 147 生成 OBJ 注释填充，几何为四面体，覆盖二进制传输和存储规模。该测试不衡量复杂网格建模性能。

- 输入 4194304 字节，历史索引 JSON 1671 字节，完整归档 4209282 字节。包含资源和当前场景。首次导入 749.65 毫秒。
- 5 轮归档读取、重开、撤销、导出、再次重开、重做及完整状态对照，耗时 2210.18、2189.95、2177.44、2170.05、2162.93 毫秒。中位数 2177.44 毫秒。复用已校验块前的同规模中位数 2669.96 毫秒。进程峰值 RSS 从 863904 增至 910352 KiB，后续应继续降低展开校验和 JSON 复制峰值。
- 万实例万射线 40 批垂直和斜射 P95 分别为 37.53、32.69 毫秒。Node Worker 冷启动 55.45 毫秒，停止 1.34 毫秒，最终线程和队列为零。性能脚本与回归存在并发，数据用于观察。

## 复现命令

沿用 [I0–I3 环境与端口](i0-i3.md)。生产构建后执行 SDK 消费及 HTTP 测试。

```sh
pnpm run build:ts
pnpm --filter @dreamerbird/workbench typecheck
pnpm --filter @dreamerbird/workbench build
pnpm --filter @dreamerbird/workbench pack --pack-destination "$PWD/.tmp/i"
node scripts/check-modeling-abi.mjs
cargo test --workspace --locked --manifest-path packages/modeling/Cargo.toml
cargo test --release --locked --manifest-path packages/modeling/Cargo.toml bench_10k_triangles_1000_edits -- --ignored --nocapture
s=packages/workbench/src/scene
pnpm exec jest "$s" --maxWorkers=4 --modulePathIgnorePatterns='/(\.worktrees|\.claude)/'
pnpm exec jest "$s/collaboration" "$s/spatial" --maxWorkers=3
pnpm test:scenes
DB01_GPU=hardware pnpm test:browser
for suite in spatial.integration collaboration.integration editBusParity.integration advancedParity.integration workflowParity.integration textureStorage.integration editBridge.integration authorityStorage.test spatialHistory.bench; do
  pnpm exec tsx --tsconfig examples/playground/devEnv/tsconfig.spatial.json "examples/playground/devEnv/$suite.ts"
done
node "$s/spatial/benchmarks/browser.mjs"
DB01_GPU=hardware DB01_DRIVER_PROBE=1 node "$s/spatial/benchmarks/browser.mjs"
node --import tsx "$s/spatial/benchmarks/tail.ts"
node --import tsx "$s/spatial/benchmarks/resources.ts"
```
